// Only the publisher runs this. Neither a build machine nor the installed
// app needs the release signing key.
import { createPrivateKey, sign } from 'node:crypto';
import { lstat, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { installer, targets, sha256 } from './targets.mjs';
import manifest from '../desktop/update/manifest.cjs';

const { version } = JSON.parse(await readFile(new URL('../desktop/package.json', import.meta.url), 'utf8'));
const directory = resolve(process.argv[2] || 'release/v' + version);
const keyFile =
  process.env.ZUFE_UPDATE_KEY_FILE || join(homedir(), '.config/zufe-thesis-desktop/release-ed25519.pem');
const stat = await lstat(keyFile);
if (!stat.isFile() || (process.platform !== 'win32' && stat.mode & 0o077))
  throw new Error('请使用仅账户本人可读写的发布私钥。');
const key = createPrivateKey(await readFile(keyFile));
const sums = (await readFile(join(directory, 'SHA256SUMS'), 'utf8')).trim().split(/\r?\n/);
const files = {};
for (const target of Object.keys(targets)) {
  const name = installer(target, version);
  const path = join(directory, name);
  const item = await lstat(path);
  const digest = await sha256(path);
  if (!item.isFile() || !sums.includes(digest + '  ' + name)) throw new Error('安装包校验失败：' + name);
  files[name] = { size: item.size, sha256: digest };
}
const release = { version, files };
const signature = sign(null, manifest.signedBytes(release), key).toString('base64');
const bytes = Buffer.from(JSON.stringify({ release, signature }, null, 2) + '\n');
for (const target of Object.keys(targets)) manifest.readManifest(bytes, target);
await writeFile(join(directory, 'update.json'), bytes);
console.log('已签名并验证 v' + version + ' 自动更新清单。');
