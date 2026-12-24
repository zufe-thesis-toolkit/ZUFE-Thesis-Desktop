import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { blank, readPaper, upsertTable, writePaper, targets } from '../studio/src/common/document';
import { cellIndex, checkedCells, headerRows } from '../studio/src/common/table-layout';
import { checkedTable, readCatalog, tableCatalogPath, updateTableReferences } from '../studio/src/common/tables';
import type { Paper, ThesisTable } from '../studio/src/common/protocol';
import {
  adjacentInput,
  alignCells,
  area,
  mergeCells,
  pasteCells,
  resizeSheet,
  selectedAlignment,
  selectionArea,
  setDiagonal,
  sheetFor,
  sheetPages,
  splitCells,
} from '../studio/src/browser/table-grid';

const A1 = { row: 0, column: 0 };
const A2 = { row: 1, column: 0 };
const B1 = { row: 0, column: 1 };
const B2 = { row: 1, column: 1 };
const C1 = { row: 0, column: 2 };
const rows = [
  ['项目', '年度', '统计'],
  ['', '上半年', '下半年'],
  ['收入', '120', '150'],
  ['成本', '50', '60'],
];
const plain = sheetFor(rows);
const merged = mergeCells(mergeCells(plain, area(A1, A2)), area(B1, C1));
const rich = setDiagonal(alignCells(merged, area(B1, C1), 'center'), A1, 'down', '年份');
const table: ThesisTable = { key: 'tbl-result', name: '年度统计', ...rich };
const path = 'article/introduction.typ';
const chapter = (paper: Paper) => paper.chapters.find((c) => c.path === path)!;
function save(paper: Paper) {
  const result = writePaper(paper);
  assert.deepEqual(result.issues, []);
  return result.files;
}
function native(data = table) {
  const p = upsertTable(readPaper(blank({})), data);
  chapter(p).text = '{@tbl-result}\n\n见 @tbl-result。';
  return save(p);
}

test('merging, selecting intersecting spans and splitting retain labels and immutable undo snapshots', () => {
  assert.deepEqual(plain.rows[0], ['项目', '年度', '统计']);
  assert.deepEqual(rich.rows[0], ['项目', '年度 统计', '']);
  assert.equal(headerRows(rich.cells), 2);
  const lookup = cellIndex(rich.cells, 3);
  assert.equal(lookup(1, 0), lookup(0, 0));
  assert.equal(lookup(1, 2), undefined);
  const rect = selectionArea(rich.cells, B2, A1);
  assert.deepEqual(rect, area(A2, C1));
  const big = mergeCells(rich, rect);
  assert.equal(big.rows[0][0], '项目 年度 统计 上半年 下半年');
  assert.equal(big.cells[0].diagonal?.upper, '年份');
  const split = splitCells(big, rect);
  assert.equal(split.cells.length, 1);
  assert.equal(split.cells[0].rowSpan, 1);
  assert.equal(setDiagonal(split, A1, 'up').cells[0].diagonal?.upper, '年份');
  const clean = setDiagonal(split, A1);
  assert.deepEqual(clean.cells, []);
  assert.equal(clean.rows[0][0], '项目 年度 统计 上半年 下半年 年份');
  assert.deepEqual(checkedCells(rich), rich.cells);
  assert.throws(() => pasteCells(rich, A2, [['', 'value']]), /拆分/);
  assert.deepEqual(pasteCells(rich, B2, [['1', '2']]).cells, rich.cells);
});

test('Tab visits both halves of a diagonal, skips spans and can leave the grid', () => {
  const next = (point: typeof A1, upper = false, reverse = false) => adjacentInput(rich, point, upper, reverse, 2);
  assert.equal(next(A1, true, true), undefined);
  assert.deepEqual(next(A1, true), { ...A1, upper: false });
  assert.deepEqual(next(A1, false, true), { ...A1, upper: true });
  assert.deepEqual(next(A1), { ...B1, upper: false });
  assert.deepEqual(next(B1), { ...B2, upper: false });
  assert.deepEqual(next(B2, false, true), { ...B1, upper: false });
  assert.equal(next({ row: 3, column: 2 }), undefined);
  assert.deepEqual(adjacentInput(rich, { row: 1, column: 2 }, false, false, 3), {
    row: 3,
    column: 0,
    upper: false,
  });
});

