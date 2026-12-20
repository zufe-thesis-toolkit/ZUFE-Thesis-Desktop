import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { compare } from '../studio/src/common/changes';
import { blank, newChapter, readPaper, renameImage, upsertTable, writePaper } from '../studio/src/common/document';
import type { Snapshot } from '../studio/src/common/protocol';
import { Service } from '../studio/src/node/service';

const git = resolve('runtime/git', process.platform === 'win32' ? 'cmd/git.exe' : 'bin/git');
const needGit = { skip: !existsSync(git) && 'requires the local Git runtime' };
const first = 'article/introduction.typ';
const other = 'article/conclusion.typ';
const start = 'index.typ';

async function setup(t: TestContext, enabled: boolean) {
  const work = await mkdtemp(join(tmpdir(), 'zufe-undo-'));
  t.after(() => rm(work, { force: true, recursive: true }));
  const root = join(work, '论文');
  const dataDir = join(work, 'data');
  const options = { template: resolve('resources/template'), dataDir, git, typst: 'unused' };
  const service = new Service(options);
  const paper = readPaper(blank({ title: '我的论文' }));
  const intro = paper.chapters.find((c) => c.path === first)!;
  intro.text = '第一段。\n\n第二段。\n\n第三段。';
  const files = writePaper(paper).files;
  const project = await service.create(root, files, enabled);
  const run = (...args: string[]) => execFileSync(git, args, { cwd: root, encoding: 'utf8' });
  return { options, root, dataDir, service, project, run };
}

function remove(snapshot: Snapshot, path: string) {
  const paper = readPaper(snapshot.files);
  paper.chapters = paper.chapters.filter((c) => c.path !== path);
  const { files } = writePaper(paper);
  assert.ok(!(path in files));
  return { ...snapshot, files };
}

test('deleting one saved chapter can be undone after restarting even without Git', async (t) => {
  const { options, root, service, project, dataDir } = await setup(t, false);
  const deleted = await service.save(remove(project, first));
  assert.equal(existsSync(join(root, first)), false);
  const again = new Service(options);
  const opened = await again.open(root);
  const current = await again.reviewChanges(opened);
  assert.equal(current.canCommit, false);
  assert.equal(current.head, '');
  assert.equal(compare(current.diff).find((file) => file.path === first)?.kind, 'deleted');
  const restored = await again.undoChange(opened, current.token, first);
  assert.equal(restored.files[first], project.files[first]);
  assert.equal(restored.files[start], project.files[start]);
  assert.equal(existsSync(join(root, first)), false);
  assert.equal(restored.revision, deleted.revision);
  assert.equal((await again.save(restored)).revision, project.revision);
  assert.ok((await readdir(join(dataDir, 'undo'))).length <= 2);
});

test('undoing a deletion recovers the last saved text before offering an undo to HEAD', needGit, async (t) => {
  const { root, service, project } = await setup(t, true);
  await service.commit(root, '初稿');
  const edited = await service.save({
    ...project,
    files: { ...project.files, [first]: project.files[first].replace('第一段', '删除前最新正文') },
  });
  const deleted = remove(edited, first);
  const draft = await service.reviewChanges(deleted);
  assert.equal((await service.undoChange(deleted, draft.token, first)).files[first], edited.files[first]);
  const saved = await service.save(deleted);
  const review = await service.reviewChanges(saved);
  const restored = await service.undoChange(saved, review.token, first);
  assert.equal(restored.files[first], edited.files[first]);
  const next = await service.reviewChanges(restored);
  assert.equal(compare(next.diff).find((file) => file.path === first)?.kind, 'modified');
  assert.equal((await service.undoChange(restored, next.token, first)).files[first], project.files[first]);
});

test('a just-deleted unsaved draft and a brand-new chapter can be recovered from history', async (t) => {
  const { service, project } = await setup(t, false);
  const paper = readPaper(project.files);
  const index = paper.chapters.findIndex((c) => c.path === first);
  const edited = paper.chapters[index];
  edited.text = '尚未保存的修改';
  edited.title = '更新过的标题';
  const expected = writePaper(paper).files;
  const draft = { ...remove(project, first), deleted: { chapter: edited, index } };
  const review = await service.reviewChanges(draft);
  assert.match(review.diff, /尚未保存的修改/);
  const restored = await service.undoChange(draft, review.token, first);
  assert.deepEqual(restored.files, expected);
  const chapter = newChapter('尚未保存的新章节');
  chapter.text = '新章节的初稿';
  const unsaved = { ...project, deleted: { chapter, index } };
  const second = await service.reviewChanges(unsaved);
  assert.ok(second.undoable.includes(chapter.path));
  const next = await service.undoChange(unsaved, second.token, chapter.path);
  const recovered = readPaper(next.files);
  assert.equal(recovered.chapters[index].path, chapter.path);
  assert.equal(recovered.chapters[index].text, chapter.text);
  assert.equal(next.files[first], project.files[first]);
});

