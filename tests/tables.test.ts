import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  blank,
  mapNativeIssue,
  newChapter,
  parseTableRows,
  readPaper,
  renameEquation,
  renameImage,
  setTableCaption,
  targets,
  upsertTable,
  writePaper,
} from '../studio/src/common/document';
import type { Paper, ThesisTable } from '../studio/src/common/protocol';

const path = 'article/introduction.typ';
const catalog = 'assets/zufe-tables.json';
const body = (p: Paper) => p.chapters.find((c) => c.path === path)!;
function save(p: Paper) {
  const { files, issues } = writePaper(p);
  assert.deepEqual(issues, []);
  return files;
}
const tables = (p: Paper) => targets(p).filter((t) => t.kind === 'table');
const item: ThesisTable = {
  name: '试验数据',
  key: 'tbl-files',
  rows: [
    ['内容', '分数'],
    ['甲', '1'],
    ['乙', '2'],
  ],
};
const aligned = { ...item, alignment: item.rows.map((row) => row.map(() => 'right' as const)) };
function sample() {
  const files = blank({});
  files[path] = [
    '#import "../.zufe/lib.typ": thesis-table',
    '',
    '= 引言 <sec-first>',
    '',
    '#figure(',
    '  thesis-table(columns: 2, align: right,',
    '    [内容], [分数],',
    '    [甲], [1],',
    '    [乙], [2],',
    '  ),',
    '  caption: [试验数据],',
    ') <tbl-files>',
    '',
    '见 @tbl-files。',
    '',
    '$ x^2 $ <eq-demo>',
    '',
    '后续文字。',
    '',
  ].join('\r\n');
  return files;
}

test('native tables are one alias in the editor, retain every source byte and map lines following them', () => {
  const files = sample();
  const p = readPaper(files);
  assert.deepEqual(p.tables, [aligned]);
  assert.equal(body(p).text, '{@tbl-files}\n\n见 @tbl-files。\n\n{@eq-demo}\n\n后续文字。');
  assert.deepEqual(save(p), files);
  assert.deepEqual(tables(p)[0].table, aligned);
  assert.equal(tables(p)[0].line, 1);
  assert.equal(targets(p).find((t) => t.key === 'eq-demo')?.line, 5);
  const map = (str: string) =>
    mapNativeIssue(
      p,
      {
        severity: 'error',
        message: '测试',
        path,
        line: files[path].split('\n').findIndex((l) => l.includes(str)) + 1,
      },
      files,
    );
  assert.equal(map('[甲]').line, 1);
  assert.equal(map('后续文字').line, 7);
  body(p).text = body(p).text.replace('后续文字', '结尾');
  assert.deepEqual(save(p), { ...files, [path]: files[path].replace('后续文字', '结尾') });
  assert.ok(!Object.hasOwn(save(p), catalog));
});

test('library-only tables, names and aliases survive save and removal of the last occurrence', () => {
  const p = upsertTable(readPaper(blank({})), item);
  const files = save(p);
  assert.ok(files[catalog].includes('zufe-tables-v1'));
  const q = readPaper(files);
  assert.deepEqual(q.tables, [item]);
  assert.equal(tables(q).length, 0);
  body(q).text = '{@tbl-files}\n\n如 @tbl-files所示。';
  const used = readPaper(save(q));
  assert.equal(tables(used)[0].title, item.name);
  const renamed = upsertTable(used, { ...item, name: '新库名' }, item.key);
  assert.equal(tables(renamed)[0].title, item.name);
  assert.equal(readPaper(save(renamed)).tables?.[0].name, '新库名');
  body(renamed).text = '';
  const removed = readPaper(save(renamed));
  assert.equal(removed.tables?.[0].name, '新库名');
  assert.equal(tables(removed).length, 0);
  const native = readPaper(sample());
  body(native).text = '';
  assert.deepEqual(readPaper(save(native)).tables, [aligned]);
});

test('repeating the same data retains independent captions and labels through shared edits and renames', () => {
  const p = readPaper(sample());
  const next = newChapter('另一章');
  next.text = '{@tbl-files}\n\n见 @tbl-files。';
  p.chapters.push(next);
  const [one, two] = tables(p);
  assert.notEqual(one.key, two.key);
  assert.equal(one.table?.key, two.table?.key);
  next.text += '另见 @' + two.key + '。';
  const q = setTableCaption(p, two, '第二次');
  const r = setTableCaption(q, one, '第一次');
  const restored = readPaper(save(r));
  assert.equal(restored.tables?.length, 1);
  const changed = upsertTable(
    restored,
    {
      ...item,
      key: 'tbl-Study_2',
      alignment: [
        ['right', 'right'],
        ['right', 'right'],
      ],
      rows: [
        ['内容', '得分'],
        ['新数据', '99'],
      ],
    },
    item.key,
  );
  assert.deepEqual(
    tables(changed).map((t) => [t.key, t.title]),
    [
      ['tbl-Study_2', '第一次'],
      [two.key, '第二次'],
    ],
  );
  assert.ok(body(changed).text.includes('见 @tbl-Study_2。'));
  assert.ok(changed.chapters.at(-1)!.text.includes('@tbl-Study_2。另见 @' + two.key + '。'));
  const files = save(changed);
  assert.match(files[path], /align: \(right, right,\)/);
  for (const file of [path, next.path]) assert.ok(files[file].includes('[新数据], [99]'));
  const reopened = readPaper(files);
  assert.deepEqual(reopened.tables, changed.tables);
  assert.deepEqual(tables(reopened), tables(changed));
  assert.deepEqual(save(reopened), files);
});