test('formatting and renaming respect merged owners and keep the stored layout', () => {
  const row = area(B1, C1);
  const style = alignCells(plain, area(B1, B1), 'right');
  const combined = mergeCells(alignCells(style, area(A1, A1), 'right'), row);
  assert.equal(selectedAlignment(combined, area(A1, C1)), 'right');
  assert.equal(selectedAlignment(splitCells(combined, row), area(A1, C1)), undefined);
  const renamed = upsertTable(
    readPaper(native()),
    { key: table.key, name: '分组统计', rows: table.rows },
    table.key,
  );
  assert.deepEqual(renamed.tables, [{ ...table, name: '分组统计' }]);
  assert.deepEqual(readPaper(save(renamed)).tables, renamed.tables);
});

test('insertion inside a span, deletion at its anchor, and paginating respect logical cells', () => {
  const extra = resizeSheet(resizeSheet(rich, A1, 'row', true), B1, 'column', true);
  assert.deepEqual(
    extra.cells.map((c) => [c.rowSpan, c.colSpan]),
    [
      [3, 1],
      [1, 3],
    ],
  );
  assert.deepEqual(checkedCells(extra), extra.cells);
  const shrink = resizeSheet(resizeSheet(extra, A2, 'row', false), B2, 'column', false);
  assert.equal(shrink.rows[0][1], rich.rows[0][1]);
  assert.deepEqual(shrink.cells, rich.cells);
  assert.deepEqual(checkedCells(shrink), shrink.cells);
  assert.equal(shrink.alignment[0][1], 'center');
  const vertical = mergeCells(plain, area(A2, { row: 2, column: 0 }));
  const reduced = resizeSheet(vertical, A2, 'row', false);
  assert.equal(reduced.rows[1][0], '收入');
  assert.equal(reduced.cells.length, 0);
  assert.equal(plain.rows[2][0], '收入');
  assert.deepEqual(
    sheetPages(205, 3, [...rich.cells, { row: 100, column: 1, rowSpan: 4, colSpan: 1 }]),
    [2, 104, 204],
  );
});

test('invalid layout cannot silently cover data, overlap cells or cross the edge', () => {
  const span = rich.cells[0];
  for (const broken of [
    [span, span],
    [{ ...span, rowSpan: 2.5 }],
    [{ ...span, rowSpan: 500 }],
    [{ ...span, rowSpan: 3 }],
    [{ ...span, column: -1 }],
    [{ ...span, diagonal: { direction: 'down' as const, upper: 'x\ny' } }],
  ])
    assert.throws(() => checkedTable({ ...table, cells: broken }));
  const files = native();
  const catalog = JSON.parse(files[tableCatalogPath]);
  catalog.tables[0].cells[0].rowSpan = 100;
  assert.equal(readCatalog({ ...files, [tableCatalogPath]: JSON.stringify(catalog) }).invalid, true);
});

