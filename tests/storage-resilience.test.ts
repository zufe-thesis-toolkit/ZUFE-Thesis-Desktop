import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { draftPaper, readPaper } from '../studio/src/common/document';
import { Service } from '../studio/src/node/service';
import { publish, scan } from '../studio/src/node/files';

const chapter = 'article/introduction.typ';
async function fixture(t: TestContext) {
  const work = await mkdtemp(join(tmpdir(), 'zufe-fault-test-'));
  t.after(() => rm(work, { recursive: true, force: true, maxRetries: 4 }));
  const root = join(work, '手稿 ①.zufe');
  const options = {
    template: resolve('resources/template'),
    typst: resolve('runtime/typst/typst'),
    dataDir: join(work, 'profile'),
  };
  const service = new Service(options);
  const initial = await service.create(root, { title: '我的论文', date: '2025-05-16' });
  const dir = join(options.dataDir, 'drafts');
  const draft = { paper: draftPaper(readPaper(initial.files)), assets: [] };
  draft.paper.chapters.find((c) => c.kind === 'body')!.text = '尚未完成的内容 $a';
  return { root, options, initial, service, dir, draft };
}

test('a conflict on the last destination rolls back earlier edits, removals and additions', async (t) => {
  const { root } = await fixture(t);
  const last = 'article/目录冲突.typ';
  await mkdir(join(root, last));
  await writeFile(join(root, 'article', '课外笔记.txt'), '不在论文里');
  const before = await scan(root);
  const after = new Map(before);
  after.set(chapter, Buffer.from('修改正文'));
  after.delete('references.bib');
  after.set('article/new.typ', Buffer.from('新增章节'));
  after.set(last, Buffer.from('会与目录冲突'));
  await assert.rejects(publish(root, before, after), /其他地方修改/);
  assert.deepEqual(await scan(root), before);
  assert.equal(await readFile(join(root, 'article', '课外笔记.txt'), 'utf8'), '不在论文里');
  assert.deepEqual(await readdir(join(root, last)), []);
  assert.ok(!(await readdir(root)).some((file) => file.startsWith('.zufe-save-')));
  await rm(join(root, last), { recursive: true });
  await publish(root, before, after);
  assert.deepEqual(await scan(root), after);
});

test('interrupted recovery data is isolated byte for byte; the saved paper can still be opened', async (t) => {
  const { root, options, initial, service, dir, draft } = await fixture(t);
  const good = Buffer.from(JSON.stringify(draft));
  const table = {
    key: 'tbl-1',
    name: '示例',
    rows: [
      ['日期', '人数'],
      ['周一', '120'],
    ],
  };
  const bad = [
    Buffer.concat([
      good.subarray(0, good.indexOf('尚未')),
      Buffer.from([0xff]),
      good.subarray(good.indexOf('尚未')),
    ]),
    ...Array.from({ length: 16 }, (_, i) => good.subarray(0, Math.floor((i * (good.length - 1)) / 15))),
    ...[
      { chapters: draft.paper.chapters.map((c, i) => (i === 1 ? draft.paper.chapters[0] : c)) },
      { chapters: draft.paper.chapters.map((c, i) => (i ? c : { ...c, kind: 'lost' })) },
      { tables: [{ ...table, rows: [['日期', '人数'], ['周一']] }] },
      { tables: [{ ...table, alignment: [['left']] }] },
      {
        tables: [
          {
            ...table,
            alignment: [
              ['left', 'invalid'],
              ['left', 'left'],
            ],
          },
        ],
      },
      { tables: [{ ...table, cells: [{ row: 1, column: 1, rowSpan: 2, colSpan: 1 }] }] },
      { tables: [table, table] },
      {
        blocks: [
          { key: 'eq-1', name: '合计', kind: 'equation', source: 'a' },
          { key: 'eq-1', name: '重复', kind: 'equation', source: 'b' },
        ],
      },
      { blocks: [{ key: 'eq-1', name: null, kind: 'equation', source: 'a' }] },
    ].map((part) => Buffer.from(JSON.stringify({ ...draft, paper: { ...draft.paper, ...part } }))),
  ];
  const preserved = new Map<string, Buffer>();
  for (const [i, bytes] of bad.entries()) {
    await service.draft(root, initial.revision, draft);
    const name = (await readdir(dir)).find((file) => file.endsWith('.json'))!;
    await writeFile(join(dir, name), bytes);
    const next = await new Service(options).open(root);
    assert.equal(next.draft, undefined, 'damaged sample ' + i);
    assert.match(next.recoveryWarning!, /已保留副本/);
    assert.deepEqual(next.files, initial.files);
    const backup = (await readdir(dir)).find((file) => file.endsWith('.bak') && !preserved.has(file))!;
    assert.ok(backup);
    preserved.set(backup, bytes);
  }
  await service.draft(root, initial.revision, draft);
  assert.deepEqual((await new Service(options).open(root)).draft, draft);
  for (const [file, bytes] of preserved) assert.deepEqual(await readFile(join(dir, file)), bytes);
});