test('undo at both edges of CRLF text retains newlines and unrelated edits', async (t) => {
  const { service, project } = await setup(t, false);
  const old = project.files[first];
  const updated = '新增首行\r\n' + old + '新增末行\r\n';
  const edited = { ...project, files: { ...project.files, [first]: updated } };
  const review = await service.reviewChanges(edited);
  assert.equal((await service.undoChange(edited, review.token, first, 0)).files[first], old + '新增末行\r\n');
  assert.equal((await service.undoChange(edited, review.token, first, 1)).files[first], '新增首行\r\n' + old);
  const removed = { ...project, files: { ...project.files, [first]: old.slice(old.indexOf('\n') + 1) } };
  const deleted = await service.reviewChanges(removed);
  assert.equal((await service.undoChange(removed, deleted.token, first, 0)).files[first], old);
});

test('undoing a pending image rename updates only actual references', async (t) => {
  const { service, project } = await setup(t, false);
  const path = 'assets/原图.png';
  const name = 'assets/新图.png';
  const assets = [...project.assets, { path, name: '原图', data: Buffer.from('sample').toString('base64') }];
  const paper = readPaper(project.files, assets);
  paper.chapters.find((c) => c.path === first)!.text =
    '![图注](assets/原图.png){#fig-example}\n\n' + ' \x60assets/新图.png"\x60';
  const saved = await service.save({ ...project, assets, files: writePaper(paper).files });
  const renamed = renameImage(readPaper(saved.files, saved.assets), path, name);
  const draft = {
    ...saved,
    files: writePaper(renamed).files,
    assets: saved.assets.map((item) =>
      item.path === path ? { name: '新图', path: name, originalPath: path } : item,
    ),
  };
  const view = await service.reviewChanges(draft);
  assert.ok(view.undoable.includes(name));
  const restored = await service.undoChange(draft, view.token, name);
  assert.deepEqual(restored.assets, saved.assets);
  assert.deepEqual(restored.files, saved.files);
});

test('file undo preserves unrelated unsaved text, a new title and another new chapter', needGit, async (t) => {
  const { root, service, project, run } = await setup(t, true);
  await service.commit(root, '基准');
  const draft = readPaper(project.files);
  draft.chapters = draft.chapters.filter((c) => c.path !== first);
  draft.chapters.find((c) => c.path === other)!.text = '保留这里未保存的修改。';
  const another = newChapter('别的章节');
  draft.chapters.splice(2, 0, another);
  draft.info.title = '保留未保存题目';
  const snapshot = { ...project, files: writePaper(draft).files };
  const review = await service.reviewChanges(snapshot);
  assert.equal(review.canCommit, false);
  assert.ok(review.undoable.includes(first));
  assert.ok(review.undoable.includes(another.path));
  const next = await service.undoChange(snapshot, review.token, first);
  assert.equal(next.files[first], project.files[first]);
  assert.equal(next.files[other], snapshot.files[other]);
  assert.equal(next.files[another.path], snapshot.files[another.path]);
  assert.ok(next.files[start].includes('保留未保存题目'));
  assert.equal(next.files[start].split(first).length, 2);
  assert.ok(next.files[start].includes(another.path));
  const second = await service.reviewChanges(next);
  const without = await service.undoChange(next, second.token, another.path);
  assert.ok(!without.files[start].includes(another.path));
  assert.ok(!without.files[another.path]);
  assert.equal(run('status', '--porcelain'), '');
  await assert.rejects(service.undoChange(next, review.token, first), /已变化/);
  await assert.rejects(service.undoChange(next, second.token, '../outside'), /不能撤销/);
});

