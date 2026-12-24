import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  assignReferences,
  blank,
  imageReference,
  inlineEquations,
  newChapter,
  readPaper,
  renameImage,
  setFigureCaption,
  targets,
  unusedBibliography,
  withAssets,
  writeInfo,
  writePaper,
} from '../studio/src/common/document';
import type { Paper } from '../studio/src/common/protocol';

const intro = 'article/introduction.typ';
const file = 'assets/workflow.typ';
const body = (paper: Paper) => paper.chapters.find((c) => c.kind === 'body')!;
const figures = (paper: Paper) => targets(paper).filter((t) => t.kind === 'figure');
function save(paper: Paper) {
  const { files, issues } = writePaper(paper);
  assert.deepEqual(issues, []);
  return files;
}
function sample() {
  const files = blank({});
  files[intro] =
    '= 引言 <sec-intro>\n\n#figure(\n  include "../assets/workflow.typ", kind: image,\n  caption: [研究流程],\n) <fig-workflow>\n\n参见#ref(<fig-workflow>)所示。\n';
  return files;
}

test('an editable alias keeps native figure labels, cross-references and captions independently of the asset name', () => {
  const files = sample();
  const paper = readPaper(files);
  assert.equal(body(paper).text, '{@fig-workflow}\n\n参见 @fig-workflow所示。');
  assert.equal(figures(paper)[0].assetPath, file);
  assert.deepEqual(save(paper), files);
  const draft = setFigureCaption(paper, figures(paper)[0], '研究方法与流程');
  assert.equal(figures(paper)[0].title, '研究流程');
  assert.equal(body(draft).text, body(paper).text);
  const renamed = renameImage(JSON.parse(JSON.stringify(draft)), file, 'assets/研究 步骤.typ');
  assert.equal(body(renamed).text, '{@fig-workflow}\n\n参见 @fig-workflow所示。');
  const saved = save(renamed);
  assert.match(
    saved[intro],
    /include "\.\.\/assets\/研究 步骤\.typ", kind: image, caption: \[研究方法与流程\]\) <fig-workflow>/,
  );
  assert.ok(saved[intro].includes('参见#ref(<fig-workflow>)所示。'));
  const reopened = readPaper(saved);
  assert.equal(body(renamed).text, body(reopened).text);
  assert.deepEqual(figures(reopened), figures(renamed));
  assert.deepEqual(save(reopened), saved);
});

test('reopening a caption preserves literal punctuation without altering Markdown or Typst', () => {
  const paper = readPaper(sample());
  for (const caption of [
    '标题 研究_对象 #1',
    '对比 #1 与 #2',
    '样本 A*',
    '约 8~9',
    '说明 **加粗** 与 *斜体*',
    '变量 $x_i$ 与 `x_1`',
    '控件 \\@demo',
  ]) {
    const draft = setFigureCaption(paper, figures(paper)[0], caption);
    const saved = save(draft);
    const reopened = readPaper(saved);
    assert.equal(figures(reopened)[0].title, caption);
    assert.deepEqual(save(reopened), saved);
  }
});

test('newly added assets can be inserted by name and disambiguated as the gallery grows', () => {
  const asset = { name: 'workflow', path: file, data: 'aGVsbG8=' };
  const picture = { name: 'workflow', path: 'assets/workflow.png' };
  const p = withAssets(readPaper(blank({})), [asset]);
  assert.ok(!JSON.stringify(p).includes(asset.data));
  body(p).text = '{@fig-workflow}\n\n参考 @fig-workflow。';
  assert.equal(figures(p)[0].key, 'fig-workflow');
  const both = withAssets(p, [asset, picture]);
  assert.equal(imageReference(file, [asset, picture]), '{@fig-workflow}');
  assert.equal(body(both).text, '{@fig-workflow}\n\n参考 @fig-workflow。');
  assert.equal(figures(both)[0].key, 'fig-workflow');
  body(both).text += '\n\n{@fig-workflowa}';
  assert.deepEqual(
    figures(both).map((t) => t.assetPath),
    [file, picture.path],
  );
  const nested = 'assets/v2/workflow.png';
  const three = withAssets(both, [asset, picture, nested]);
  assert.equal(imageReference(nested, three.imagePaths), '{@fig-workflowb}');
  assert.ok(body(three).text.endsWith('{@fig-workflowa}'));
  const named = renameImage(three, picture.path, 'assets/新 图片.png');
  const saved = save(named);
  assert.ok(saved[intro].includes('image("../assets/新 图片.png")'));
  assert.ok(saved[intro].includes('caption: [workflow]'));
  assert.ok(body(named).text.endsWith('{@fig-workflowa}'));
  assert.deepEqual(figures(named), figures(readPaper(saved)));
  assert.throws(() => renameImage(named, file, nested), /同名/);
  assert.throws(() => renameImage(named, file, 'assets/../x.typ'), /文件名/);
  assert.throws(() => setFigureCaption(named, figures(named)[0], 'first\nsecond'), /单行/);
});