test('clipboard import supports spreadsheet quotes, one column, Markdown, Unicode, escaped pipes and formulas', () => {
  assert.deepEqual(parseTableRows('甲\t乙\r\n"测试"\t"边界""数据"\r\n'), [
    ['甲', '乙'],
    ['测试', '边界"数据'],
  ]);
  assert.deepEqual(parseTableRows('名称,编号\n"X,Y",1'), [
    ['名称', '编号'],
    ['X,Y', '1'],
  ]);
  assert.deepEqual(parseTableRows('标题\n内容'), [['标题'], ['内容']]);
  const rows = parseTableRows(
    '| 数据 | 公式 |\n| --- | --- |\n| **数据**\\|*偏差* | $x^2$ |\n: 统计结果 {#tbl-demo}',
  );
  assert.deepEqual(rows, [
    ['数据', '公式'],
    ['**数据**|*偏差*', '$x^2$'],
  ]);
  const p = upsertTable(readPaper(blank({})), { ...item, rows });
  body(p).text = '{@tbl-files}';
  const files = save(p);
  assert.ok(files[path].includes('[*数据*|_偏差_]'));
  assert.deepEqual(readPaper(files).tables?.[0].rows, rows);
  const single = upsertTable(readPaper(blank({})), { ...item, rows: [['中文'], ['表格']] });
  body(single).text = '{@tbl-files}';
  assert.deepEqual(readPaper(save(single)).tables, single.tables);
  for (const bad of ['', '无数据', '甲\t乙\n1', 'A,B\n"unfinished', '| 一 | 二 |\n| --- | --- |\n| 一 |'])
    assert.throws(() => parseTableRows(bad));
});

test('uncommitted pipe tables can be adjusted and adopted directly without replacing literal examples', () => {
  const p = readPaper(blank({}));
  const literal = '```text\n@tbl-data\n| A |\n| --- |\n| B |\n```';
  body(p).text = '| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n: 第一张 {#tbl-data}\n\n参见 @tbl-data。\n\n' + literal;
  const target = tables(p)[0];
  assert.equal(target.table?.rows[1][1], '2');
  const changed = setTableCaption(p, target, '新表注');
  const adopted = upsertTable(changed, { ...item, key: 'tbl-analysis' }, target.key);
  assert.equal(body(adopted).text, '{@tbl-analysis}\n\n参见 @tbl-analysis。\n\n' + literal);
  const restored = readPaper(save(adopted));
  assert.equal(tables(restored)[0].title, '新表注');
  assert.deepEqual(restored.tables, adopted.tables);
});

test('native unlabeled tables are preserved until cited; unsupported custom tables are left in their Typst fence', () => {
  const files = sample();
  files[path] = files[path].replace(' <tbl-files>', '').replace('见 @tbl-files。', '正文。');
  const p = readPaper(files);
  assert.deepEqual(save(p), files);
  const key = tables(p)[0].key;
  assert.ok(body(p).text.startsWith('{@' + key + '}'));
  body(p).text += '\n\n见 @' + key + '。';
  assert.ok(save(p)[path].includes('<' + key + '>'));
  const custom = sample();
  custom[path] = custom[path].replace('align: right', 'align: right, custom: true');
  const q = readPaper(custom);
  assert.ok(body(q).text.includes('{=typst}'));
  assert.equal(q.tables?.length, 0);
  assert.deepEqual(save(q), custom);
});

test('legacy keys remain editable but invalid new names, duplicate keys and unsafe catalogs are rejected', () => {
  const files = sample();
  files[path] = files[path].replaceAll('tbl-files', 'tbl-123');
  const p = readPaper(files);
  const renamed = upsertTable(p, { ...item, key: 'tbl-123', name: '中文名' }, 'tbl-123');
  assert.equal(readPaper(save(renamed)).tables?.[0].name, '中文名');
  assert.throws(() => upsertTable(p, { ...item, key: 'tbl-1new' }), /英文字母/);
  assert.throws(() => upsertTable(p, item, 'tbl-missing'), /找不到/);
  assert.throws(() => upsertTable(p, { ...item, key: 'tbl-123' }, 'other'));
  assert.throws(() => upsertTable(p, { ...item, rows: [['A']] }), /一行/);
  const invalid = { ...files, [catalog]: 'custom content' };
  assert.deepEqual(save(readPaper(invalid)), invalid);
  const attempted = writePaper(upsertTable(readPaper(invalid), item));
  assert.deepEqual(attempted.files, invalid);
  assert.ok(attempted.issues.some((i) => i.path === catalog));
});

