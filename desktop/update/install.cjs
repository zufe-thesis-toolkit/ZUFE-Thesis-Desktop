const { execFile, execFileSync, spawn, spawnSync } = require('node:child_process');
const { createHash } = require('node:crypto');
// Treat Electron's default_app.asar as a file when pruning an old bundle.
const fs = process.versions.electron ? require('original-fs') : require('node:fs');
const { access, lstat, mkdir, mkdtemp, readdir, readFile, rm, rmdir, unlink, writeFile } = fs.promises;
const { dirname, join } = require('node:path');
const { promisify } = require('node:util');
const { setTimeout: wait } = require('node:timers/promises');
const run = promisify(execFile);

const product = 'ZUFE Thesis Desktop';
const bundle = product + '.app';
const mac = process.platform === 'darwin';

function metadata(root) {
  const app = join(root, mac ? 'Contents/Resources/app' : 'resources/app');
  const pkg = JSON.parse(fs.readFileSync(join(app, 'package.json'), 'utf8'));
  if (pkg.name !== 'zufe-desktop' || pkg.productName !== product) throw new Error('应用标识不匹配。');
  return pkg.version;
}

// A user could have moved a whole paper inside an installation manually.
// Never exchange or remove such a directory, even when it is our own backup.
function hasWorkspace(directory) {
  for (const item of fs.readdirSync(directory, { withFileTypes: true })) {
    if (item.name.length > 5 && item.name.toLowerCase().endsWith('.zufe')) return true;
    if (item.isDirectory() && hasWorkspace(join(directory, item.name))) return true;
  }
  return false;
}

function checkRoot({ root, current }) {
  const stat = fs.lstatSync(root);
  if (!stat.isDirectory() || metadata(root) !== current || hasWorkspace(root)) throw new Error('安装目录已更改。');
  if (mac) {
    if (!root.endsWith('.app') || root.startsWith('/Volumes/') || root.includes('/AppTranslocation/'))
      throw new Error('请先将应用安装到本机。');
  } else if (!fs.lstatSync(join(root, 'Uninstall ' + product + '.exe')).isFile()) {
    throw new Error('请先安装应用。');
  }
  return stat;
}

function checkFile(path, item) {
  const stat = fs.lstatSync(path);
  if (!stat.isFile() || stat.size !== item.size) throw new Error('安装包已更改。');
  const hash = createHash('sha256');
  const fd = fs.openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(1024 * 1024);
    let length;
    while ((length = fs.readSync(fd, buffer))) hash.update(buffer.subarray(0, length));
  } finally {
    fs.closeSync(fd);
  }
  if (hash.digest('hex') !== item.sha256) throw new Error('安装包已更改。');
}

async function macIdentity(app, version) {
  const info = join(app, 'Contents/Info.plist');
  const field = async (name) => (await run('/usr/bin/plutil', ['-extract', name, 'raw', info])).stdout.trim();
  if (
    (await field('CFBundleIdentifier')) !== 'org.zufe-thesis-toolkit.studio' ||
    (await field('CFBundleShortVersionString')) !== version ||
    metadata(app) !== version
  )
    throw new Error('应用版本不匹配。');
  await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', app]);
  const { stderr } = await run('/usr/bin/codesign', ['-d', '--verbose=4', app]);
  const hash = /^CDHash=([a-f0-9]+)$/m.exec(stderr)?.[1];
  if (!hash) throw new Error('应用签名不可用。');
  return hash;
}

async function stageMac({ cache, root }, file, item) {
  await access(dirname(root), fs.constants.W_OK);
  if ((await lstat(cache)).dev !== (await lstat(root)).dev) throw new Error('应用和更新位于不同的磁盘。');
  const stage = await mkdtemp(join(cache, '.stage-'));
  await writeFile(join(stage, 'owner'), root, { flag: 'wx', mode: 0o600 });
  const mount = join(stage, 'image');
  const staged = join(stage, bundle);
  await mkdir(mount);
  let hash;
  try {
    await run(
      '/usr/bin/hdiutil',
      ['attach', file, '-readonly', '-nobrowse', '-noautoopen', '-mountpoint', mount],
      { timeout: 120000 },
    );
    try {
      const source = join(mount, bundle);
      hash = await macIdentity(source, item.version);
      await run('/usr/bin/ditto', [source, staged], { timeout: 120000 });
    } finally {
      try {
        await run('/usr/bin/hdiutil', ['detach', mount], { timeout: 15000 });
      } catch {
        await wait(1000);
        await run('/usr/bin/hdiutil', ['detach', mount], { timeout: 15000 });
      }
    }
  } finally {
    await rmdir(mount).catch(() => {});
  }
  if ((await macIdentity(staged, item.version)) !== hash) throw new Error('暂存的应用不匹配。');

  // No asynchronous work can be scheduled from Electron's final quit event.
  return () => {
    if (!fs.lstatSync(staged).isDirectory()) throw new Error('暂存目录已更改。');
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', staged], { timeout: 15000 });
    const detail = spawnSync('/usr/bin/codesign', ['-d', '--verbose=4', staged], {
      encoding: 'utf8',
      timeout: 5000,
    });
    if (detail.status !== 0 || !detail.stderr.split('\n').includes('CDHash=' + hash))
      throw new Error('暂存的应用已更改。');
    execFileSync(join(__dirname, '..', 'swap'), [root, staged], { timeout: 5000 });
  };
}

// A completed exchange leaves the old app here until the new editor starts.
// Never recurse into an image mount, symlink, or another directory in userData.
async function clearStages({ cache, root }) {
  if (!mac || !(await lstat(cache)).isDirectory()) return;
  for (const entry of await readdir(cache, { withFileTypes: true })) {
    if (!entry.isDirectory() || !/^\.stage-[a-zA-Z0-9]{6}$/.test(entry.name)) continue;
    const stage = join(cache, entry.name);
    const marker = join(stage, 'owner');
    if ((await readFile(marker, 'utf8').catch(() => undefined)) !== root) continue;
    const old = join(stage, bundle);
    if ((await lstat(old).catch(() => null))?.isDirectory()) {
      if (hasWorkspace(old)) continue;
      await rm(old, { recursive: true, force: true, maxRetries: 2 });
    }
    await unlink(marker);
    await rmdir(stage).catch(() => {});
  }
}

async function prepare(options, file, item) {
  const original = checkRoot(options);
  const install = mac
    ? await stageMac(options, file, item)
    : () => {
        checkFile(file, item);
        const child = spawn(file, ['/S', '--updated'], {
          cwd: options.cache,
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.on('error', () => {});
        child.unref();
        return child;
      };
  return () => {
    const live = checkRoot(options);
    if (original.ino !== live.ino || original.dev !== live.dev) throw new Error('安装位置已更改。');
    return install();
  };
}

module.exports = { prepare, clearStages, hasWorkspace, checkFile };
