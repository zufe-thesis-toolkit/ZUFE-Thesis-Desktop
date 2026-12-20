import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blank, newChapter, readPaper, targets } from '../studio/src/common/document';
import { chapterLabel, sections, referenceLabels } from '../studio/src/common/numbering';
import { writeCells, resizeGrid, columnName } from '../studio/src/browser/table-grid';
import { spreadsheetRows } from '../studio/src/browser/paste';

test('chapter numbers update throughout navigation and reference previews without editing the manuscript', () => {
  const paper = readPaper(blank({}));
  const intro = paper.chapters.find((c) => c.kind === 'body')!;
  const method = newChapter('方法与实现');
  const outside = newChapter('备选', 'body', true);
  const appendix = newChapter('问卷', 'appendix');
  method.text =
    '## 设计 {#sec-design}\n\n```txt\n## 不编号\n```\n\n### 参数 {#sec-parameters}\n\n$$x$$ {#eq-demo}';
  paper.chapters = [intro, outside, method, appendix];
  const base = targets(paper);
  const display = () => referenceLabels(paper, base).filter((t) => t.chapterId === method.id);
  assert.deepEqual(
    display().map((t) => t.title),
    ['2 方法与实现', '2.1 设计', '2.1.1 参数', 'x'],
  );
  assert.equal(chapterLabel(paper, outside), '备选');
  assert.equal(chapterLabel(paper, appendix), '附录 A 问卷');
  assert.ok(display().every((t) => t.chapterLabel === '2 方法与实现'));
  paper.chapters = [outside, method, intro, appendix];
  assert.deepEqual(
    sections(paper, method).map((h) => [h.label, h.line]),
    [
      ['1 方法与实现', 1],
      ['1.1 设计', 1],
      ['1.1.1 参数', 7],
    ],
  );
  assert.equal(display().find((t) => t.key === 'sec-parameters')?.title, '1.1.1 参数');
  assert.ok(display().every((t) => t.chapterLabel === '1 方法与实现'));
  assert.equal(method.title, '方法与实现');
  assert.equal(base.find((t) => t.key === 'sec-parameters')?.title, '参数');
});

test('the grid grows around pasted cells and never deletes the header or the last data row or column', () => {
  const rows = [
    ['一', '二'],
    ['甲', '乙'],
  ];
  const at = { row: 1, column: 1 };
  const sheet = writeCells(rows, at, [
    ['A', 'B'],
    ['C', 'D'],
  ]);
  assert.deepEqual(sheet, [
    ['一', '二', ''],
    ['甲', 'A', 'B'],
    ['', 'C', 'D'],
  ]);
  assert.deepEqual(rows, [
    ['一', '二'],
    ['甲', '乙'],
  ]);
  assert.deepEqual(resizeGrid(rows, at, 'row', false), rows);
  assert.deepEqual(resizeGrid(sheet, { row: 0, column: 0 }, 'row', false), sheet);
  assert.deepEqual(resizeGrid(sheet, at, 'column', true)[2], ['', 'C', '', 'D']);
  assert.deepEqual(resizeGrid([['a'], ['b']], { row: 1, column: 0 }, 'column', false), [['a'], ['b']]);
  assert.deepEqual([0, 25, 26, 27, 701, 702].map(columnName), ['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA']);
});
test('a spreadsheet paste opens the grid only for complete rectangular clipboard data', () => {
  assert.deepEqual(spreadsheetRows('甲\t乙\r\n1\t"二"\r\n'), [
    ['甲', '乙'],
    ['1', '二'],
  ]);
  for (const text of ['一段话', '不,是\n表,格', '\t缩进文字', '甲\t乙\n丙', '甲\t乙\n"含\n换行"\t1'])
    assert.equal(spreadsheetRows(text), undefined);
});
