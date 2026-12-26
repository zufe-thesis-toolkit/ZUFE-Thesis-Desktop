// npm ci --ignore-scripts intentionally skips dependency lifecycle scripts.
// Prepare only Electron and the Node-API addons needed by this application.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBinary, hostTarget } from './targets.mjs';

const platform = hostTarget();
const modules = fileURLToPath(new URL('../node_modules/', import.meta.url));
const electron = join(modules, 'electron');
const nodeGyp = join(modules, 'node-gyp/bin/node-gyp.js');
const windows = process.platform === 'win32';
const force = process.argv.includes('--force');
const executable = windows ? 'electron.exe' : 'Electron.app/Contents/MacOS/Electron';

if (!existsSync(join(electron, 'dist', executable)) || !existsSync(join(electron, 'path.txt'))) {
  // Electron's installer otherwise auto-selects arm64 under Rosetta even
  // when the entire build (including all optional npm packages) is x64.
  execFileSync(process.execPath, ['install.js'], {
    cwd: electron,
    stdio: 'inherit',
    env: {
      ...process.env,
      npm_config_arch: process.arch,
      ELECTRON_INSTALL_ARCH: process.arch,
      ELECTRON_INSTALL_PLATFORM: process.platform,
    },
  });
}
checkBinary(join(electron, 'dist', executable), platform);

if (windows) {
  const cwd = fileURLToPath(new URL('../desktop/native/', import.meta.url));
  execFileSync(process.execPath, [nodeGyp, 'rebuild', '--arch=x64'], { cwd, stdio: 'inherit' });
  checkBinary(join(cwd, 'build/Release/workspace.exe'), platform);
}

for (const [name, target] of [
  ['@theia/ffmpeg', 'ffmpeg.node'],
  ['keytar', 'keytar.node'],
  ['native-keymap', 'keymapping.node'],
  ['drivelist', 'drivelist.node'],
]) {
  const cwd = join(modules, name);
  const binary = join(cwd, 'build/Release', target);
  if (!force && existsSync(binary)) {
    checkBinary(binary, platform);
    continue;
  }

  console.log('编译 ' + name);
  const options = { cwd, stdio: 'inherit' };
  // node-gyp honors npm_config_nodedir for builders with cached Node headers.
  if (windows) {
    execFileSync(process.execPath, [nodeGyp, 'rebuild', '--arch=' + process.arch], options);
  } else {
    execFileSync(process.execPath, [nodeGyp, 'clean', 'configure', '--arch=' + process.arch], options);
    // Older addon gyp files can override the language level required by Node 24.
    execFileSync('make', ['-C', 'build', 'CXX.target=c++ -std=c++20'], options);
  }
  if (!existsSync(binary)) throw new Error(name + ' 编译后未生成 ' + target);
  checkBinary(binary, platform);
}