test('two occurrences of the same file keep independent captions and keys, even after an earlier edit', () => {
  const p = withAssets(readPaper(blank({})), [file]);
  body(p).text = '{@fig-workflow}\n\n{@fig-workflow}';
  const [one, two] = figures(p);
  assert.notEqual(one.key, two.key);
  const second = setFigureCaption(p, two, '第二次出现');
  const first = setFigureCaption(second, one, '第一次出现');
  body(first).text = '前言。\n\n' + body(first).text;
  const restored = readPaper(save(first));
  assert.deepEqual(
    figures(restored).map((t) => [t.key, t.title]),
    [
      [one.key, '第一次出现'],
      [two.key, '第二次出现'],
    ],
  );
  const next = renameImage(restored, file, 'assets/flow.typ');
  assert.deepEqual(
    figures(next).map((t) => t.assetPath),
    ['assets/flow.typ', 'assets/flow.typ'],
  );
  assert.deepEqual(figures(next), figures(readPaper(save(next))));
});

test('legacy Markdown, draft chapters and literal examples are kept separate when renaming', () => {
  const p = readPaper(blank({}));
  const code = '```text\n@workflow\n![标题](assets/workflow.typ){#fig-demo}\n```';
  body(p).text = '![标题](assets/workflow.typ){#fig-demo}\n\n' + code;
  const draft = newChapter('草稿', 'body', true);
  draft.text = '![附件](assets/workflow.typ){#fig-alt}';
  p.chapters.push(draft);
  const reopened = readPaper(save(p));
  const alias = '{@' + reopened.blocks![0].key + '}';
  assert.equal(reopened.blocks![0].source, code.split('\n').slice(1, -1).join('\n'));
  assert.equal(body(reopened).text, '{@fig-demo}\n\n' + alias);
  const named = renameImage(reopened, file, 'assets/final.typ');
  assert.equal(body(named).text, '{@fig-demo}\n\n' + alias);
  assert.equal(named.chapters.find((c) => c.detached)?.text, '{@fig-demo}');
  const restored = readPaper(save(named));
  assert.equal(body(restored).text, '{@fig-demo}\n\n' + alias);
  assert.equal(restored.chapters.find((c) => c.detached)?.text, '{@fig-demo}');
  assert.deepEqual(
    figures(restored).map((t) => t.key),
    ['fig-demo'],
  );
});

const bib = ['a', 'b', 'c', 'uncited'].map((key) => '@book{' + key + ',title={Title},year={2026}}').join('\n');

test('missing space before a reference is diagnosed on its line and cancels publication', () => {
  const files = blank({});
  files['references.bib'] = bib;
  const p = readPaper(files);
  for (const text of ['中文@a。', 'abc@a', '@a@b', '[@a;@b]', '@a;@b', '@a，@b', '@a、@b']) {
    body(p).text = '正文。\n\n' + text;
    const result = writePaper(p);
    assert.ok(
      result.issues.some((i) => i.line === 3 && i.message.includes('空格')),
      text,
    );
    assert.deepEqual(result.files, files);
  }
});