test('a missing draft folder is normal but a file in its place must not silently disable recovery', async (t) => {
  const { root, options, initial, service, dir } = await fixture(t);
  assert.equal(initial.recoveryWarning, undefined);
  await mkdir(options.dataDir, { recursive: true });
  await service.draft(root, initial.revision, null);
  assert.equal((await service.save(initial)).recoveryWarning, undefined);
  await assert.rejects(readdir(dir), { code: 'ENOENT' });

  await writeFile(dir, '请勿覆盖');
  await assert.rejects(service.draft(root, initial.revision, null), { code: 'ENOTDIR' });
  const saved = await service.save(initial);
  assert.equal(saved.revision, initial.revision);
  assert.match(saved.recoveryWarning!, /草稿/);
  assert.match((await service.open(root)).recoveryWarning!, /草稿/);
  assert.equal(await readFile(dir, 'utf8'), '请勿覆盖');
  await rm(dir);
  assert.equal((await service.open(root)).recoveryWarning, undefined);
});

test('a broken private draft directory cannot turn a completed save into a stale-session failure', async (t) => {
  const { root, options, initial, service, dir, draft } = await fixture(t);
  await service.draft(root, initial.revision, draft);
  await rename(dir, dir + '.old');
  await writeFile(dir, '请勿覆盖');
  const files = { ...initial.files, [chapter]: initial.files[chapter] + '\n新增文字。\n' };
  const request = { ...initial, files };
  const saved = await service.save(request, 'manual-save-1');
  assert.equal(saved.files[chapter], files[chapter]);
  assert.match(saved.recoveryWarning!, /草稿/);
  assert.equal((await service.save(request, 'manual-save-1')).revision, saved.revision);
  const reopened = await new Service(options).open(root);
  assert.equal(reopened.revision, saved.revision);
  assert.match(reopened.recoveryWarning!, /草稿/);
  assert.equal(await readFile(dir, 'utf8'), '请勿覆盖');
  await rm(dir);
  await rename(dir + '.old', dir);
  await service.draft(root, saved.revision, draft);
  assert.deepEqual((await service.open(root)).draft, draft);
});

test('saving the original bytes retires the current draft without archiving it as damaged', async (t) => {
  const { root, initial, service, dir, draft } = await fixture(t);
  await service.draft(root, initial.revision, draft);
  const saved = await service.save(initial, 'undo-and-save');
  assert.equal(saved.revision, initial.revision);
  assert.equal(saved.draft, undefined);
  assert.equal((await service.open(root)).draft, undefined);
  assert.deepEqual(await readdir(dir), []);
});

test('metadata staging failures do not publish half of a save or discard the last recovery file', async (t) => {
  const { root, initial, service, dir, draft } = await fixture(t);
  await service.draft(root, initial.revision, draft);
  const info = { ...draft.paper.info, title: '新的题目' };
  const updated = { ...draft, paper: { ...draft.paper, info } };
  await rename(dir, dir + '.old');
  await writeFile(dir, '原有文件');
  await assert.rejects(service.saveInfo(root, initial.revision, info, updated, 'edit-info'));
  assert.equal(await readFile(join(root, 'index.typ'), 'utf8'), initial.files['index.typ']);
  assert.equal(await readFile(dir, 'utf8'), '原有文件');
  await rm(dir);
  await rename(dir + '.old', dir);
  assert.deepEqual((await service.open(root)).draft, draft);
  const saved = await service.saveInfo(root, initial.revision, info, updated, 'edit-info');
  assert.deepEqual((await service.open(root)).draft, updated);
  assert.equal(readPaper(saved.files).info.title, info.title);
  assert.equal(saved.files[chapter], initial.files[chapter]);
  assert.equal((await readdir(dir)).length, 1);
});

test('queued drafts and contending saves acknowledge exactly one disk revision', async (t) => {
  const { root, initial, service, options, draft } = await fixture(t);
  const clients = Array.from({ length: 6 }, () => new Service(options));
  let current = initial;
  for (let i = 0; i < 8; i++) {
    await Promise.all(clients.map((c) => c.open(root)));
    const promises = Array.from({ length: 12 }, (_, j) =>
      service.draft(root, current.revision, { ...draft, paper: { ...draft.paper, bib: 'draft ' + j } }),
    );
    const files = { ...current.files, [chapter]: current.files[chapter] + '第' + i + '次提交。\n' };
    const id = 'save-' + i;
    const first = service.save({ ...current, files }, id);
    const contenders = Promise.allSettled(
      clients.map((c, k) => c.save({ ...current, files: { ...files, [chapter]: '旧改动' + k } }, 'client-' + k)),
    );
    await Promise.all(promises);
    const latest = await first;
    for (const status of await contenders) {
      assert.equal(status.status, 'rejected');
      assert.match(status.reason.message, /其他地方修改/);
    }
    // The new channel must reacquire the project before retrying a
    // dispatched receipt. A stale session is intentionally rejected.
    await assert.rejects(clients[0].save({ ...current, files }, id), /其他地方修改/);
    await clients[0].open(root);
    const replay = await clients[0].save({ ...current, files }, id);
    assert.equal(latest.revision, replay.revision);
    assert.equal((await service.open(root)).draft, undefined);
    assert.equal(await readFile(join(root, chapter), 'utf8'), files[chapter]);
    current = latest;
  }
});