test('a chapter saved and then removed before the first commit is recoverable', needGit, async (t) => {
  const { root, service, project } = await setup(t, true);
  const chapter = newChapter('待审核');
  chapter.text = '应当保留的段落。';
  const paper = readPaper(project.files);
  paper.chapters.splice(3, 0, chapter);
  const extra = await service.save({ ...project, files: writePaper(paper).files });
  const removed = await service.save(remove(extra, chapter.path));
  const current = await service.reviewChanges(removed);
  assert.deepEqual(await service.history(root), []);
  assert.equal(current.canCommit, true);
  assert.ok(current.undoable.includes(chapter.path));
  const recovered = await service.undoChange(removed, current.token, chapter.path);
  assert.equal(recovered.files[chapter.path], extra.files[chapter.path]);
  assert.equal(recovered.files[start], extra.files[start]);
  await service.save(recovered);
  await service.commit(root, '首次记录');
  assert.equal((await service.history(root)).length, 1);
  assert.equal((await service.reviewChanges(await service.open(root))).diff, '');
});

test('single block undo preserves line endings, neighbouring edits and other files', needGit, async (t) => {
  const { root, service, project } = await setup(t, true);
  await service.commit(root, '初稿');
  const files = {
    ...project.files,
    [first]: project.files[first].replace('第一段', '改动甲').replace('第三段', '改动乙'),
  };
  const snapshot = { ...project, files };
  const view = await service.reviewChanges(snapshot);
  const item = compare(view.diff).find((f) => f.path === first)!;
  assert.equal(item.added, 2);
  const next = await service.undoChange(snapshot, view.token, first, 0);
  assert.equal(next.files[first], files[first].replace('改动甲', '第一段'));
  const previous = await service.undoChange(snapshot, view.token, first, 1);
  assert.equal(previous.files[first], files[first].replace('改动乙', '第三段'));
  await assert.rejects(service.undoChange(snapshot, view.token, first, 99), /修改已变化/);
  const saved = await service.save(next);
  const latest = await service.reviewChanges(saved);
  const restored = await service.undoChange(saved, latest.token, first, 0);
  assert.deepEqual(restored.files, project.files);
  assert.equal(await readFile(join(root, first), 'utf8'), saved.files[first]);
});

test('partial staging, changes to HEAD and external writes cannot be discarded', needGit, async (t) => {
  const { root, service, project, run } = await setup(t, true);
  await service.commit(root, '初稿');
  const snapshot = { ...project, files: { ...project.files, [first]: project.files[first] + '\n改动' } };
  const review = await service.reviewChanges(snapshot);
  await appendFile(join(root, first), '\n已暂存');
  run('add', first);
  await writeFile(join(root, first), project.files[first]);
  await assert.rejects(service.undoChange(snapshot, review.token, first), /已变化/);
  const second = await service.reviewChanges(snapshot);
  assert.ok(second.staged.includes(first));
  assert.ok(!second.undoable.includes(first));
  await assert.rejects(service.undoChange(snapshot, second.token, first), /已暂存/);
  assert.match(run('show', ':' + first), /已暂存/);
  run('reset', '--quiet', 'HEAD', '--', first);
  const last = await service.reviewChanges(snapshot);
  run(
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@localhost',
    'commit',
    '--quiet',
    '--allow-empty',
    '-m',
    'different HEAD',
  );
  await assert.rejects(service.undoChange(snapshot, last.token, first), /已变化/);
  const changed = await service.reviewChanges(snapshot);
  await appendFile(join(root, first), '\n外部编辑');
  await assert.rejects(service.undoChange(snapshot, changed.token, first));
  assert.match(await readFile(join(root, first), 'utf8'), /外部编辑/);
});

test(
  'a table outside the manuscript survives a save, restart and Git review, and can be undone',
  needGit,
  async (t) => {
    const { service, project, root, options } = await setup(t, true);
    await service.commit(root, '创建论文');
    const item = { name: '试验数据', key: 'tbl-data', rows: [['人数'], ['57']] };
    const paper = upsertTable(readPaper(project.files), item);
    const { files } = writePaper(paper);
    const path = 'assets/zufe-tables.json';
    assert.equal(files[first], project.files[first]);
    await service.save({ ...project, files });
    const again = new Service(options);
    const reopened = await again.open(root);
    assert.deepEqual(readPaper(reopened.files).tables, [item]);
    const review = await again.reviewChanges(reopened);
    assert.ok(review.undoable.includes(path));
    const undone = await again.undoChange(reopened, review.token, path);
    assert.equal(undone.files[path], undefined);
    assert.equal(undone.files[first], project.files[first]);
    assert.ok((await again.open(root)).files[path]);
  },
);
