import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { digest, inspect } from './files';

// Match the Core Fonts package and faces used by ZUFE-Thesis-Typst v2.0.7.
// Only the complete, unmodified installer and its EULA are shipped. Never
// execute a Windows binary or install a system font on either platform.
const installerHash = 'db56595ec6ef5d3de5c24994f001f03b2a13e37cee27bc25c58f6f43e8f807ab';
const faces = new Map([
  ['Times.TTF', '4e98adeff8ccc8ef4e3ece8d4547e288ff85fdc9c7ca711a4599c234874bbe86'],
  ['Timesbd.TTF', '4357b63cef20c01661a53c5dae70ffd20cb4765503aaed6d38b17a57c5a90bff'],
  ['Timesbi.TTF', '192e1b0d18e90334e999a99f8c32808d6a2e74b3698b8cd90c943c2249a46549'],
  ['Timesi.TTF', 'c25ae529b4cecdbca148b6ccb862ee0abad770af8b1fd29c8dba619d1b8da78a'],
]);

async function complete(folder: string) {
  if (!(await inspect(folder))?.isDirectory() || (await readdir(folder)).length !== faces.size) return false;
  for (const [file, sha] of faces) {
    const target = join(folder, file);
    if (!(await inspect(target))?.isFile() || digest(await readFile(target)) !== sha) return false;
  }
  return true;
}

export async function prepareTimes(archive: string, data: string): Promise<string> {
  const cache = join(data, 'typefaces');
  const installed = join(cache, 'times-' + installerHash.slice(0, 12));
  await mkdir(cache, { recursive: true, mode: 0o700 });
  if (await complete(installed)) return installed;
  if (digest(await readFile(archive)) !== installerHash)
    throw new Error('Times New Roman 安装档校验失败，请重新安装应用。');
  const stage = await mkdtemp(join(cache, 'times-'));
  try {
    const tar =
      process.platform === 'win32'
        ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
        : '/usr/bin/tar';
    await promisify(execFile)(tar, ['-xf', archive, '-C', stage, ...faces.keys()], {
      windowsHide: true,
      timeout: 15000,
    });
    if (!(await complete(stage))) throw new Error('Times New Roman 字体校验失败。');
    if (await complete(installed)) return installed;
    // Rebuild only our own versioned cache if a face was damaged.
    if (await inspect(installed)) await rm(installed, { recursive: true });
    await rename(stage, installed);
    return installed;
  } finally {
    await rm(stage, { force: true, recursive: true });
  }
}