test('renaming an equation or an image updates citations in hidden table cells and captions', () => {
  const p = readPaper(sample());
  body(p).text += '\n\n![插图](assets/plot.svg){#fig-plot}';
  const q = upsertTable(p, { ...item, rows: [['第一列'], ['来源 @eq-demo 和 @fig-plot。']] }, item.key);
  const r = setTableCaption(q, tables(q)[0], '附表 @eq-demo 和 @fig-plot。');
  const eq = targets(r).find((t) => t.kind === 'equation')!;
  const s = renameImage(renameEquation(r, eq, 'eq-new'), 'assets/plot.svg', 'assets/plot.svg', 'diagram');
  const reopened = readPaper(save(s));
  assert.equal(reopened.tables?.[0].rows[1][0], '来源 @eq-new 和 @fig-diagram。');
  assert.equal(tables(reopened)[0].title, '附表 @eq-new 和 @fig-diagram。');
});

test('changing only the caption of a native table preserves the original resource name', () => {
  const p = readPaper(sample());
  const updated = setTableCaption(p, tables(p)[0], '局部表注');
  const reopened = readPaper(save(updated));
  assert.equal(tables(reopened)[0].title, '局部表注');
  assert.equal(reopened.tables?.[0].name, item.name);
});

test('pasting a table then dragging its alias before save keeps a shared definition', () => {
  for (const label of ['', ' {#tbl-files}']) {
    const p = readPaper(blank({}));
    body(p).text = '| A | B |\n| --- | --- |\n| 1 | 2 |\n: 第一张' + label;
    const key = tables(p)[0].key;
    const next = newChapter('补充');
    next.text = '{@' + key + '}\n\n参考 @' + key + '。';
    p.chapters.push(next);
    const [first, second] = tables(p);
    assert.notEqual(first.key, second.key);
    assert.equal(first.table?.key, second.table?.key);
    const reopened = readPaper(save(p));
    assert.equal(reopened.tables?.length, 1);
    assert.equal(tables(reopened).length, 2);
    assert.equal(tables(reopened)[1].table?.key, first.key);
    assert.deepEqual(save(reopened), save(p));
  }
});

test('a table can move chapters before save without losing the original cross-reference', () => {
  const p = readPaper(sample());
  body(p).text = body(p).text.replace('{@tbl-files}\n\n', '');
  const next = newChapter('附加');
  next.text = '{@tbl-files}';
  p.chapters.push(next);
  const q = readPaper(save(p));
  assert.equal(tables(q)[0].key, 'tbl-files');
  assert.equal(tables(q)[0].chapterId, next.id);
});

test('a recovered pre-library draft still persists a new unused table', () => {
  const p = readPaper(blank({}));
  delete (p as unknown as { source: { catalog?: unknown } }).source.catalog;
  delete p.tables;
  assert.deepEqual(readPaper(save(upsertTable(p, item))).tables, [item]);
});

test('unlabelled tables with the same caption retain their keys and unused data after a reorder or removal', () => {
  const files = blank({});
  const native = (value: string) =>
    '#figure(thesis-table(columns: 1, [主题], [' + value + ']), caption: [同一标题])';
  files[path] = '= 引言\n\n' + native('A') + '\n\n' + native('B') + '\n';
  let p = readPaper(files);
  assert.deepEqual(save(p), files);
  for (const [i, table] of p.tables!.entries())
    p = upsertTable(p, { ...table, name: '表格' + (i + 1) }, table.key);
  const first = save(p);
  assert.equal(first[path], files[path]);
  const [one, two] = p.tables!.map((t) => '{@' + t.key + '}');
  for (const text of [two, two + '\n\n' + one]) {
    const draft = readPaper(first);
    body(draft).text = text;
    const changed = save(draft);
    const reopened = readPaper(changed);
    assert.equal(body(reopened).text, text);
    assert.deepEqual(reopened.tables, p.tables);
    assert.deepEqual(save(reopened), changed);
    const updated = upsertTable(reopened, { ...p.tables![1], rows: [['主题'], ['C']] }, p.tables![1].key);
    const edited = readPaper(save(updated));
    assert.deepEqual(edited.tables, updated.tables);
    assert.equal(edited.tables![0].rows[1][0], 'A');
    assert.equal(body(edited).text, text);
  }
});

test('unlabelled external additions never claim the data of an unused table with a matching old caption', () => {
  const files = blank({});
  const raw = '#figure(thesis-table(columns: 1, [主题], [A]), caption: [统计])';
  files[path] = '= 引言\n\n' + raw + '\n';
  const p = readPaper(files);
  body(p).text = '';
  const removed = save(p);
  removed[path] += '\n' + raw.replace('[A]', '[B]') + '\n';
  const reopened = readPaper(removed);
  assert.deepEqual(
    reopened.tables?.map((t) => t.rows[1][0]),
    ['A', 'B'],
  );
  assert.equal(tables(reopened)[0].table?.rows[1][0], 'B');
  assert.deepEqual(save(reopened), removed);
});
