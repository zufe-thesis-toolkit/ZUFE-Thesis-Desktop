import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { opened, reconcile } from '../studio/src/browser/project-session';
import {
  blank,
  draftPaper,
  newChapter,
  upsertBlock,
  upsertTable,
  writePaper,
} from '../studio/src/common/document';
import type { Draft, Project } from '../studio/src/common/protocol';

function fixture(): Project {
  return { root: '/unused', files: blank({ title: '编辑测试' }), revision: 'disk', assets: [] };
}

test('the save badge tracks the whole project and disappears only after the last change is undone', () => {
  const start = opened(fixture());
  const { paper } = start.draft;
  const info = { ...paper.info, author: '作者' };
  const metadata = reconcile(start, { ...start.draft, paper: { ...paper, info } });
  assert.ok(metadata.dirty && !metadata.bodyDirty && metadata.infoDirty);
  const body = paper.chapters.find((c) => c.kind === 'body')!;
  const edits = [
    { ...paper, bib: '@book{demo}' },
    { ...paper, chapters: paper.chapters.map((c) => (c === body ? { ...c, text: '一段文字。' } : c)) },
    { ...paper, chapters: paper.chapters.filter((c) => c !== body) },
    { ...paper, chapters: [...paper.chapters, newChapter('新章')] },
    { ...paper, chapters: [...paper.chapters].reverse() },
    { ...paper, chapters: paper.chapters.map((c) => (c === body ? { ...c, detached: true } : c)) },
    upsertTable(paper, { key: 'tbl-data', name: '新表', rows: [['年份'], ['2026']] }),
    upsertBlock(paper, { kind: 'equation', key: 'eq-total', name: '总计', source: 'x^2' }),
  ];
  for (const edited of edits) {
    const both = reconcile(metadata, { ...metadata.draft, paper: { ...edited, info } });
    assert.ok(both.bodyDirty && both.infoDirty);
    const afterAutoSave = reconcile({ ...both, baseline: metadata.draft }, both.draft);
    assert.ok(afterAutoSave.dirty && afterAutoSave.bodyDirty && !afterAutoSave.infoDirty);
    const clean = reconcile(afterAutoSave, structuredClone(metadata.draft));
    assert.ok(!clean.dirty && !clean.bodyDirty && !clean.infoDirty);
  }
  const picture = { path: 'assets/picture.png', name: '样本', data: 'YQ==' };
  const imported = reconcile(start, { paper, assets: [picture] });
  assert.ok(imported.bodyDirty && imported.dirty);
  assert.equal(reconcile(imported, start.draft).dirty, false);
});

test('recovered edits are compared against the disk copy, including edits to metadata only', () => {
  const project = fixture();
  const session = opened(project);
  const copy = (): Draft => JSON.parse(JSON.stringify(session.draft));
  assert.equal(opened({ ...project, draft: copy() }).dirty, false);
  const draft = copy();
  draft.paper.info.author = '作者';
  const info = opened({ ...project, draft });
  assert.ok(!info.bodyDirty && info.infoDirty && info.dirty);
  draft.paper.chapters.find((c) => c.kind === 'body')!.text = '还没有保存。';
  const both = opened({ ...project, draft });
  assert.ok(both.dirty && both.bodyDirty && both.infoDirty);
  assert.deepEqual(both.baseline, session.baseline);
  assert.equal(reconcile(both, copy()).dirty, false);
});

test('recovery stores only edits and never trusts offsets or original blocks from an old draft', () => {
  const project = fixture();
  const { draft } = opened(project);
  draft.paper.chapters.find((c) => c.kind === 'body')!.text = '正在编辑新的研究。';
  const editable = draftPaper(draft.paper);
  assert.ok(!Object.hasOwn(editable, 'source'));
  for (const candidate of [editable, { ...editable, source: { files: { 'index.typ': 'bad stale file' } } }]) {
    const restored = opened({ ...project, draft: { paper: candidate, assets: [] } });
    assert.ok(restored.bodyDirty);
    const { files, issues } = writePaper(restored.draft.paper, true);
    assert.deepEqual(issues, []);
    assert.equal(files['index.typ'], project.files['index.typ']);
    assert.match(files['article/introduction.typ'], /正在编辑新的研究/);
  }
});
