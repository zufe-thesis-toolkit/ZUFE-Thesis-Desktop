import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Arch, Platform, build } from 'electron-builder';

const root = fileURLToPath(new URL('..', import.meta.url));
const mac = process.platform === 'darwin';
if (!((mac && process.arch === 'arm64') || (process.platform === 'win32' && process.arch === 'x64'))) {
  throw new Error('请在 macOS Apple Silicon 或 Windows x64 上打包。');
}
const directoryOnly = process.argv.includes('--dir');
const desktop = join(root, 'desktop');
const runtime = join(root, 'runtime');
const output = join(root, 'release');
const electronDist = join(root, 'node_modules/electron/dist');
const metadata = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'));
const { name, productName, description, author, version, license, main } = metadata;
const electronVersion = metadata.devDependencies.electron;
const filename = 'ZUFE-Thesis-Desktop-' + version;
const run = (executable, args) => execFileSync(executable, args, { stdio: 'inherit', cwd: root });

function requireFile(path) {
  if (!existsSync(path)) throw new Error('缺少打包资源 ' + path);
}

async function checkPackage({ appOutDir, packager }) {
  const resources = packager.getResourcesDir(appOutDir);
  const app = join(resources, 'app');
  for (const file of [
    main,
    'lib/backend/electron-main.js',
    'lib/backend/main.js',
    'lib/backend/package.json',
    'lib/backend/plugin-host.js',
    'lib/frontend/index.html',
    'lib/frontend/pdf.worker.min.mjs',
    'lib/frontend/editor.worker.js',
    'lib/frontend/preload.js',
    ...['drivelist', 'keymapping', 'keytar', 'watcher'].map((n) => 'lib/backend/native/' + n + '.node'),
  ])
    requireFile(join(app, file));
  // A missing hidden template file can produce a functional editor that
  // cannot create or compile a thesis. Check every staged runtime entry.
  for (const item of readdirSync(runtime, { recursive: true, withFileTypes: true })) {
    if (!item.isDirectory())
      requireFile(join(resources, 'runtime', relative(runtime, item.parentPath), item.name));
  }
  if (existsSync(join(app, 'node_modules'))) throw new Error('应用内意外包含了构建依赖。');
}

function signAndPackageMac(stage) {
  const app = join(output, 'mac-arm64', productName + '.app');
  run('codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', app]);
  run('codesign', ['--verify', '--deep', '--strict', app]);
  if (directoryOnly) return;

  const source = join(stage, 'image');
  mkdirSync(source);
  run('ditto', [app, join(source, basename(app))]);
  symlinkSync('/Applications', join(source, 'Applications'));
  const dmg = join(output, filename + '-mac-arm64.dmg');
  run('hdiutil', [
    'create',
    '-ov',
    '-volname',
    productName,
    '-srcfolder',
    source,
    '-fs',
    'HFS+',
    '-format',
    'UDZO',
    '-imagekey',
    'zlib-level=9',
    dmg,
  ]);
  run('hdiutil', ['verify', dmg]);
  console.log(dmg);
}

requireFile(join(runtime, 'template/.zufe/lib.typ'));
requireFile(join(runtime, 'template/.gitignore'));
for (const file of ['lm.zip', 'lm-math.zip', 'times32.exe', 'corefonts.txt'])
  requireFile(join(runtime, 'font-packages', file));
const allowed = ['latinmodern-math.otf', 'lmmono12-regular.otf', 'lmmono9-regular.otf', 'lmsans10-regular.otf'];
const stagedFonts = readdirSync(join(runtime, 'fonts'), { recursive: true })
  .filter((file) => /\.(?:ot[cf]|tt[cf])$/i.test(file))
  .map((file) => basename(file))
  .sort();
if (stagedFonts.join() !== allowed.join()) throw new Error('安装包的字体清单不一致，请重新准备运行环境。');
requireFile(join(desktop, 'lib/backend/electron-main.js'));
if (existsSync(join(runtime, 'template/.zufe/fonts'))) throw new Error('请从运行环境中移除本机论文字体。');
run(process.execPath, ['scripts/notices.mjs']);
requireFile(join(runtime, 'licenses/npm.txt'));

// Theia bundles runtime dependencies, including native bindings, under lib.
// Keep the build workspace and its dependency tree out of the final archive.
const stage = mkdtempSync(join(tmpdir(), 'zufe-package-'));
try {
  const app = join(stage, 'app');
  mkdirSync(app);
  writeFileSync(
    join(app, 'package.json'),
    JSON.stringify({ name, productName, description, author, version, license, main }, null, 2),
  );
  copyFileSync(join(desktop, main), join(app, main));
  cpSync(join(desktop, 'lib'), join(app, 'lib'), {
    recursive: true,
    filter: (path) => !path.endsWith('.map') && basename(path) !== '.DS_Store',
  });
  await build({
    projectDir: app,
    targets: mac
      ? Platform.MAC.createTarget('dir', Arch.arm64)
      : Platform.WINDOWS.createTarget(directoryOnly ? 'dir' : 'nsis', Arch.x64),
    publish: 'never',
    config: {
      appId: 'org.zufe-thesis-toolkit.studio',
      productName,
      electronVersion,
      electronDist,
      asar: false,
      npmRebuild: false,
      directories: { output },
      files: ['package.json', main, 'lib/**/*'],
      extraResources: [{ from: runtime, to: 'runtime' }],
      mac: {
        icon: join(root, 'public/brand/icon.icns'),
        identity: null,
        category: 'public.app-category.education',
      },
      win: { icon: join(root, 'public/brand/icon.ico') },
      nsis: { artifactName: filename + '-win-x64.exe', oneClick: true, perMachine: false },
      afterPack: checkPackage,
    },
  });
  if (mac) signAndPackageMac(stage);
} finally {
  rmSync(stage, { recursive: true, force: true });
}
