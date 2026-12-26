import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, open, readFile, readdir, rm, writeFile, type FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { readPaper } from '../studio/src/common/document';
import { newFolder, type Entries } from '../studio/src/node/files';
import { Service } from '../studio/src/node/service';

const template = resolve('resources/template');
const typst = resolve('runtime/typst', process.platform === 'win32' ? 'typst.exe' : 'typst');
async function temporary(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'zufe-template-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test('new projects always use the application bundle, ignoring old update caches and preserving existing copies', async (t) => {
  const dataDir = await temporary(t);
  const old = join(dataDir, 'templates');
  await mkdir(old);
  const state = JSON.stringify({ version: '9.9.9', sha: 'f'.repeat(64) });
  await writeFile(join(old, 'current.json'), state);
  const bundled = join(dataDir, 'bundle');
  await cp(template, bundled, { recursive: true });
  const app = new Service({ template: bundled, typst, dataDir });
  for (const name of ['checkTemplate', 'resetTemplate', 'updateTemplate', 'templateStatus'])
    assert.equal(name in app, false);
  const first = await app.create(join(dataDir, 'first'), { title: '旧论文' });
  const draft = { paper: readPaper(first.files), assets: first.assets };
  draft.paper.chapters[0].text = '升级前的未保存内容';
  await app.draft(first.root, first.revision, draft);
  const core = '.zufe/src/document.typ';
  const before = await readFile(join(template, core), 'utf8');
  await writeFile(join(bundled, core), before + '\n// Desktop upgrade');
  const upgraded = new Service({ template: bundled, typst, dataDir });
  const second = await upgraded.create(join(dataDir, 'second'), { title: '新论文' });
  assert.equal(await readFile(join(second.root, core), 'utf8'), before + '\n// Desktop upgrade');
  const reopened = await upgraded.open(first.root);
  assert.deepEqual(reopened.draft, JSON.parse(JSON.stringify(draft)));
  assert.equal(reopened.revision, first.revision);
  assert.deepEqual(reopened.files, first.files);
  assert.equal(await readFile(join(first.root, core), 'utf8'), before);
  assert.equal(await readFile(join(old, 'current.json'), 'utf8'), state);
});

test('the bundled template cannot inject example assets, a missing core file fails before creation', async (t) => {
  const dataDir = await temporary(t);
  const bundled = join(dataDir, 'bundled');
  await cp(template, bundled, { recursive: true });
  await mkdir(join(bundled, 'assets'));
  await writeFile(join(bundled, 'assets/sample.svg'), '<svg/>');
  const app = new Service({ template: bundled, typst, dataDir });
  const project = await app.create(join(dataDir, 'fresh'), { title: '  新建工作区  ' });
  assert.equal(readPaper(project.files).info.title, '新建工作区');
  assert.deepEqual(project.assets, []);
  assert.equal(existsSync(join(project.root, 'assets/sample.svg')), false);
  await rm(join(bundled, '.zufe/src/structure.typ'));
  const root = join(dataDir, 'broken.zufe');
  await assert.rejects(app.create(root, { title: '测试' }), /排版文件不完整/);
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
