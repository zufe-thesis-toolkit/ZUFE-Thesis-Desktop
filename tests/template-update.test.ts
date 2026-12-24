import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, open, readFile, readdir, rm, writeFile, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { crc32 } from 'node:zlib';
import { readPaper } from '../studio/src/common/document';
import { digest, newFolder, scan, type Entries } from '../studio/src/node/files';
import { Service } from '../studio/src/node/service';
import { latestRelease, newer, releaseArchive } from '../studio/src/node/template-release';
import { templateEntries, TemplateStore } from '../studio/src/node/template-store';

const template = resolve('resources/template');
const typst = resolve('runtime/typst', process.platform === 'win32' ? 'typst.exe' : 'typst');
const api = 'https://api.github.com/repos/zufe-thesis-toolkit/ZUFE-Thesis-Typst/releases/latest';
const zip = 'zufe-thesis-typst.zip';
const sums = 'SHA256SUMS.txt';

// Minimal stored ZIP fixture, including Unix mode bits to exercise link rejection.
function archive(files: Entries, symlink?: string): Buffer {
  const contents: Buffer[] = [];
  const index: Buffer[] = [];
  let position = 0;
  for (const [name, data] of files) {
    const path = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x800, 6);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(path.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(0x0314, 4);
    local.copy(entry, 6, 4);
    entry.writeUInt16LE(name === symlink ? 0o120777 : 0o100644, 40);
    entry.writeUInt32LE(position, 42);
    contents.push(local, path, data);
    index.push(entry, path);
    position += local.length + path.length + data.length;
  }
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(files.size, 8);
  end.writeUInt16LE(files.size, 10);
  end.writeUInt32LE(Buffer.concat(index).length, 12);
  end.writeUInt32LE(position, 16);
  return Buffer.concat([...contents, ...index, end]);
}

