import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement, createRef, type DragEvent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CitationList } from '../studio/src/browser/CitationList';
import { checkBibFields } from '../studio/src/common/bib-checks';
import { ImageLibrary } from '../studio/src/browser/ImageLibrary';
import { formulaSource, BlockEditor } from '../studio/src/browser/BlockEditor';
import { Equations } from '../studio/src/browser/EquationSettings';
import { CodeLibrary } from '../studio/src/browser/CodeLibrary';
import { TableLibrary } from '../studio/src/browser/TableLibrary';
import {
  filterResources,
  resourceItems,
  libraryTables,
  libraryPictures,
  libraryBlocks,
  startReferenceDrag,
  ResourceEmpty,
} from '../studio/src/browser/ResourceItems';
import {
  blank,
  newChapter,
  readPaper,
  setTableCaption,
  targets,
  upsertTable,
  withAssets,
  upsertBlock,
  setBlockCaption,
  foldBlocks,
} from '../studio/src/common/document';
import { manuscriptNames } from '../studio/src/common/names';
import type { Paper, ThesisBlock } from '../studio/src/common/protocol';

function manuscript(text: string) {
  const paper = readPaper(blank({}));
  const intro = paper.chapters.find((c) => c.kind === 'body')!;
  intro.text = text;
  return foldBlocks(paper, intro.id);
}

function props(paper: Paper) {
  const list = targets(paper);
  const { displayName, validateName } = manuscriptNames(paper, list);
  return { paper, targets: list, filter: '', displayName, validateName, change: () => {} };
}

test('one equation list keeps unused blocks and all placements but excludes inline expressions', () => {
  const eq: ThesisBlock = { kind: 'equation', key: 'eq-sample', name: '样本均值', source: 'x' };
  const paper = upsertBlock(
    upsertBlock(manuscript('甲 $x$ 与 $y$。\n\n{@eq-sample}\n\n{@eq-sample}\n\n`$ignore$`'), {
      ...eq,
      key: 'eq-unused',
      name: '方差',
      source: 'y',
    }),
    eq,
  );
  const options = props(paper);
  const items = resourceItems(paper, options.targets, '公式');
  const list = libraryBlocks(paper, items, 'equation', '');
  assert.deepEqual(
    list.map((entry) => [entry.block.name, entry.placements.map((row) => row.line)]),
    [
      ['样本均值', [3, 5]],
      ['方差', []],
    ],
  );
  assert.deepEqual(libraryBlocks(paper, items, 'equation', '@方差'), [list[1]]);
  const html = renderToStaticMarkup(createElement(Equations, { ...options, entries: list, go: () => {} }));
  assert.match(html, /公式设置 样本均值/);
  assert.match(html, /预览公式 方差/);
  assert.match(html, /正文尚未使用这条公式/);
  assert.doesNotMatch(html, /eq-sample|eq-unused|公式库|正文中的公式|aria-expanded/);
});

test('formula editor keeps LaTeX editable and hides internal labels even when pasting display syntax', () => {
  assert.equal(formulaSource('$$x^2$$ {#eq-first}'), 'x^2');
  assert.equal(formulaSource('\\[x^2\\]'), 'x^2');
  assert.equal(formulaSource('\\frac{a}{b}'), '\\frac{a}{b}');
  const paper = manuscript('$$x^2$$ {#eq-123}');
  const block = paper.blocks![0];
  const options = props(paper);
  const html = renderToStaticMarkup(
    createElement(BlockEditor, { ...options, kind: 'equation', block, close: () => {} }),
  );
  assert.match(html, /公式名称/);
  assert.match(html, /LaTeX 源码/);
  assert.match(html, /x\^2/);
  assert.doesNotMatch(html, /eq-123|引用名/);
  assert.equal(options.validateName(block.name, block.key), '');
  assert.notEqual(options.validateName(block.name, 'new'), '');
});