test('punctuation, contacts, code and footnotes are parsed independently; usage is scoped to visible chapters', () => {
  const files = blank({ anonymous: true });
  files['references.bib'] = bib;
  const p = readPaper(files);
  body(p).text = [
    '甲（@a），乙 [@a; @b]。[^note]',
    '按 @a所述，@b另有说明。邮箱 a@example.org，@a提供了联系方式。',
    '姓名 a@example.org 与 https://example.org/@uncited，示例 \\@uncited 或 `@uncited`。',
    '```python\n# @uncited\n```',
    '[^note]: 详见 @c。',
  ].join('\n\n');
  const hidden = newChapter('草稿', 'body', true);
  hidden.text = '参考 @uncited。';
  p.chapters.push(hidden);
  p.chapters.find((c) => c.kind === 'acknowledgements')!.text = '感谢 @uncited。';
  const saved = save(p);
  const reopened = readPaper(saved);
  assert.deepEqual(
    unusedBibliography(p).map((t) => t.key),
    ['uncited'],
  );
  assert.deepEqual(
    unusedBibliography(reopened).map((t) => t.key),
    ['uncited'],
  );
  assert.deepEqual(save(reopened), saved);
  reopened.info.anonymous = false;
  assert.deepEqual(unusedBibliography(reopened), []);
});

test('the inline formula list skips literal dollars, code and display equations', () => {
  const p = readPaper(blank({}));
  const c = body(p);
  c.text = ['甲 $x$ 与 $TeX$', '`$ignore$` 与 \\$1', '$$', 'x=$a$', '$$', '```', ' $x$', '```', ' $y$'].join('\n');
  assert.deepEqual(inlineEquations(c), [
    { line: 1, column: 3, tex: 'x' },
    { line: 1, column: 9, tex: 'TeX' },
    { line: 9, column: 2, tex: 'y' },
  ]);
});

test('metadata-only edits keep all other bytes, even with duplicate or dynamic chapter includes', () => {
  const index = [
    '#import ".zufe/lib.typ": thesis',
    '#show: thesis.with(info: (title: "旧题", author: get-name(),))',
    '#include "article/multi.typ" // keep',
    '#include "article/multi.typ"',
    '#include path',
    '',
  ].join('\r\n');
  const files = { 'index.typ': index, 'article/multi.typ': '= 第一章\n\n正文@missing\n\n= 第二章\n' };
  const info = { title: '新题' };
  assert.equal(writeInfo(files, info), index.replace('旧题', '新题'));
  assert.equal(writeInfo({ 'index.typ': index }, info), index.replace('旧题', '新题'));
  assert.throws(() => writeInfo(files, { title: '  ' }), /中文题目/);
  assert.throws(() => writeInfo(files, { ...info, author: '甲' }), /无法安全修改/);
  assert.throws(() => writeInfo(files, { ...info, typo: '甲' }), /无法安全修改/);
  assert.equal(files['index.typ'], index);
});

test('native citations are counted in custom Typst, literal examples and escapes stay literal', () => {
  const files = blank({});
  files['references.bib'] = bib;
  files[intro] =
    '= 引言 <sec-intro>\n\n#box[参考 @a 和 #cite(<b>)，示例 `@uncited`。] // @uncited\n\nabc\\@uncited 以及 a-b\\@example.org。\n';
  const p = readPaper(files);
  assert.deepEqual(
    unusedBibliography(p).map((t) => t.key),
    ['c', 'uncited'],
  );
  assert.deepEqual(save(p), files);
  body(p).text += '\n\n见 @c。';
  const next = readPaper(save(p));
  assert.deepEqual(
    unusedBibliography(next).map((t) => t.key),
    ['uncited'],
  );
  assert.deepEqual(writePaper(next).issues, []);
});

