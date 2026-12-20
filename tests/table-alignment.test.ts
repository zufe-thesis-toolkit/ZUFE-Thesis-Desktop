import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import type { Paper, ThesisTable } from '../studio/src/common/protocol';
import { blank, readPaper, targets, upsertTable, writePaper } from '../studio/src/common/document';
import { checkedTable, markdownTable, tableCatalogPath, typstAlignment } from '../studio/src/common/tables';
import {
  alignCells,
  area,
  resizeSheet,
  selectedAlignment,
  sheetFor,
  writeCells,
} from '../studio/src/browser/table-grid';

const path = 'article/introduction.typ';
const table: ThesisTable = {
  key: 'tbl-result',
  name: '实验 结果',
  rows: [
    ['年份', '数量'],
    ['2026', '1'],
    ['2027', '2'],
  ],
  alignment: [
    ['center', 'left'],
    ['right', 'right'],
    ['left', 'right'],
  ],
};
function save(paper: Paper) {
  const { files, issues } = writePaper(paper);
  assert.deepEqual(issues, []);
  return files;
}
const body = (p: Paper) => p.chapters.find((c) => c.path === path)!;

test('reversed rectangular selection, single-cell alignment and immutable resize/paste snapshots', () => {
  const sheet = sheetFor(table.rows);
  const from = { row: 2, column: 1 },
    to = { row: 1, column: 0 };
  const both = area(from, to);
  const selected = alignCells(sheet, both, 'right');
  assert.equal(selectedAlignment(sheet, both), 'left');
  assert.equal(selectedAlignment(selected, both), 'right');
  const updated = alignCells(selected, area(to, to), 'center');
  assert.equal(selectedAlignment(updated, both), undefined);
  assert.deepEqual(updated.alignment, [
    ['left', 'left'],
    ['center', 'right'],
    ['right', 'right'],
  ]);
  const taller = resizeSheet(updated, to, 'row', true);
  const wider = resizeSheet(taller, to, 'column', true);
  assert.deepEqual(wider.alignment, [
    ['left', 'left', 'left'],
    ['center', 'left', 'right'],
    ['left', 'left', 'left'],
    ['right', 'left', 'right'],
  ]);
  const removed = resizeSheet(
    resizeSheet(wider, { row: 2, column: 1 }, 'column', false),
    { row: 2, column: 0 },
    'row',
    false,
  );
  assert.deepEqual(removed, updated);
  const filled = sheetFor(
    writeCells(updated.rows, from, [
      ['A', 'B'],
      ['C', 'D'],
    ]),
    updated.alignment,
  );
  assert.deepEqual(filled.alignment[2], ['right', 'right', 'left']);
  assert.deepEqual(filled.alignment[3], ['left', 'left', 'left']);
  assert.deepEqual(sheet.rows, table.rows);
});

test('single-cell alignment persists through the library, actual Typst and a catalog-free reopen', () => {
  const paper = upsertTable(readPaper(blank({})), table);
  body(paper).text = '{@tbl-result}\n\n@tbl-result';
  const files = save(paper);
  assert.match(files[path], /align: \(x, y\) =>/);
  assert.doesNotMatch(files[path], /zufe-align/);
  assert.equal(files[path].split('thesis-table(').length, 2);
  assert.equal(files[path].split('@tbl-result').length, 2);
  const p = readPaper(files);
  assert.deepEqual(p.tables, [table]);
  assert.equal(body(p).text, body(paper).text);
  assert.deepEqual(targets(p).find((t) => t.key === table.key)?.table, table);
  assert.deepEqual(save(p), files);
  delete files[tableCatalogPath];
  const native = readPaper(files);
  assert.deepEqual(native.tables, [table]);
  assert.deepEqual(save(native), files);
  const left = upsertTable(
    native,
    { ...table, alignment: table.rows.map((row) => row.map(() => 'left')) },
    table.key,
  );
  const edited = save(left);
  assert.doesNotMatch(edited[path], /align:/);
  assert.equal(readPaper(edited).tables?.[0].alignment, undefined);
});

test('native column defaults, Markdown rules and unsupported callbacks are preserved', () => {
  const parsed = markdownTable(['| A | B |', '| :---: | ---: |', '| 1 | 2 |'], 0);
  assert.deepEqual(parsed?.alignment, [
    ['center', 'right'],
    ['center', 'right'],
  ]);
  const p = upsertTable(readPaper(blank({})), { ...table, alignment: table.rows.map(() => ['center', 'right']) });
  body(p).text = '{@tbl-result}';
  const files = save(p);
  assert.match(files[path], /align: \(center, right,\)/);
  delete files[tableCatalogPath];
  assert.deepEqual(readPaper(files).tables, p.tables);
  files[path] = files[path].replace(
    'align: (center, right,)',
    'align: (x,y) => if x == y { center } else { right }',
  );
  const custom = readPaper(files);
  assert.match(body(custom).text, /\{=typst\}/);
  assert.deepEqual(save(custom), files);
  assert.throws(() => checkedTable({ ...table, alignment: [['center']] }), /对齐/);
  assert.throws(
    () => checkedTable({ ...table, alignment: table.rows.map(() => ['unknown' as 'left', 'left']) }),
    /对齐/,
  );
});

const typst = resolve('runtime/typst', process.platform === 'win32' ? 'typst.exe' : 'typst');
test(
  'real native template places left, middle and right cells at the expected PDF coordinates',
  { skip: !existsSync(typst) && 'requires bundled Typst' },
  async () => {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const align = typstAlignment([['center'], ['left'], ['center'], ['right']]);
    const input =
      '#import "resources/template/.zufe/lib.typ": thesis-table\n#thesis-table(columns: 1' +
      align +
      ', [A very wide header], [1], [2], [3])';
    const data = execFileSync(typst, ['compile', '--root', process.cwd(), '--format', 'pdf', '-', '-'], {
      input,
      stdio: 'pipe',
    });
    const task = getDocument({ data: new Uint8Array(data), useSystemFonts: false });
    try {
      const page = await (await task.promise).getPage(1);
      const content = await page.getTextContent();
      const [left, center, right] = content.items.flatMap((item) =>
        'str' in item && /^[123]$/.test(item.str) ? [item.transform[4]] : [],
      );
      assert.ok(center - left > 15 && right - center > 15);
      assert.ok(Math.abs((left + right) / 2 - center) < 1);
    } finally {
      await task.destroy();
    }
  },
);