test('each placement uses its own section and a chapter move updates the chapter fallback', () => {
  const paper = manuscript('$$x$$ {#eq-one}\n\n$$x^2$$ {#eq-alt}');
  const intro = paper.chapters.find((c) => c.kind === 'body')!;
  const later = newChapter('方法与实现', 'body');
  later.text = '{@eq-one}';
  const appendix = newChapter('验证', 'appendix');
  appendix.text = '{@eq-alt}';
  paper.chapters.push(later, appendix);
  const labels = () => resourceItems(paper, targets(paper), '公式').map((item) => item.chapterLabel);
  assert.deepEqual(labels(), ['1 引言', '1 引言', '2 方法与实现', '附录 A 验证']);
  const active = targets(paper);
  active.filter((t) => t.kind === 'equation')[1].chapterLabel = '1.2 研究假设';
  const located = filterResources(resourceItems(paper, active, '公式'), '研究假设');
  assert.deepEqual(
    located.map((i) => [i.index, i.chapterLabel]),
    [[2, '1.2 研究假设']],
  );
  intro.detached = true;
  assert.deepEqual(labels(), ['1 方法与实现', '附录 A 验证']);
});

test('tables distinguish a shared definition, its captions and unused tables without showing keys', () => {
  let paper = manuscript(
    '{@tbl-methods}\n\n{@tbl-methods}\n\n| 项目 | 数量 |\n| --- | --- |\n| 样本 | 25 |\n: 手动录入 {#tbl-new}',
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
  const placed = () => targets(paper).filter((t) => t.kind === 'table');
  paper = setTableCaption(paper, placed()[0], '表注0');
  paper = setTableCaption(paper, placed()[1], '表注1');
  const entries = libraryTables(paper, placed(), '');
  assert.deepEqual(
    entries.map(({ table, used }) => [table.key, used]),
    [
      ['tbl-methods', true],
      ['tbl-unused', false],
      ['tbl-new', true],
    ],
  );
  assert.deepEqual(libraryTables(paper, placed(), '待用'), [entries[1]]);
  const rows = resourceItems(paper, placed(), '表格');
  assert.deepEqual(
    filterResources(rows, '样本说明').map((row) => row.title),
    ['表注0', '表注1'],
  );
  const html = renderToStaticMarkup(createElement(TableLibrary, { ...props(paper), entries }));
  assert.match(html, /预览表格 待用表格/);
  assert.match(html, /表格设置 待用表格/);
  assert.match(html, /正文尚未使用这张表格/);
  assert.match(html, /1 行数据 · 2 列/);
  assert.doesNotMatch(html, /tbl-unused/);
});

test('code library keeps raw code separate from per-placement captions and the visible resource name', () => {
  let paper = manuscript('```python\nprint(1)\n```\n: 训练代码 {#lst-demo}\n\n```r\nsummary(x)\n```');
  const source = paper.blocks![0];
  assert.equal(source.source, 'print(1)');
  paper = upsertBlock(paper, { ...source, key: 'lst-unused', name: '预测方法' });
  paper = setBlockCaption(
    paper,
    targets(paper).find((t) => t.key === 'lst-demo')!,
    '模型训练过程',
  );
  const options = props(paper);
  const items = resourceItems(paper, options.targets, '代码');
  assert.equal(items.length, 2);
  assert.equal(items[0].title, '模型训练过程');
  assert.equal(items[0].target.block?.name, '训练代码');
  const entries = libraryBlocks(paper, items, 'code', options.filter);
  const html = renderToStaticMarkup(createElement(CodeLibrary, { ...options, entries }));
  assert.match(html, /预览代码 训练代码/);
  assert.match(html, /代码设置 预测方法/);
  assert.match(html, /Python · 1 行/);
  assert.match(html, /正文尚未使用这段代码/);
  assert.doesNotMatch(html, /lst-|模型训练过程/);
});

test('only a library drag has the block flag and the payload never stores a display name', () => {
  let transfer = '';
  const dataTransfer = {
    effectAllowed: '',
    setData: (type: string, value: string) => {
      assert.equal(type, 'application/x-zufe-reference');
      transfer = value;
    },
  };
  const event = { dataTransfer } as unknown as DragEvent;
  startReferenceDrag(event, { key: 'lst-demo', block: true });
  assert.deepEqual(JSON.parse(transfer), { key: 'lst-demo', block: true });
  startReferenceDrag(event, { key: 'lst-demo-2' });
  assert.deepEqual(JSON.parse(transfer), { key: 'lst-demo-2' });
  assert.equal(dataTransfer.effectAllowed, 'copy');
});

test('the gallery preserves native thumbnails and exposes only names, even with duplicate file stems', () => {
  const assets = [
    { name: '流程图', reference: 'workflow', path: 'assets/流程图.typ', data: 'data:image/png;base64,QUFB' },
    { name: '流程图', reference: 'workflowPng', path: 'assets/流程图.png', data: 'QkJC' },
  ];
  const paper = withAssets(manuscript('{@fig-workflow}\n\n{@fig-workflow}'), assets);
  const options = props(paper);
  const placed = resourceItems(paper, options.targets, '图片');
  assert.equal(placed.length, 2);
  assert.notEqual(placed[0].target.key, placed[1].target.key);
  const gallery = (filter: string) =>
    renderToStaticMarkup(
      createElement(ImageLibrary, {
        images: {
          assets,
          root: '',
          service: { asset: async () => '' },
          renameImage: () => {},
          validateName: options.validateName,
        },
        input: createRef<HTMLInputElement>(),
        entries: libraryPictures(assets, options.targets, filter),
        filter,
        add: () => {},
        report: () => {},
      }),
    );
  const native = gallery('.typ');
  assert.match(native, /预览图片 流程图/);
  assert.match(native, /图片设置 流程图/);
  assert.match(native, /Typst/);
  assert.match(native, /draggable="true"/);
  assert.match(native, /src="data:image\/png;base64,QUFB"/);
  assert.doesNotMatch(native, /正文尚未使用|fig-workflow|workflowPng/);
  assert.match(gallery('.png'), /正文尚未使用/);
  assert.match(gallery('.png'), /PNG/);
});

test('empty resource lists distinguish an empty search from an unused manuscript section', () => {
  const message = (filter: string, manuscript = false) =>
    renderToStaticMarkup(createElement(ResourceEmpty, { page: '代码', filter, manuscript }));
  assert.match(message('  '), /暂无代码/);
  assert.match(message('', true), /拖到编辑区/);
  assert.match(message('检索'), /未找到匹配的代码/);
  assert.match(message('检索', true), /正文中没有匹配项/);
});

test('citation rows retain their own usage warning after searching', () => {
  const paper = manuscript('引用 @cited。');
  paper.bib = '@book{cited,title={一},year=2025}\n@book{unused,title={二},year=2026,publisher={出版社}}';
  const entries = targets(paper).filter((t) => t.kind === 'bib');
  assert.equal(entries.length, 2);
  const issues = checkBibFields(paper.bib, { book: { enabled: true, required: ['publisher'] } });
  const list = (key: string) =>
    renderToStaticMarkup(
      createElement(CitationList, {
        entries: entries.filter((t) => t.key === key),
        usedKeys: new Set(['cited']),
        missing: new Map(issues.map((i) => [i.key, i])),
        openSource: () => {},
        remove: () => {},
        view: () => {},
      }),
    );
  assert.match(list('cited'), /查看文献详情/);
  assert.match(list('cited'), /draggable="true"/);
  assert.doesNotMatch(list('cited'), /正文尚未引用/);
  assert.match(list('unused'), /正文尚未引用/);
  assert.match(list('cited'), /缺少出版者/);
  assert.doesNotMatch(list('unused'), /缺少出版者/);
});