test('explicit references, legacy labels and generated alphabetic names are stable even for unused assets', () => {
  const first = { path: file, name: 'workflow', data: 'aGVsbG8=', originalPath: 'assets/old.typ' };
  const assets = [
    first,
    { path: 'assets/图1.png', name: '图1' },
    { path: 'assets/图2.jpg', name: '图2', reference: 'workflow' },
    { path: 'assets/图3.png', name: '图3', reference: 'WorkFlow' },
    { path: 'assets/图4.png', name: '图4', reference: 'invalid-1' },
    { path: 'assets/overview.png', name: 'overview' },
    ...Array.from({ length: 32 }, (_, i) => ({ path: 'assets/实验' + i + '.svg', name: '实验' + i })),
  ];
  const ids = assignReferences(assets, { 'assets/图1.png': '<fig-overview>', 'assets/图2.jpg': 'fig-legacy' });
  assert.equal(ids[1].reference, 'overview');
  assert.equal(ids[2].reference, 'workflow');
  assert.equal(ids[0].reference, 'workflowa');
  assert.deepEqual(ids[0], { ...first, reference: 'workflowa' });
  assert.ok(!Object.hasOwn(first, 'reference'));
  assert.equal(new Set(ids.map((a) => a.reference!.toLowerCase())).size, ids.length);
  assert.ok(ids.every((a) => /^[A-Za-z]+$/.test(a.reference!)));
  assert.deepEqual(assignReferences(ids), ids);
  assert.equal(imageReference('assets/图2.jpg', ids), '{@fig-workflow}');
  const p = withAssets(readPaper(blank({})), ids);
  const pending = renameImage(p, 'assets/图1.png', 'assets/新图.png', 'intro');
  assert.equal(pending.imageReferences!['assets/新图.png'], 'intro');
  assert.ok(!Object.hasOwn(pending.imageReferences!, 'assets/图1.png'));
  assert.equal(figures(pending).length, 0);
  assert.deepEqual(save(pending), save(p));
  assert.throws(() => renameImage(p, file, file, 'XX-1'), /英文字母/);
  assert.throws(() => renameImage(p, file, file, 'OVERVIEW'), /引用名/);
});

test('a reference rename updates only real references across the manuscript while preserving repeat labels', () => {
  const p = readPaper(sample());
  const c = body(p);
  const literal = [
    '`@fig-workflow` 或 \\@fig-workflow 和 https://example.org/@fig-workflow。',
    '```text\n@fig-workflow\n见 @fig-workflow。\n```',
  ].join('\n\n');
  c.text += '\n\n{@fig-workflow}\n\n' + literal;
  const [first, second] = figures(p);
  assert.equal(first.key, 'fig-workflow');
  assert.notEqual(first.key, second.key);
  c.text += '\n\n参见 @fig-workflow、 @' + second.key + '。';
  const other = newChapter('其他内容');
  other.text = '见 @fig-workflow。[^a]\n\n[^a]: 另见 @fig-workflow。';
  p.chapters.push(other);
  const revised = setFigureCaption(p, second, '重复图片');
  const renamed = renameImage(revised, file, 'assets/流程图.typ', 'process');
  const text = body(renamed).text;
  assert.equal(text.split('\n').filter((l) => l === '{@fig-process}').length, 2);
  assert.ok(text.includes('参见 @fig-process所示。'));
  assert.ok(text.includes('参见 @fig-process、 @' + second.key + '。'));
  assert.ok(text.includes(literal));
  assert.equal(renamed.chapters.at(-1)?.text, '见 @fig-process。[^a]\n\n[^a]: 另见 @fig-process。');
  assert.deepEqual(
    figures(renamed).map((t) => [t.key, t.title]),
    [
      ['fig-process', '研究流程'],
      [second.key, '重复图片'],
    ],
  );
  const saved = save(renamed);
  assert.ok(saved[intro].includes('#ref(<fig-process>)所示。'));
  assert.ok(saved[intro].includes('include "../assets/流程图.typ"'));
  const next = readPaper(saved);
  assert.equal(next.imageReferences?.['assets/流程图.typ'], 'process');
  assert.deepEqual(figures(next), figures(renamed));
  assert.deepEqual(save(next), saved);
});

test('math, markup literals and prefixes are untouched by a reference rename', () => {
  const paper = readPaper(sample());
  const literal = [
    '$x+@fig-workflow$ 与 `@fig-workflow`。',
    '$$\n@fig-workflow\n$$',
    '前缀 @fig-workflowABC 和 @fig-workflow.abc。',
    '邮箱 user@fig-workflow.com',
    '```\n@fig-workflow\n```',
  ].join('\n\n');
  body(paper).text += '\n\n' + literal;
  const renamed = renameImage(paper, file, file, 'other');
  assert.ok(body(renamed).text.endsWith(literal));
  assert.equal(figures(renamed)[0].key, 'fig-other');
});

