import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readFile, readdir, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { projectClient } from '../studio/src/browser/project-client';
import { readPaper } from '../studio/src/common/document';
import { PROJECT_NOT_OPEN, type Project, type ThesisService } from '../studio/src/common/protocol';
import { Service } from '../studio/src/node/service';

const opened: Project = { root: '/paper', revision: 'initial', assets: [], files: {} };
const draft = { paper: { info: { title: '草稿' }, chapters: [], bib: '' }, assets: [] };

test('one reconnect restores only the active window and coalesces concurrent requests', async () => {
  let connect!: () => void;
  const openedPaths: string[] = [];
  const revisions: string[] = [];
  let ready = false;
  const client = projectClient(
    {
      create: async () => opened,
      open: async (path) => {
        openedPaths.push(path);
        await Promise.resolve();
        ready = true;
        return { ...opened, revision: 'different', draft };
      },
      async draft(_root, rev) {
        assert.ok(ready);
        revisions.push(rev);
      },
      async saveInfo(_root, rev) {
        assert.ok(ready);
        revisions.push(rev);
        return opened;
      },
      async render(snapshot) {
        assert.ok(ready);
        revisions.push(snapshot.revision);
        return { issues: [] };
      },
      async exportPdf(snapshot) {
        assert.ok(ready);
        revisions.push(snapshot.revision);
        return { issues: [] };
      },
      async fonts(sandbox) {
        if (!sandbox) assert.ok(ready);
        return [];
      },
      async asset() {
        assert.ok(ready);
        return '';
      },
      async save(snapshot) {
        assert.ok(ready);
        revisions.push(snapshot.revision);
        return opened;
      },
    } as ThesisService,
    (handler) => {
      connect = handler;
    },
  );
  connect();
  await client.create(opened.root, {});
  connect();
  await client.fonts(true);
  assert.deepEqual(openedPaths, []);
  await Promise.all([
    client.render(opened),
    client.draft(opened.root, opened.revision, draft),
    client.asset(opened.root, 'assets/图.png'),
    client.fonts(),
  ]);
  await client.saveInfo(opened.root, opened.revision, {}, draft);
  await client.exportPdf(opened, 'out.pdf');
  await client.save(opened);
  assert.deepEqual(openedPaths, [opened.root]);
  assert.deepEqual(revisions, Array(5).fill('initial'));
});

test('only retry the missing-session precondition, never a failed write or an unknown root', async () => {
  let restores = 0,
    writes = 0;
  let message = PROJECT_NOT_OPEN;
  const client = projectClient(
    {
      open: async () => {
        restores++;
        return opened;
      },
      save: async () => {
        writes++;
        if (message) throw new Error(message);
        return opened;
      },
    } as unknown as ThesisService,
    () => {},
  );
  await assert.rejects(client.save(opened), /请先打开/);
  assert.equal(restores, 0);
  await client.open(opened.root);
  await assert.rejects(client.save({ ...opened, root: '/unknown' }), /请先打开/);
  assert.equal(restores, 1);
  await assert.rejects(client.save(opened), /请保留当前窗口/);
  assert.equal(restores, 2);
  assert.equal(writes, 4);
  for (message of ['文件已在其他地方修改', '写入磁盘失败', '写入结果不确定，请先打开论文。']) {
    await assert.rejects(client.save(opened), { message });
  }
  // The failed reconnect is retried on the next explicit user action only.
  assert.equal(restores, 3);
  assert.equal(writes, 7);
});

test('a transport error can retry a reconnect, but never repeat an uncertain PDF export', async () => {
  let opens = 0;
  let exports = 0;
  let connect!: () => void;
  const client = projectClient(
    {
      open: async () => {
        if (++opens === 2) throw new Error('Error: reconnecting channel');
        return opened;
      },
      exportPdf: async () => {
        exports++;
        throw new Error('reconnecting channel');
      },
    } as unknown as ThesisService,
    (listener) => {
      connect = listener;
    },
  );
  await client.open(opened.root);
  connect();
  await assert.rejects(client.exportPdf(opened, 'result.pdf'), /检查操作结果/);
  assert.equal(opens, 3);
  assert.equal(exports, 1);
});