test('rich tables round-trip through the actual native cells without depending on a catalog', () => {
  const files = native();
  assert.match(
    files[path],
    /table\.cell\(x: 0, y: 0, rowspan: 2, inset: 0pt, diagonal\(false, \[年份\], \[项目\]\)/,
  );
  assert.match(files[path], /colspan: 2/);
  assert.doesNotMatch(files[path], /zufe-(?:cells|align)/);
  assert.deepEqual(readPaper(files).tables, [table]);
  delete files[tableCatalogPath];
  const read = readPaper(files);
  assert.deepEqual(read.tables, [table]);
  assert.deepEqual(targets(read).find((t) => t.key === table.key)?.table, table);
  assert.deepEqual(save(read), files);
  const changed = { ...files, [path]: files[path].replace('[年份]', '[地区]').replace('[120]', '[280]') };
  const edited = readPaper(changed);
  assert.equal(edited.tables?.[0].cells?.[0].diagonal?.upper, '地区');
  assert.equal(edited.tables?.[0].rows[2][1], '280');
  assert.deepEqual(save(edited), changed);
  const custom = { ...files, [path]: files[path].replace('stroke: .55pt', 'stroke: blue') };
  assert.match(chapter(readPaper(custom)).text, /\{=typst\}/);
  assert.deepEqual(save(readPaper(custom)), custom);
  const noLayout = upsertTable(read, { ...table, cells: [] }, table.key);
  assert.doesNotMatch(save(noLayout)[path], /diagonal\(|table\.cell/);
});

test('the upper label supports inline math, escaped bars and refactoring references', () => {
  const upper = '金额 | $x^2$';
  const data = { ...table, ...setDiagonal(rich, A1, 'up', upper) };
  const files = native(data);
  delete files[tableCatalogPath];
  const read = readPaper(files);
  assert.equal(read.tables?.[0].cells?.[0].diagonal?.upper, upper);
  const renamed = updateTableReferences(
    { ...read, tables: [{ ...table, ...setDiagonal(rich, A1, 'up', '见 @sec-old') }] },
    'sec-old',
    'sec-new',
  );
  assert.equal(renamed.tables?.[0].cells?.[0].diagonal?.upper, '见 @sec-new');
});

const typst = resolve('runtime/typst', process.platform === 'win32' ? 'typst.exe' : 'typst');
test(
  'bundled Typst draws the diagonal in either direction and positions merged headings over both columns',
  {
    skip: !existsSync(typst) && 'requires bundled Typst',
  },
  () => {
    for (const direction of ['down', 'up'] as const) {
      const src = native({ ...table, ...setDiagonal(rich, A1, direction) })[path];
      const svg = execFileSync(typst, ['compile', '--format', 'svg', '--ignore-system-fonts', '-', '-'], {
        input: '#set page(width: 170mm, height: auto, margin: 5mm)\n' + src.slice(src.indexOf('#figure(')),
        encoding: 'utf8',
        stdio: 'pipe',
      });
      const line = svg.match(/<path [^>]*stroke-width="0\.55"[^>]* d="M 0 0l ([\d.]+) (-?[\d.]+)"/);
      const divider = svg.match(/<path [^>]*stroke-width="0\.6"[^>]*translate\([^ ]+ ([\d.]+)\)/);
      assert.ok(line && divider, 'missing diagonal or horizontal divider below the headers');
      // The diagonal must span one of the three columns and both header rows.
      assert.ok(Math.abs(Number(line[1]) - (160 * 72) / 25.4 / 3) < 0.01);
      assert.equal(Number(line[2]), (direction === 'up' ? -1 : 1) * Number(divider[1]));
    }
  },
);

test(
  'multi-page PDF repeats both header rows without duplicating or omitting any data rows',
  {
    skip: !existsSync(typst) && 'requires bundled Typst',
  },
  async () => {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const dataRows = Array.from({ length: 62 }, (_, i) => [
      'R' + String(i).padStart(3, '0'),
      String(i),
      String(2 * i),
    ]);
    const grid = sheetFor([['Region', 'Year', ''], ['', 'First', 'Last'], ...dataRows]);
    const layout = mergeCells(mergeCells(grid, area(A1, A2)), area(B1, C1));
    const sample = { key: 'tbl-result', name: 'Data', ...setDiagonal(layout, A1, 'up', 'Period') };
    const src = native(sample)[path];
    const input = [
      '#set page(width: 170mm, height: 145mm, margin: 5mm)',
      '#show figure.where(kind: table): set block(breakable: true)',
      '#show figure.where(kind: table): set figure.caption(position: top)',
      src.slice(src.indexOf('#figure(')),
    ].join('\n');
    const bytes = execFileSync(typst, ['compile', '--ignore-system-fonts', '--format', 'pdf', '-', '-'], {
      input,
      stdio: 'pipe',
    });
    const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false });
    try {
      const pdf = await task.promise;
      assert.ok(pdf.numPages > 2);
      const seen: string[] = [];
      for (let page = 1; page <= pdf.numPages; page++) {
        const { items } = await (await pdf.getPage(page)).getTextContent();
        const text = items
          .map((item) => ('str' in item ? item.str : ''))
          .join('')
          .replace(/\s/g, '');
        for (const label of ['Region', 'Period', 'Year', 'First', 'Last'])
          assert.ok(text.includes(label), label + ' missing on page ' + page);
        seen.push(...(text.match(/R\d{3}/g) ?? []));
      }
      assert.deepEqual(
        seen,
        dataRows.map(([id]) => id),
      );
    } finally {
      await task.destroy();
    }
  },
);
