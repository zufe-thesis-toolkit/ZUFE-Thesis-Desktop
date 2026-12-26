const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const { lstat, mkdir, open, readdir, rename, statfs, unlink } = require('node:fs/promises');
const { join } = require('node:path');
const { feed, newer, readManifest } = require('./manifest.cjs');

// Read at most the signed length, even when the server sends a chunked body.
async function receive(request, url, max, timeout, consume) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const response = await request(url, {
      signal: controller.signal,
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'follow',
    });
    if (response.status !== 200 || !response.body || Number(response.headers.get('content-length')) > max)
      throw new Error('无法获取更新。');
    let size = 0;
    for await (const bytes of response.body) {
      size += bytes.byteLength;
      if (size > max) throw new Error('下载内容过长。');
      await consume(bytes);
    }
    return size;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

async function latest({ request, target, publicKey }) {
  const parts = [];
  await receive(request, feed, 16384, 15000, (bytes) => parts.push(bytes));
  return readManifest(Buffer.concat(parts), target, publicKey);
}

async function cached(file, item) {
  const stat = await lstat(file).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!stat) return false;
  if (!stat.isFile()) throw new Error('更新缓存不可用。');
  if (stat.size !== item.size) return false;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex') === item.sha256;
}

async function cacheDirectory(cache) {
  await mkdir(cache, { recursive: true, mode: 0o700 });
  if (!(await lstat(cache)).isDirectory()) throw new Error('更新目录不可用。');
}

async function download({ request, cache }, item) {
  await cacheDirectory(cache);
  const file = join(cache, item.name);
  if (await cached(file, item)) return file;
  const space = await statfs(cache);
  if (space.bavail * space.bsize < item.size * 5) throw new Error('更新空间不足。');
  const temporary = file + '.part';
  const output = await open(temporary, 'wx', 0o600);
  try {
    const hash = createHash('sha256');
    const size = await receive(request, item.url, item.size, 30 * 60 * 1000, async (chunk) => {
      hash.update(chunk);
      await output.writeFile(chunk);
    });
    if (size !== item.size || hash.digest('hex') !== item.sha256) throw new Error('更新文件校验失败。');
    await output.sync();
    await output.close();
    await rename(temporary, file);
    return file;
  } finally {
    await output.close();
    await unlink(temporary).catch(() => {});
  }
}

// Run once per launch with the app's single-instance lock held. Never scan
// paper directories or prune unrelated items in the user profile.
async function prune({ cache, current }) {
  await cacheDirectory(cache);
  for (const entry of await readdir(cache, { withFileTypes: true })) {
    const match = /^ZUFE-Thesis-Desktop-(\d+\.\d+\.\d+)-(?:mac-(?:arm64|x64)\.dmg|win-x64\.exe)(\.part)?$/.exec(
      entry.name,
    );
    if (entry.isFile() && match && (match[2] || !newer(match[1], current)))
      await unlink(join(cache, entry.name)).catch(() => {});
  }
}

module.exports = { latest, download, prune };
