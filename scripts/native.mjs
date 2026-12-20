// npm ci --ignore-scripts intentionally skips dependency lifecycle scripts.
// Prepare only Electron and the Node-API addons needed by this application.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const modules = fileURLToPath(new URL('../node_modules/', import.meta.url));
const electron = join(modules, 'electron');
const nodeGyp = join(modules, 'node-gyp/bin/node-gyp.js');
const windows = process.platform === 'win32';
const force = process.argv.includes('--force');
const executable = windows ? 'electron.exe' : 'Electron.app/Contents/MacOS/Electron';

if (!existsSync(join(electron, 'dist', executable)) || !existsSync(join(electron, 'path.txt'))) {
  execFileSync(process.execPath, ['install.js'], { cwd: electron, stdio: 'inherit' });
}

for (const [name, target] of [
  ['@theia/ffmpeg', 'ffmpeg.node'],
  ['keytar', 'keytar.node'],
  ['native-keymap', 'keymapping.node'],
  ['drivelist', 'drivelist.node'],
]) {
  const cwd = join(modules, name);
  const binary = join(cwd, 'build/Release', target);
  if (!force && existsSync(binary)) continue;

  console.log('编译 ' + name);
  const options = { cwd, stdio: 'inherit' };
  // node-gyp honors npm_config_nodedir for builders with cached Node headers.
  if (windows) {
    execFileSync(process.execPath, [nodeGyp, 'rebuild'], options);
  } else {
    execFileSync(process.execPath, [nodeGyp, 'clean', 'configure'], options);
    // Older addon gyp files can override the language level required by Node 24.
    execFileSync('make', ['-C', 'build', 'CXX.target=c++ -std=c++20'], options);
  }
  if (!existsSync(binary)) throw new Error(name + ' 编译后未生成 ' + target);
}
