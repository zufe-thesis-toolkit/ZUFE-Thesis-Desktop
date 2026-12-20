import { createHash } from 'node:crypto';
import { closeSync, createReadStream, openSync, readSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const targets = {
  'darwin-arm64': { directory: 'mac-arm64', suffix: 'mac-arm64.dmg' },
  'darwin-x64': { directory: 'mac', suffix: 'mac-x64.dmg' },
  'win32-x64': { directory: 'win-unpacked', suffix: 'win-x64.exe' },
};

export function hostTarget(expected = process.env.ZUFE_TARGET) {
  const id = process.platform + '-' + process.arch;
  if (!Object.hasOwn(targets, id)) throw new Error('请使用 macOS arm64、macOS x64 或 Windows x64 的 Node.js。');
  if (expected && expected !== id) throw new Error('构建机与目标不一致，预期 ' + expected + '，实际 ' + id);
  return id;
}

export const installer = (target, version) => 'ZUFE-Thesis-Desktop-' + version + '-' + targets[target].suffix;

export async function sha256(path) {
  const hash = createHash('sha256');
  for await (const data of createReadStream(path)) hash.update(data);
  return hash.digest('hex');
}

// Trust binary headers, not the filename, a previous build's metadata or npm's
// requested arch. macos-trash is a legitimate universal Mach-O helper.
export function checkBinary(path, target) {
  const fd = openSync(path, 'r');
  try {
    const header = Buffer.alloc(4096);
    const length = readSync(fd, header, 0, header.length, 0);
    if (target === 'win32-x64') {
      const offset = header.readUInt32LE(60);
      if (
        header.readUInt16LE() === 0x5a4d &&
        offset >= 64 &&
        offset + 26 <= length &&
        header.readUInt32LE(offset) === 0x4550 &&
        header.readUInt16LE(offset + 4) === 0x8664 &&
        header.readUInt16LE(offset + 24) === 0x20b
      )
        return;
    } else if (target === 'darwin-arm64' || target === 'darwin-x64') {
      const cpu = target === 'darwin-arm64' ? 0x0100000c : 0x01000007;
      if (length >= 32 && header.readUInt32LE() === 0xfeedfacf && header.readUInt32LE(4) === cpu) return;
      const magic = header.readUInt32BE();
      if (magic === 0xcafebabe || magic === 0xcafebabf) {
        const stride = magic === 0xcafebabe ? 20 : 32;
        const slices = header.readUInt32BE(4);
        if (8 + slices * stride <= length) {
          for (let i = 0; i < slices; i++) {
            const at = 8 + i * stride;
            if (header.readUInt32BE(at) !== cpu) continue;
            const offset = stride === 20 ? header.readUInt32BE(at + 8) : Number(header.readBigUInt64BE(at + 8));
            if (
              Number.isSafeInteger(offset) &&
              readSync(fd, header, 0, 32, offset) === 32 &&
              header.readUInt32LE() === 0xfeedfacf &&
              header.readUInt32LE(4) === cpu
            )
              return;
            break;
          }
        }
      }
    }
    throw new Error('二进制架构不匹配，预期 ' + target + '，请清理依赖后重新构建。文件 ' + path);
  } finally {
    closeSync(fd);
  }
}

export function checkRuntime(runtime, target) {
  const win = target === 'win32-x64';
  const exe = win ? '.exe' : '';
  for (const path of [
    'typst/typst' + exe,
    'plugins/tinymist/extension/out/tinymist' + exe,
    ...(win ? ['git/cmd/git.exe', 'git/ucrt64/bin/git.exe'] : ['git/bin/git']),
  ])
    checkBinary(join(runtime, path), target);
}

export function checkTheia(lib, target) {
  const win = target === 'win32-x64';
  const native = [
    'drivelist.node',
    'keymapping.node',
    'keytar.node',
    'watcher.node',
    ...(win ? ['rg.exe', 'crypt32.node'] : ['rg']),
  ];
  for (const file of native) checkBinary(join(lib, 'backend/native', file), target);
  checkBinary(join(lib, 'backend', win ? 'windows-trash.exe' : 'macos-trash'), target);
  const prebuilds = join(lib, 'prebuilds');
  if (readdirSync(prebuilds).some((name) => name !== target))
    throw new Error('终端组件混入了其他平台，请清理 desktop/lib 后重新构建。');
  for (const file of win
    ? ['conpty.node', 'conpty_console_list.node', 'conpty/conpty.dll', 'conpty/OpenConsole.exe']
    : ['pty.node', 'spawn-helper'])
    checkBinary(join(prebuilds, target, file), target);
  for (const file of readdirSync(join(lib, 'backend/native'))) {
    if (!native.includes(file) && /\.(node|dll|dylib|exe)$/i.test(file))
      checkBinary(join(lib, 'backend/native', file), target);
  }
}