test('a window can resume after a backend restart without losing edits or replacing an external revision', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'zufe-connect-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const root = join(work, '新论文.zufe');
  const options = { template: resolve('resources/template'), dataDir: join(work, 'profile'), typst: 'unused' };
  let remote = new Service(options);
  let reconnect!: () => void;
  const client = projectClient(
    new Proxy({} as ThesisService, {
      get(_target, key) {
        const current = remote[key as keyof ThesisService];
        return current.bind(remote);
      },
    }),
    (handler) => {
      reconnect = handler;
    },
  );
  const first = await client.create(root, { title: '测试论文' });
  assert.ok(!(await readdir(root)).includes('.git'));
  await mkdir(join(root, '.git'));
  const head = join(root, '.git', 'HEAD');
  await writeFile(head, 'untouched\n');
  const chapter = 'article/introduction.typ';
  const edited = { ...first, files: { ...first.files, [chapter]: first.files[chapter] + '\n输入后断线。\n' } };
  // Emulate a new service even if Theia hasn't delivered the open event yet.
  remote = new Service(options);
  await client.draft(root, first.revision, { paper: readPaper(edited.files), assets: [] });
  const saved = await client.save(edited);
  assert.equal(await readFile(join(root, chapter), 'utf8'), edited.files[chapter]);
  assert.equal(saved.draft, undefined);
  remote = new Service(options);
  reconnect();
  const updated = await client.saveInfo(
    root,
    saved.revision,
    { ...readPaper(saved.files).info, title: '新标题' },
    null,
  );
  assert.match(updated.files['index.typ'], /新标题/);
  await writeFile(join(root, chapter), '外部输入');
  remote = new Service(options);
  reconnect();
  await assert.rejects(client.save(updated), /其他地方修改/);
  assert.equal(await readFile(join(root, chapter), 'utf8'), '外部输入');
  assert.equal(await readFile(head, 'utf8'), 'untouched\n');
});

test('a lost save reply is acknowledged exactly once and cannot hide a newer external edit', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'zufe-reply-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const root = join(work, '论文.zufe');
  const options = { template: resolve('resources/template'), dataDir: join(work, 'data'), typst: 'unused' };
  const file = 'article/introduction.typ';
  let remote = new Service(options);
  let lose = false,
    external = false;
  const calls: string[] = [];
  const client = projectClient(
    new Proxy({} as ThesisService, {
      get(_, key) {
        const handler = remote[key as keyof ThesisService].bind(remote);
        if (key !== 'save' && key !== 'saveInfo') return handler;
        return async (...args: unknown[]) => {
          calls.push(args.at(-1) as string);
          const result = await Reflect.apply(handler, remote, args);
          if (lose) {
            lose = false;
            remote = new Service(options);
            if (external) await writeFile(join(root, file), '外部数据');
            throw new Error('reconnecting channel');
          }
          return result;
        };
      },
    }),
    () => {},
  );
  const first = await client.create(root, { title: '初稿' });
  const files = { ...first.files, [file]: first.files[file] + '\n第一次修改。\n' };
  lose = true;
  const saved = await client.save({ ...first, files });
  assert.equal(saved.files[file], files[file]);
  assert.notEqual(saved.revision, first.revision);
  lose = true;
  const updated = await client.saveInfo(
    root,
    saved.revision,
    { ...readPaper(saved.files).info, title: '第二稿' },
    draft,
  );
  assert.deepEqual(updated.draft, draft);
  assert.match(updated.files['index.typ'], /第二稿/);
  assert.ok(calls[0]);
  assert.equal(calls[0], calls[1]);
  assert.equal(calls[2], calls[3]);
  assert.notEqual(calls[0], calls[2]);
  lose = true;
  external = true;
  await assert.rejects(
    client.save({ ...updated, files: { ...updated.files, [file]: files[file] + '再次修改。' } }),
    /其他地方修改/,
  );
  assert.equal(await readFile(join(root, file), 'utf8'), '外部数据');
});

test('a delayed restoration cannot replay a save after switching projects', async () => {
  let connect!: () => void, restore!: (project: Project) => void;
  let saves = 0;
  let delayed = false;
  const client = projectClient(
    {
      open: async (root: string) =>
        delayed && root === opened.root
          ? new Promise<Project>((resolve) => {
              restore = resolve;
            })
          : { ...opened, root },
      save: async () => {
        saves++;
        return opened;
      },
    } as unknown as ThesisService,
    (handler) => {
      connect = handler;
    },
  );
  await client.open(opened.root);
  delayed = true;
  connect();
  const pending = client.save(opened);
  await client.open('/other');
  restore(opened);
  await assert.rejects(pending, /论文已切换/);
  assert.equal(saves, 0);
});
