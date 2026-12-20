import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { Asset, Target, ThesisTable } from '../studio/src/common/protocol';
import { queryAt, referenceAt, referenceChoices, referenceText } from '../studio/src/browser/reference-hover';

const plot: Asset = { path: 'assets/流程图.png', name: '流程图', reference: 'flow' };
const chart: ThesisTable = {
  key: 'tbl-files',
  name: '文件统计',
  rows: [
    ['年份', '数量'],
    ['2026', '92'],
  ],
};
const targets: Target[] = [
  { key: 'sec-intro', title: '第一章 引言', kind: 'section' },
  { key: 'fig-flow', title: '研究流程', kind: 'figure', assetPath: plot.path, chapterLabel: '第二章 方法' },
  { key: 'eq-energy', title: 'E=mc^2', kind: 'equation' },
  { key: chart.key, title: chart.name, kind: 'table', table: chart },
  { key: 'zhang.2026', title: '张某某', kind: 'bib' },
  { key: '王甲2026', title: '王甲', kind: 'bib' },
];
const resources = { targets, assets: [plot], tables: [chart] };

test('completion supports empty queries, backspacing, IME input and no matches', () => {
  const keys = (text: string) => {
    const token = queryAt(text, text.length)!;
    return referenceChoices(resources, token.text, token.blank).map((c) => c.key);
  };
  assert.deepEqual(
    keys('见@'),
    targets.map((t) => t.key),
  );
  assert.deepEqual(keys('见@FIG-Fl'), ['fig-flow']);
  assert.deepEqual(keys('见@FIG-Fly'), []);
  assert.deepEqual(keys('见@FiG-'), ['fig-flow']);
  assert.deepEqual(keys('见@方法'), ['fig-flow']);
  assert.deepEqual(keys('见@张'), ['zhang.2026']);
  assert.deepEqual(keys('见@文件'), ['tbl-files']);
  assert.deepEqual(keys('见@章节'), ['sec-intro']);
  assert.equal(queryAt('见 @sec ', 7), undefined);
  assert.equal(queryAt('\\@test', 6), undefined);
  assert.equal(queryAt('`@test`', 6), undefined);
  assert.equal(queryAt('$@test$', 6), undefined);
  assert.equal(queryAt('https://example.org/@', 21), undefined);
});

test('standalone insertions prefer library entries while prose uses manuscript cross-references', () => {
  const blank = referenceChoices(resources, '', true);
  assert.equal(blank.find((t) => t.key === chart.key)?.kind, 'insert-table');
  assert.equal(blank.find((t) => t.key === 'fig-flow')?.kind, 'image');
  assert.equal(blank.length, targets.length);
  assert.equal(referenceChoices(resources, 'tbl-files', false)[0].kind, 'table');
  assert.equal(referenceChoices({ ...resources, tables: [] }, 'tbl-files', true)[0].kind, 'insert-table');
  assert.equal(referenceChoices(resources, '流程图', false)[0].kind, 'figure');
  assert.equal(referenceText(chart.key, true, '正文', '继续'), '\n\n@tbl-files\n\n');
  assert.equal(referenceText(chart.key, false, '见', '中的内容'), ' @tbl-files');
  assert.equal(referenceText('zhang.2026', false, '[', ']'), '@zhang.2026');
  assert.equal(referenceText('sec-intro', false, '如 ', 'above'), '@sec-intro ');
});

test('reference hover is confined to the exact key, including beside Chinese text', () => {
  const line = '取值见 @eq-energy所示。另见 @sec-intro。';
  const at = (token: string) => referenceAt(line, line.indexOf(token), resources)?.item;
  assert.equal(at('@eq-energy')?.title, 'E=mc^2');
  assert.equal(at('y所示')?.title, 'E=mc^2');
  assert.equal(at('所示'), undefined);
  assert.equal(at('另见'), undefined);
  assert.equal(at('@sec-intro')?.title, '第一章 引言');
  assert.equal(at('。'), undefined);
  assert.equal(referenceAt('@fig-flowing', 4, resources), undefined);
  assert.equal(referenceAt('[@zhang.2026; @王甲2026]', 8, resources)?.item.title, '张某某');
  assert.equal(referenceAt('@王甲2026的论文', 3, resources)?.item.title, '王甲');
});

test('literal @ signs have no popover and previews resolve the actual table and asset', () => {
  for (const line of [
    '\\@fig-flow',
    '`@fig-flow`',
    'https://example.org/@fig-flow',
    'a@zhang.2026.com',
    '$@fig-flow$',
  ]) {
    assert.equal(referenceAt(line, line.indexOf('@'), resources), undefined, line);
  }
  const image = referenceAt('@fig-flow', 2, resources);
  assert.equal(image?.asset, plot);
  assert.equal(image?.item.chapterLabel, '第二章 方法');
  assert.equal(referenceAt('@tbl-files', 6, resources)?.table, chart);
  const libraryOnly = { ...resources, targets: [] };
  assert.equal(referenceAt('@fig-flow', 3, libraryOnly)?.asset, plot);
  assert.equal(referenceAt('@tbl-files', 7, libraryOnly)?.table, chart);
});
