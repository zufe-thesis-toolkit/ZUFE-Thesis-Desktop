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
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Arch, Platform, build } from 'electron-builder';
import { checkBinary, checkRuntime, checkTheia, hostTarget, installer, sha256, targets } from './targets.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const platform = hostTarget();
const mac = process.platform === 'darwin';
const arch = process.arch === 'arm64' ? Arch.arm64 : Arch.x64;
const directoryOnly = process.argv.includes('--dir');
const desktop = join(root, 'desktop');
const runtime = join(root, 'runtime');
const output = join(root, 'release');
const electronDist = join(root, 'node_modules/electron/dist');
const metadata = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8'));
const { name, productName, description, author, version, license, main } = metadata;
const electronVersion = metadata.devDependencies.electron;
const filename = installer(platform, version);
const bundle = join(output, targets[platform].directory);
const run = (executable, args) => execFileSync(executable, args, { stdio: 'inherit', cwd: root });

function requireFile(path) {
  if (!existsSync(path)) throw new Error('缺少打包资源 ' + path);
}

function checkElectron(directory, name) {
  checkBinary(join(directory, mac ? 'MacOS/' + name : name + '.exe'), platform);
  // Theia replaces this library from a cache keyed by Electron version only.
  const codec = mac ? 'Frameworks/Electron Framework.framework/Libraries/libffmpeg.dylib' : 'ffmpeg.dll';
  checkBinary(join(directory, codec), platform);
}

async function checkPackage({ appOutDir, packager }) {
  if (basename(appOutDir) !== targets[platform].directory) throw new Error('安装目录与目标架构不一致。');
  const resources = packager.getResourcesDir(appOutDir);
  const app = join(resources, 'app');
  checkElectron(mac ? join(resources, '..') : appOutDir, productName);
  checkRuntime(join(resources, 'runtime'), platform);
  checkTheia(join(app, 'lib'), platform);
  checkBinary(join(app, mac ? 'swap' : 'workspace.exe'), platform);
  for (const file of [
    main,
    'update/index.cjs',
    'update/manifest.cjs',
    'update/download.cjs',
    'update/install.cjs',
    'lib/backend/electron-main.js',
    'lib/backend/main.js',
    'lib/backend/package.json',
    'lib/frontend/index.html',
    'lib/frontend/pdf.worker.min.mjs',
    'lib/frontend/editor.worker.js',
    'lib/frontend/preload.js',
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

async function signAndPackageMac(stage) {
  const app = join(bundle, productName + '.app');
  run('codesign', ['--force', '--deep', '--sign', '-', '--timestamp=none', app]);
  run('codesign', ['--verify', '--deep', '--strict', app]);
  if (directoryOnly) return;

  const source = join(stage, 'image');
  mkdirSync(source);
  run('ditto', [app, join(source, basename(app))]);
  symlinkSync('/Applications', join(source, 'Applications'));
  const dmg = join(output, filename);
  const create = [
    'create',
    '-ov',
    '-volname',
    productName,
    '-srcfolder',
    source,
    '-fs',
    'HFS+',
    '-format',
    'ULMO',
    dmg,
  ];
  // A background process on macOS can temporarily hold the staging volume.
  // Only retry that error. A bad image or a failed signature must stop the build.
  for (let attempt = 1; ; attempt++) {
    try {
      execFileSync('hdiutil', create, { cwd: root, stdio: ['ignore', 'inherit', 'pipe'] });
      break;
    } catch (error) {
      if (attempt >= 3 || !/Resource busy|资源忙/i.test(String(error.stderr))) throw error;
      console.warn('磁盘映像正被占用，稍后重试。');
      await wait(attempt * 5000);
    }
  }
  run('hdiutil', ['verify', dmg]);
  console.log(dmg);
}

checkElectron(mac ? join(electronDist, 'Electron.app/Contents') : electronDist, mac ? 'Electron' : 'electron');
if (readFileSync(join(electronDist, 'version'), 'utf8').trim().replace(/^v/, '') !== electronVersion)
  throw new Error('Electron 版本与 desktop/package.json 不一致。');
checkRuntime(runtime, platform);
if (existsSync(join(runtime, 'git'))) throw new Error('检测到旧运行环境，请先运行 npm run prepare:runtime。');
checkTheia(join(desktop, 'lib'), platform);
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
  cpSync(join(desktop, 'update'), join(app, 'update'), { recursive: true });
  if (mac) {
    const swap = join(app, 'swap');
    run('/usr/bin/clang', [
      '-arch',
      process.arch === 'arm64' ? 'arm64' : 'x86_64',
      '-mmacosx-version-min=13.0',
      '-O2',
      join(desktop, 'native/swap.c'),
      '-o',
      swap,
    ]);
    run('codesign', ['--force', '--sign', '-', '--timestamp=none', swap]);
  } else copyFileSync(join(desktop, 'native/build/Release/workspace.exe'), join(app, 'workspace.exe'));
  cpSync(join(desktop, 'lib'), join(app, 'lib'), {
    recursive: true,
    // Our split views live in one React workspace. Theia also builds a
    // second copy of Monaco for detachable IDE widgets, which are not exposed.
    filter: (path) =>
      !path.endsWith('.map') &&
      basename(path) !== '.DS_Store' &&
      !/^secondary-window\.(?:html|js|css)$/.test(basename(path)),
  });
  await build({
    projectDir: app,
    targets: mac
      ? Platform.MAC.createTarget('dir', arch)
      : Platform.WINDOWS.createTarget(directoryOnly ? 'dir' : 'nsis', arch),
    publish: 'never',
    config: {
      appId: 'org.zufe-thesis-toolkit.studio',
      productName,
      electronVersion,
      electronLanguages: ['zh', 'en'],
      compression: 'maximum',
      electronDist,
      asar: false,
      npmRebuild: false,
      directories: { output },
      files: ['package.json', main, 'workspace.exe', 'swap', 'update/*.cjs', 'lib/**/*'],
      extraResources: [{ from: runtime, to: 'runtime' }],
      mac: {
        icon: join(root, 'resources/brand/icon.icns'),
        identity: null,
        category: 'public.app-category.education',
        extendInfo: {
          CFBundleDocumentTypes: [
            {
              CFBundleTypeName: 'ZUFE 论文工作区',
              CFBundleTypeRole: 'Editor',
              LSHandlerRank: 'Owner',
              LSTypeIsPackage: true,
              LSItemContentTypes: ['org.zufe-thesis-toolkit.workspace'],
              CFBundleTypeExtensions: ['zufe'],
            },
          ],
          UTExportedTypeDeclarations: [
            {
              UTTypeIdentifier: 'org.zufe-thesis-toolkit.workspace',
              UTTypeDescription: 'ZUFE 论文工作区',
              UTTypeConformsTo: ['com.apple.package'],
              UTTypeTagSpecification: { 'public.filename-extension': ['zufe'] },
            },
          ],
        },
      },
      win: { icon: join(root, 'resources/brand/icon.ico') },
      nsis: {
        artifactName: filename,
        oneClick: true,
        perMachine: false,
        include: join(desktop, 'native/installer.nsh'),
      },
      afterPack: checkPackage,
    },
  });
  if (mac) await signAndPackageMac(stage);
  if (!directoryOnly) {
    const path = join(output, filename);
    const digest = await sha256(path);
    writeFileSync(path + '.sha256', digest + '  ' + filename + '\n');
    console.log('SHA-256', digest, filename);
  }
} finally {
  rmSync(stage, { recursive: true, force: true });
}