async function temporary(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'zufe-template-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

function mock(bytes: Buffer, version = '2.0.8') {
  const manifest = Buffer.from(digest(bytes) + '  ' + zip + '\n');
  const files = new Map([
    [zip, bytes],
    [sums, manifest],
  ]);
  const calls: string[] = [];
  const release = {
    tag_name: 'v' + version,
    draft: false,
    prerelease: false,
    assets: [...files].map(([name, data]) => ({
      name,
      size: data.length,
      digest: 'sha256:' + digest(data),
      state: 'uploaded',
      browser_download_url:
        'https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Typst/releases/download/v' + version + '/' + name,
    })),
  };
  const request: typeof fetch = async (input, init) => {
    const url = String(input);
    calls.push(url);
    assert.equal(init?.credentials, 'omit');
    assert.equal(init?.redirect, 'manual');
    assert.equal(init?.body, undefined);
    if (url === api) return Response.json(release);
    const data = files.get(url.split('/').at(-1)!)!;
    if (url.startsWith('https://ghfast.top/') && url.endsWith(zip))
      return new Response(new Uint8Array(data.length));
    return new Response(new Uint8Array(data));
  };
  return { release, request, calls, files };
}

test('only public stable GitHub assets can reach the accelerator; direct GitHub repairs mirror corruption', async () => {
  assert.ok(newer('2.0.10', '2.0.9'));
  assert.ok(!newer('2.0.7', '2.1.0'));
  const data = Buffer.from('sample');
  const remote = mock(data);
  const release = await latestRelease(remote.request);
  assert.deepEqual(remote.calls, [api]);
  assert.deepEqual(await releaseArchive(release, remote.request), data);
  assert.deepEqual(remote.calls.slice(-2), ['https://ghfast.top/' + release.zip.url, release.zip.url]);
  remote.release.assets[0].browser_download_url = 'https://invalid.example/template.zip';
  await assert.rejects(latestRelease(remote.request), /发布信息/);
  await assert.rejects(
    latestRelease(async () => new Response('', { status: 404 })),
    /公开模板/,
  );
  const changed = mock(data);
  changed.files.set(sums, Buffer.from('invalid'));
  await assert.rejects(releaseArchive(await latestRelease(changed.request), changed.request), /下载或校验/);
  assert.ok(!changed.calls.some((url) => url.endsWith(zip)));
});

test('reject links, traversal, case collisions, executable files and incomplete template data', async () => {
  const base = await scan(template, true);
  for (const path of [
    '../bad',
    '.zufe/../bad',
    '.zufe/src/bad.sh',
    '.zufe/src/CONFIG.typ',
    '.zufe/fonts/other.ttf',
  ]) {
    const entries = new Map(base);
    entries.set(path, Buffer.from('bad'));
    await assert.rejects(templateEntries(archive(entries), '2.0.8', base));
  }
  await assert.rejects(templateEntries(archive(base, '.zufe/lib.typ'), '2.0.8', base));
  const missing = new Map(base);
  missing.delete('.zufe/src/document.typ');
  await assert.rejects(templateEntries(archive(missing), '2.0.8', base));
});

test('a failed update keeps the previous verified template; a damaged cache falls back offline', async (t) => {
  const root = await temporary(t);
  const base = await scan(template, true);
  const first = mock(archive(base));
  const store = new TemplateStore(template, root, async () => {}, first.request);
  await store.update('2.0.8');
  const remote = mock(archive(base), '2.1.0');
  const next = new TemplateStore(
    template,
    root,
    async () => {
      throw new Error('broken');
    },
    remote.request,
  );
  await assert.rejects(next.update('2.1.0'), /不兼容/);
  assert.equal((await next.status()).current, '2.0.8');
  await writeFile(join(store.directory, digest(archive(base)) + '.zip'), 'corrupt');
  assert.deepEqual(await next.status(), { current: '2.0.7', bundled: '2.0.7', fallback: true });
  assert.equal((await next.reset()).current, '2.0.7');
});

test(
  'a real Typst compile precedes activation; new, existing and reverted papers remain independent',
  { skip: !existsSync(typst) && 'requires the Typst runtime' },
  async (t) => {
    const dataDir = await temporary(t);
    const files = await scan(template, true);
    files.set(
      '.zufe/lib.typ',
      Buffer.concat([files.get('.zufe/lib.typ')!, Buffer.from('\n// published update\n')]),
    );
    files.set('article/sample.typ', Buffer.from('example paper'));
    files.set('.docker/run.sh', Buffer.from('example tool'));
    const remote = mock(archive(files));
    const config = {
      template,
      typst,
      dataDir,
      runtime: resolve('runtime'),
      templateRequest: remote.request,
    };
    const service = new Service(config);
    const manuscript = { title: '示例' };
    const old = await service.create(join(dataDir, 'old'), manuscript);
    assert.equal(remote.calls.length, 0);
    assert.equal((await service.checkTemplate()).latest, '2.0.8');
    assert.equal((await service.updateTemplate('2.0.8')).current, '2.0.8');
    const offline = new Service({
      ...config,
      templateRequest: async () => {
        throw new Error('offline');
      },
    });
    const stale = join(dataDir, 'changed');
    await assert.rejects(offline.create(stale, manuscript, '2.0.7'), /模板已更改/);
    assert.equal(existsSync(stale), false);
    const fresh = await offline.create(join(dataDir, 'new'), manuscript, '2.0.8');
    assert.equal(readPaper(fresh.files).info.title, manuscript.title);
    assert.ok(readPaper(fresh.files).chapters.every((chapter) => !chapter.text));
    assert.ok(!existsSync(join(fresh.root, 'article/sample.typ')));
    assert.ok(!existsSync(join(fresh.root, '.docker/run.sh')));
    assert.match(await readFile(join(fresh.root, '.zufe/lib.typ'), 'utf8'), /published update/);
    assert.match(await readFile(join(fresh.root, 'typst.toml'), 'utf8'), /2.0.8/);
    assert.equal((await offline.open(old.root)).revision, old.revision);
    assert.equal((await offline.resetTemplate()).current, '2.0.7');
    const after = await offline.create(join(dataDir, 'after'), manuscript);
    assert.equal(after.revision, old.revision);
    assert.equal((await offline.open(fresh.root)).revision, fresh.revision);
  },
);

test('the active template cannot inject example assets, a missing core file fails before creation', async (t) => {
  const dataDir = await temporary(t);
  const bundled = join(dataDir, 'bundled');
  await cp(template, bundled, { recursive: true });
  await mkdir(join(bundled, 'assets'));
  await writeFile(join(bundled, 'assets/sample.svg'), '<svg/>');
  const app = new Service({ template: bundled, typst, dataDir });
  const project = await app.create(join(dataDir, 'fresh'), { title: '  新建工作区  ' }, '2.0.7');
  assert.equal(readPaper(project.files).info.title, '新建工作区');
  assert.deepEqual(project.assets, []);
  assert.equal(existsSync(join(project.root, 'assets/sample.svg')), false);
  await rm(join(bundled, '.zufe/src/structure.typ'));
  const root = join(dataDir, 'broken');
  await assert.rejects(app.create(root, { title: '测试' }), /模板不完整/);
  assert.equal(existsSync(root), false);
  assert.equal((await app.open(project.root)).revision, project.revision);
});

test('failed creation leaves an existing empty folder or new path reusable without deleting Finder metadata', async (t) => {
  const dataDir = await temporary(t);
  const selected = join(dataDir, 'selected');
  await mkdir(selected);
  await writeFile(join(selected, '.DS_Store'), 'keep');
  const files: Entries = new Map([
    ['index.typ', Buffer.from('content')],
    ['.zufe/lib.typ', Buffer.from('template')],
    ['.zufe/lib.typ/invalid', Buffer.from('file/folder collision')],
  ]);
  const fresh = join(dataDir, 'fresh');
  for (const path of [selected, fresh]) await assert.rejects(newFolder(path, files));
  assert.equal(existsSync(fresh), false);
  assert.deepEqual(await readdir(selected), ['.DS_Store']);
  assert.equal(await readFile(join(selected, '.DS_Store'), 'utf8'), 'keep');
  const app = new Service({ template, typst, dataDir });
  for (const path of [selected, fresh]) await app.create(path, { title: '重试' });
});

test('a short template write rolls back its prefix but keeps concurrent changes', async (t) => {
  const root = await temporary(t);
  const file = await open(join(root, 'probe'), 'wx');
  const prototype = Object.getPrototypeOf(file);
  await file.close();
  const bytes = Buffer.from('full template file');
  const entries: Entries = new Map([
    ['.zufe/lib.typ', bytes],
    ['index.typ', Buffer.from('index')],
  ]);
  const write = prototype.writeFile;
  let concurrent = false;
  t.mock.method(prototype, 'writeFile', async function (this: FileHandle, data: Buffer) {
    if (data !== bytes) return write.call(this, data);
    await write.call(this, concurrent ? Buffer.from('user') : bytes.subarray(0, 4));
    throw Object.assign(new Error('out of space'), { code: 'ENOSPC' });
  });
  const path = join(root, 'paper');
  await assert.rejects(newFolder(path, entries), { code: 'ENOSPC' });
  assert.equal(existsSync(path), false);
  concurrent = true;
  await assert.rejects(newFolder(path, entries), { code: 'ENOSPC' });
  assert.equal(await readFile(join(path, '.zufe/lib.typ'), 'utf8'), 'user');
  assert.equal(existsSync(join(path, 'index.typ')), false);
});
