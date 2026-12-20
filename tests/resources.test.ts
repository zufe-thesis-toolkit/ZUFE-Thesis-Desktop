import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CitationList } from '../studio/src/browser/CitationList';
import { ImageLibrary } from '../studio/src/browser/ImageLibrary';
import { equationProblem } from '../studio/src/browser/EquationSettings';
import {
  filterResources,
  resourceItems,
  resourcePayload,
  libraryTables,
  libraryPayload,
  LibraryEntry,
} from '../studio/src/browser/ResourceItems';
import {
  blank,
  newChapter,
  readPaper,
  setTableCaption,
  targets,
  upsertTable,
  withAssets,
} from '../studio/src/common/document';

function manuscript(text: string) {
  const paper = readPaper(blank({}));
  paper.chapters.find((c) => c.kind === 'body')!.text = text;
  return paper;
}

test('only display equations appear in document order, including repeated expressions', () => {
  const paper = manuscript('甲 $x$ 与 $y$。\n\n$$x$$ {#eq-first}\n\n$$x$$ {#eq-next}\n\n`$ignore$`');
  const all = resourceItems(paper, targets(paper), '公式');
  const { resources, rows } = filterResources(all, '');
  assert.deepEqual(resources, []);
  assert.deepEqual(
    rows.map(({ item }) => [item.line, item.target?.key]),
    [
      [3, 'eq-first'],
      [5, 'eq-next'],
    ],
  );
  assert.deepEqual(
    filterResources(all, '@EQ-next').rows.map(({ index }) => index),
    [2],
  );
  assert.deepEqual(resourcePayload(rows[0].item, false), { key: 'eq-first', image: false });
});

test('formula settings permit legacy keys unchanged and guard new suffixes and conflicts', () => {
  const paper = manuscript('$$x$$ {#eq-123}\n\n$$y$$ {#eq-next}');
  const keys = targets(paper);
  const target = keys.find((t) => t.key === 'eq-123')!;
  assert.equal(equationProblem(target, '123', keys), '');
  assert.equal(equationProblem(target, 'regression_1-A', keys), '');
  for (const invalid of ['', '123a', '名字', 'a b', 'x.y', '@eq-abc', 'Next']) {
    assert.notEqual(equationProblem(target, invalid, keys), '');
  }
});

test('chapter labels update after a chapter leaves the article, preserving appendix numbering', () => {
  const paper = manuscript('$$x$$ {#eq-one}');
  const intro = paper.chapters.find((c) => c.kind === 'body')!;
  const later = newChapter('方法与实现', 'body');
  later.text = '$$y$$ {#eq-two}';
  const appendix = newChapter('验证', 'appendix');
  appendix.text = '$$z$$ {#eq-three}';
  paper.chapters.push(later, appendix);
  const labels = () => resourceItems(paper, targets(paper), '公式').map((item) => item.chapterLabel);
  assert.deepEqual(labels(), ['1 引言', '2 方法与实现', '附录 A 验证']);
  intro.detached = true;
  assert.deepEqual(labels(), ['1 方法与实现', '附录 A 验证']);
});

test('the table gallery distinguishes the stored table, repeated captions and unused tables', () => {
  let paper = manuscript(
    '@tbl-methods\n\n@tbl-methods\n\n| 项目 | 数量 |\n| --- | --- |\n| 样本 | 25 |\n: 手动录入 {#tbl-new}',
  );
  const table = {
    key: 'tbl-methods',
    name: '样本说明',
    rows: [
      ['项目', '数量'],
      ['样本', '25'],
    ],
  };
  const unused = { ...table, key: 'tbl-unused', name: '待用表格' };
  paper = upsertTable(upsertTable(paper, table), unused);
  const tables = () => targets(paper).filter((t) => t.kind === 'table');
  paper = setTableCaption(paper, tables()[0], '表注0');
  paper = setTableCaption(paper, tables()[1], '表注1');
  const placed = tables();
  const entries = libraryTables(paper, placed, '');
  assert.deepEqual(
    entries.map(({ table, used }) => [table.key, used]),
    [
      ['tbl-methods', true],
      ['tbl-unused', false],
      ['tbl-new', true],
    ],
  );
  assert.deepEqual(libraryTables(paper, placed, '@TBL-methods'), [entries[0]]);
  assert.deepEqual(libraryTables(paper, placed, '待用'), [entries[1]]);
  const rows = resourceItems(paper, placed, '表格');
  assert.deepEqual(
    filterResources(rows, '样本说明').rows.map(({ item }) => item.title),
    ['表注0', '表注1'],
  );
  assert.deepEqual(libraryPayload('表格', table.key), { key: 'tbl-methods', table: true });
  assert.deepEqual(resourcePayload(rows[1], false), { key: 'tbl-methods-2', image: false });
  const html = renderToStaticMarkup(
    createElement(LibraryEntry, {
      kind: '表格',
      name: unused.name,
      reference: unused.key,
      settings: () => {},
      preview: () => {},
      used: false,
      children: null,
    }),
  );
  assert.match(html, /预览表格 待用表格/);
  assert.match(html, /表格设置 待用表格/);
  assert.match(html, /正文尚未使用这张表格/);
  assert.match(html, /@tbl-unused/);
});

