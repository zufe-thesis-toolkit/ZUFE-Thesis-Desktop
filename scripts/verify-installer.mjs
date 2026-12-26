// Run after packaging. Never install an NSIS application on a developer's PC.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { hostTarget, installer, sha256, targets } from './targets.mjs';

const host = hostTarget();
const win = process.platform === 'win32';
const product = 'ZUFE Thesis Desktop';
const app = product + '.app';
const { version } = JSON.parse(await readFile('desktop/package.json', 'utf8'));
const name = installer(host, version);
const file = resolve('release', name);
const item = { name, version, sha256: await sha256(file), size: (await stat(file)).size };
assert.equal((await readFile(file + '.sha256', 'utf8')).trim(), item.sha256 + '  ' + name);
if (win && (process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_KIND !== 'github-hosted'))
  throw new Error('Windows 安装测试仅限临时 GitHub 托管运行器。');

const temp = await realpath(await mkdtemp(join(tmpdir(), 'zufe-install-')));
const cache = join(temp, 'update');
const root = join(temp, win ? 'program' : app);
const options = { root, cache, current: version };
const resources = join(root, win ? 'resources' : 'Contents/Resources', 'app');
const paper = join(temp, '我的研究.ZUFE');
const original = '保留论文与本机草稿';
try {
  await mkdir(cache);
  await mkdir(paper);
  await writeFile(join(paper, 'index.typ'), original);
  if (win) {
    const invalid = join(temp, '文件.zufe');
    const hidden = join(temp, '.zufe');
    await mkdir(hidden);
    await writeFile(invalid, original);
    const selected = execFileSync(
      resolve('desktop/native/build/Release/test-picker.exe'),
      [temp, paper, invalid, hidden],
      { timeout: 20000 },
    );
    // Explorer expands short paths such as RUNNER~1 in the system temp path.
    assert.equal(await realpath(selected.toString('utf16le')), await realpath(paper));
    console.log('PASS Windows Explorer navigated a folder and accepted only a workspace');
    execFileSync(file, ['/S', '/D=' + root], { windowsVerbatimArguments: true, timeout: 120000 });
  } else {
    const source = resolve('release', targets[host].directory, app);
    if (process.env.RUNNER_KIND === 'github-hosted')
      execFileSync(
        '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister',
        ['-f', source],
      );
    execFileSync('swift', ['tests/macos-picker.swift', temp, paper], { stdio: 'inherit' });
    execFileSync('ditto', [source, root]);
  }
  const pkg = async () => JSON.parse(await readFile(join(resources, 'package.json'), 'utf8'));
  assert.equal((await pkg()).version, version);
  const { prepare, clearStages } = createRequire(import.meta.url)(join(resources, 'update/install.cjs'));
  const install = await prepare(options, file, item);
  // Use the real package for both sides. An added file distinguishes the old
  // installation. Re-check a paper added after staging and before quitting.
  const misplaced = join(root, '论文.zufe');
  await rename(paper, misplaced);
  assert.throws(install, /安装目录/);
  await rename(misplaced, paper);
  const marker = join(resources, 'old-installation');
  await writeFile(marker, 'old');
  if (win) {
    const child = install();
    child.ref();
    const [code] = await once(child, 'exit', { signal: AbortSignal.timeout(120000) });
    assert.equal(code, 0);
  } else {
    install();
    execFileSync('codesign', ['--verify', '--deep', '--strict', root]);
    await clearStages(options);
    assert.deepEqual(await readdir(cache), []);
  }
  assert.equal((await pkg()).version, version);
  await assert.rejects(stat(marker), { code: 'ENOENT' });
  assert.equal(await readFile(join(paper, 'index.typ'), 'utf8'), original);
  console.log(
    'PASS',
    host,
    'installed a verified package, guarded a misplaced paper and preserved the neighboring workspace',
  );
} finally {
  await rm(temp, { recursive: true, force: true, maxRetries: 3 });
}