test('withAssets synchronizes pending moves and references without modifying original data', () => {
  const files = sample();
  const p = readPaper(files, [{ path: file, name: 'workflow' }]);
  const moved = { originalPath: file, path: 'assets/图.typ', name: '图', reference: 'flow' };
  const q = withAssets(p, [moved]);
  assert.equal(body(q).text, '{@fig-flow}\n\n参见 @fig-flow所示。');
  assert.equal(figures(q)[0].key, 'fig-flow');
  assert.equal(figures(q)[0].assetPath, moved.path);
  assert.deepEqual(save(p), files);
  assert.deepEqual(save(withAssets(q, [moved])), save(q));
  const r = readPaper(save(q), [{ name: '图', path: moved.path }]);
  assert.equal(r.imageReferences?.[moved.path], 'flow');
  assert.equal(body(r).text, body(q).text);
  assert.equal(body(withAssets(r, [moved.path])).text, body(q).text);
});

test('recovering a draft using the old filename shorthand preserves its native identity and unsaved caption', () => {
  const draft = readPaper(sample());
  const c = body(draft);
  delete draft.imageReferences;
  c.text = c.text.replace(/^\{@fig-workflow\}/, '@workflow');
  c.figures![0].title = '未保存的图注';
  const recovered = withAssets(draft, [file]);
  assert.equal(body(recovered).text, '{@fig-workflow}\n\n参见 @fig-workflow所示。');
  assert.equal(figures(recovered)[0].title, '未保存的图注');
  assert.equal(figures(recovered)[0].key, 'fig-workflow');
  assert.deepEqual(figures(readPaper(save(recovered))), figures(recovered));
});

test('renaming a figure updates references in another picture caption and a code caption, never a listing body', () => {
  const p = readPaper(sample());
  const c = newChapter('补充说明');
  c.text =
    '![详见 @fig-workflow。](assets/chart.png){#fig-chart}\n\n```text\n@fig-workflow\n```\n: 另见 @fig-workflow。 {#lst-code}';
  p.chapters.push(c);
  const q = readPaper(save(p));
  const changed = renameImage(q, file, file, 'process');
  assert.equal(figures(changed)[1].title, '详见 @fig-process。');
  const listing = targets(changed).find((t) => t.key === 'lst-code')!;
  assert.equal(listing.block?.source, '@fig-workflow');
  assert.equal(listing.caption, '另见 @fig-process。');
  assert.deepEqual(figures(readPaper(save(changed))), figures(changed));
});

test('an unused asset cannot accidentally rename a bibliography citation', () => {
  const p = withAssets(readPaper(blank({})), [file]);
  p.bib = '@book{fig-workflow,title={A book},year={2026}}';
  body(p).text = '参见 [@fig-workflow]。';
  const q = renameImage(p, file, file, 'process');
  assert.equal(body(p).text, body(q).text);
  assert.deepEqual(save(p), save(q));
});

test('old native labels with non-Latin characters are still rewritten in surrounding prose', () => {
  const files = sample();
  files[intro] = files[intro].replaceAll('fig-workflow', 'fig-流程');
  const paper = readPaper(files);
  assert.deepEqual(save(paper), files);
  const renamed = renameImage(paper, file, file, 'process');
  assert.equal(body(renamed).text, '{@fig-process}\n\n参见 @fig-process所示。');
  assert.ok(!save(renamed)[intro].includes('fig-流程'));
});

test('an unlabeled native image keeps its original bytes until its alias is cited', () => {
  const files = sample();
  files[intro] = files[intro].split(' <fig-workflow>')[0] + '\n';
  const p = readPaper(files);
  assert.equal(body(p).text, '{@fig-workflow}');
  assert.equal(figures(p)[0].key, 'fig-workflow');
  assert.deepEqual(save(p), files);
  p.info.title = '新标题';
  assert.equal(save(p)[intro], files[intro]);
  p.chapters.find((c) => c.kind === 'conclusion')!.text = '见 @fig-workflow。';
  const updated = save(p);
  assert.equal(updated[intro], files[intro].trimEnd() + ' <fig-workflow>\n');
  assert.deepEqual(save(readPaper(updated)), updated);
});
