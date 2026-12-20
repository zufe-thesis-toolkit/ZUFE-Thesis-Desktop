import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CitationList } from '../studio/src/browser/CitationList';
import { ImageLibrary } from '../studio/src/browser/ImageLibrary';
import { filterResources, resourceItems, resourcePayload } from '../studio/src/browser/ResourceItems';
import { blank, newChapter, readPaper, targets, withAssets } from '../studio/src/common/document';

function manuscript(text: string) {
  const paper = readPaper(blank({}));
  paper.chapters.find((c) => c.kind === 'body')!.text = text;
  return paper;
}

test('the equation library deduplicates by display mode without losing source columns or manuscript numbers', () => {
  const paper = manuscript('甲 $x$ 与 $x$ 和 $y$。\n\n$$x$$ {#eq-first}\n\n$$x$$ {#eq-next}\n\n`$ignore$`');
  const all = resourceItems(paper, targets(paper), '公式');
  const { resources, rows } = filterResources(all, '');
  assert.deepEqual(
    resources.map((item) => [item.title, !!item.inline]),
    [
      ['x', true],
      ['y', true],
      ['x', false],
    ],
  );
  assert.deepEqual(
    rows.map(({ item }) => [item.line, item.column]),
    [
      [1, 3],
      [1, 9],
      [1, 15],
      [3, undefined],
      [5, undefined],
    ],
  );
  assert.deepEqual(
    filterResources(all, 'EQ-next').rows.map(({ index }) => index),
    [5],
  );
  assert.deepEqual(resourcePayload(resources[0], true), { text: '$x$' });
  assert.deepEqual(resourcePayload(rows[3].item, false), { key: 'eq-first', image: false });
  const copy = resourcePayload(resources[2], true);
  assert.ok('text' in copy);
  assert.match(copy.text.trim(), /^\$\$\nx\n\$\$ \{#eq-/);
  assert.doesNotMatch(copy.text, /eq-first/);
});

test('table and code copies get fresh labels while manuscript entries link to existing labels', () => {
  const paper = manuscript('| 甲 | 乙 |\n| --- | --- |\n| 1 | 2 |\n: 表题 {#tbl-demo}\n\n其他内容');
  const appendix = newChapter('复现', 'appendix');
  appendix.text = '```python\nprint(1)\n```\n: 样本代码 {#lst-demo}\n\n```r\nsummary(x)\n```';
  const draft = newChapter('草稿', 'body', true);
  draft.text = '```java\nreturn;\n```\n: 草稿代码 {#lst-draft}';
  paper.chapters.push(appendix, draft);
  const active = targets(paper);
  const [table] = resourceItems(paper, active, '表格');
  const code = filterResources(resourceItems(paper, active, '代码'), '');
  assert.deepEqual(
    code.rows.map(({ item }) => item.title),
    ['样本代码', 'summary(x)'],
  );
  assert.equal(code.resources.length, 3);
  assert.deepEqual(resourcePayload(table, false), { key: 'tbl-demo', image: false });
  assert.deepEqual(resourcePayload(code.rows[0].item, false), { key: 'lst-demo', image: false });
  assert.deepEqual(resourcePayload(code.rows[1].item, false), { text: '\n\n```r\nsummary(x)\n```\n\n' });
  for (const original of [table, code.resources[0], code.resources[2]]) {
    const copy = resourcePayload(original, true);
    assert.ok('text' in copy);
    assert.ok(copy.text.includes(original.title));
    assert.match(copy.text, /\{#(?:tbl|lst)-/);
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