test('code copies get fresh labels and manuscript entries link to existing labels', () => {
  const paper = manuscript('');
  const appendix = newChapter('复现', 'appendix');
  appendix.text = '```python\nprint(1)\n```\n: 样本代码 {#lst-demo}\n\n```r\nsummary(x)\n```';
  const draft = newChapter('草稿', 'body', true);
  draft.text = '```java\nreturn;\n```\n: 草稿代码 {#lst-draft}';
  paper.chapters.push(appendix, draft);
  const active = targets(paper);
  const code = filterResources(resourceItems(paper, active, '代码'), '');
  assert.deepEqual(
    code.rows.map(({ item }) => item.title),
    ['样本代码', 'summary(x)'],
  );
  assert.equal(code.resources.length, 3);
  assert.deepEqual(resourcePayload(code.rows[0].item, false), { key: 'lst-demo', image: false });
  assert.deepEqual(resourcePayload(code.rows[1].item, false), { text: '\n\n```r\nsummary(x)\n```\n\n' });
  for (const original of [code.resources[0], code.resources[2]]) {
    const copy = resourcePayload(original, true);
    assert.ok('text' in copy);
    assert.ok(copy.text.includes(original.title));
    assert.match(copy.text, /\{#lst-/);
    assert.doesNotMatch(copy.text, /-demo|-draft|其他内容/);
  }
});

test('the image gallery shows preview and rename controls, preserving native thumbnails and distinguishing duplicate names', () => {
  const assets = [
    { name: 'workflow', reference: 'workflow', path: 'assets/workflow.typ', data: 'data:image/png;base64,QUFB' },
    { name: 'workflow', reference: 'workflowPng', path: 'assets/workflow.png', data: 'QkJC' },
  ];
  const paper = withAssets(manuscript('@fig-workflow\n\n@fig-workflow'), assets);
  const active = targets(paper);
  const placed = resourceItems(paper, active, '图片');
  assert.equal(placed.length, 2);
  assert.notEqual(placed[0].target?.key, placed[1].target?.key);
  assert.deepEqual(resourcePayload(placed[1], false), { key: placed[1].target!.key, image: false });
  const gallery = (filter: string) =>
    renderToStaticMarkup(
      createElement(ImageLibrary, {
        images: {
          assets,
          root: '',
          service: { asset: async () => '' },
          renameImage: () => {},
          setFigureCaption: () => {},
        },
        targets: active,
        filter,
        add: () => {},
        report: () => {},
      }),
    );
  const native = gallery('.typ');
  assert.deepEqual(libraryPayload('图片', 'fig-workflow'), { key: 'fig-workflow', image: true });
  assert.match(native, /预览图片 workflow/);
  assert.match(native, /图片设置 workflow/);
  assert.match(native, /draggable="true"/);
  assert.match(native, /@fig-workflow/);
  assert.match(native, /src="data:image\/png;base64,QUFB"/);
  assert.doesNotMatch(native, /正文尚未使用/);
  assert.match(gallery('.png'), /正文尚未使用/);
});

test('citation rows retain their own usage warning after searching', () => {
  const paper = manuscript('引用 @cited。');
  paper.bib = '@book{cited,title={一},year=2025}\n@book{unused,title={二},year=2026}';
  const entries = targets(paper).filter((t) => t.kind === 'bib');
  assert.equal(entries.length, 2);
  const list = (key: string) =>
    renderToStaticMarkup(
      createElement(CitationList, {
        entries: entries.filter((t) => t.key === key),
        usedKeys: new Set(['cited']),
        openSource: () => {},
        remove: () => {},
        view: () => {},
      }),
    );
  assert.match(list('cited'), /查看文献详情/);
  assert.match(list('cited'), /draggable="true"/);
  assert.doesNotMatch(list('cited'), /正文尚未引用/);
  assert.match(list('unused'), /正文尚未引用/);
});
