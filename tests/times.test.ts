import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { prepareTimes } from '../studio/src/node/times';

const archive = resolve('runtime/font-packages/times32.exe');
const requiresRuntime = { skip: !existsSync(archive) && 'requires prepared Core Fonts runtime' };
// Independent fingerprints of the four historical faces in the native template.
const faces = {
  'Times.TTF': '4e98adeff8ccc8ef4e3ece8d4547e288ff85fdc9c7ca711a4599c234874bbe86',
  'Timesbd.TTF': '4357b63cef20c01661a53c5dae70ffd20cb4765503aaed6d38b17a57c5a90bff',
  'Timesbi.TTF': '192e1b0d18e90334e999a99f8c32808d6a2e74b3698b8cd90c943c2249a46549',
  'Timesi.TTF': 'c25ae529b4cecdbca148b6ccb862ee0abad770af8b1fd29c8dba619d1b8da78a',
};

async function temporary(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'zufe-times-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function verify(dir: string) {
  assert.deepEqual((await readdir(dir)).sort(), Object.keys(faces));
  for (const [name, hash] of Object.entries(faces)) {
    assert.equal(
      createHash('sha256')
        .update(await readFile(join(dir, name)))
        .digest('hex'),
      hash,
      name,
    );
  }
}

test('an unverified installer cannot publish any Times New Roman faces', async (t) => {
  const root = await temporary(t);
  const invalid = join(root, 'times32.exe');
  await writeFile(invalid, Buffer.alloc(661728));
  await assert.rejects(prepareTimes(invalid, root), /校验/);
  const cache = join(root, 'typefaces');
  if (existsSync(cache)) assert.deepEqual(await readdir(cache), []);
});

test('repeated Times preparation reuses exactly the four verified native faces', requiresRuntime, async (t) => {
  const root = await temporary(t);
  const dir = await prepareTimes(archive, root);
  assert.equal(dirname(dir), join(root, 'typefaces'));
  await verify(dir);
  const regular = join(dir, 'Times.TTF');
  await utimes(regular, 1_000_000_000, 1_000_000_000);
  const before = await stat(regular);
  assert.equal(await prepareTimes(archive, root), dir);
  assert.equal((await stat(regular)).mtimeMs, before.mtimeMs);
  assert.deepEqual(await readdir(dirname(dir)), [basename(dir)]);
  await verify(dir);
});

test(
  'Times repairs a same-size corruption, a missing face and a stale cache without touching unrelated files',
  requiresRuntime,
  async (t) => {
    const root = await temporary(t);
    const dir = await prepareTimes(archive, root);
    const other = join(dirname(dir), 'keep.txt');
    await writeFile(other, '留存');
    const italic = join(dir, 'Timesi.TTF');
    const bytes = await readFile(italic);
    bytes[bytes.length - 1] ^= 1;
    await writeFile(italic, bytes);
    const invalid = join(root, 'invalid.exe');
    await writeFile(invalid, 'corrupt');
    await assert.rejects(prepareTimes(invalid, root), /校验/);
    assert.deepEqual(await readFile(italic), bytes);
    await verify(await prepareTimes(archive, root));
    await rm(join(dir, 'Timesbi.TTF'));
    await verify(await prepareTimes(archive, root));
    await writeFile(join(dir, 'stale.ttf'), 'stale');
    await verify(await prepareTimes(archive, root));
    assert.equal(await readFile(other, 'utf8'), '留存');
    assert.deepEqual((await readdir(dirname(dir))).sort(), ['keep.txt', basename(dir)]);
  },
);
