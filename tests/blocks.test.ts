import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  blank,
  foldBlocks,
  inlineEquations,
  mapNativeIssue,
  migrateDraft,
  newChapter,
  readPaper,
  setBlockCaption,
  targets,
  upsertBlock,
  upsertTable,
  withAssets,
  writePaper,
} from '../studio/src/common/document';
import type { Paper, ThesisBlock } from '../studio/src/common/protocol';

const path = 'article/introduction.typ';
const catalog = 'assets/zufe-blocks.json';
const equation: ThesisBlock = { kind: 'equation', key: 'eq-example', name: '示例公式', source: 'x^2' };
const code: ThesisBlock = {
  kind: 'code',
  key: 'lst-example',
  name: '示例代码',
  source: 'print("hello")',
  language: 'python',
};
const body = (p: Paper) => p.chapters.find((c) => c.path === path)!;
const instances = (p: Paper) => targets(p).filter((t) => t.block);
function save(p: Paper) {
  const next = writePaper(p);
  assert.deepEqual(next.issues, []);
  return next.files;
}

test('only a braced standalone resource is presented; even a lone bare key remains a real reference', () => {
  let p = withAssets(readPaper(blank({})), ['assets/plot.svg']);
  p = upsertTable(p, { name: '财务数据', key: 'tbl-summary', rows: [['内容'], ['数据']] });
  p = upsertBlock(upsertBlock(p, equation), code);
  const keys = ['fig-plot', 'tbl-summary', 'eq-example', 'lst-example'];
  body(p).text = keys.flatMap((k) => ['{@' + k + '}', '@' + k]).join('\n\n');
  const saved = save(p);
  assert.match(saved[path], /#figure\(image/);
  assert.match(saved[path], /thesis-table\(columns: 1/);
  assert.match(saved[path], /\$ x\^2 \$ <eq-example>/);
  assert.ok(saved[path].includes('#code-listing('));
  for (const key of keys) {
    assert.equal(targets(p).filter((t) => t.key === key).length, 1);
    assert.ok(saved[path].includes('\n@' + key + '\n'));
    assert.ok(!saved[path].includes('{@' + key + '}'));
  }
  const q = readPaper(saved);
  assert.equal(body(q).text, body(p).text);
  assert.deepEqual(save(q), saved);
});

test('a valid typed display or fence folds without changing inline math, placeholders or raw Typst', () => {
  const p = readPaper(blank({}));
  const literal = ['行内 $x_1$ 继续使用。', '`$$x$$`', '```{=typst}\n#box[raw]\n```'];
  body(p).text = [
    ...literal,
    '$$\n\\frac{1}{2}\n$$',
    '````python\nprint("```")\n# $$hidden$$\n````\n: 测试代码 {#lst-nested}',
    '尾行。',
  ].join('\n\n');
  const q = foldBlocks(p, path);
  assert.notEqual(p, q);
  assert.equal(p.blocks?.length, 0);
  assert.equal(q.blocks?.length, 2);
  const [eq, source] = instances(q);
  assert.equal(eq.block?.source, '\\frac{1}{2}');
  assert.equal(source.block?.source, 'print("```")\n# $$hidden$$');
  assert.equal(source.caption, '测试代码');
  assert.equal(body(q).text, [...literal, '{@' + eq.key + '}', '{@lst-nested}', '尾行。'].join('\n\n'));
  assert.deepEqual(inlineEquations(body(q)), [{ line: 1, column: 4, tex: 'x_1' }]);
  assert.equal(foldBlocks(q, path), q);
  const saved = save(q);
  const reopened = readPaper(saved);
  assert.equal(body(reopened).text, body(q).text);
  assert.deepEqual(reopened.blocks, q.blocks);
  assert.deepEqual(save(reopened), saved);
});

test('debounced folding leaves incomplete, malformed and mixed-line input untouched', () => {
  for (const source of [
    '$$',
    '$$x',
    '$$x^$$',
    '$$x+$$',
    '$$x($$',
    '$$\\frac{1}$$',
    '$$\\invalidCommand{x}$$',
    '$$ $$',
    '$$x$$ 仍在输入',
    '文字 $$x$$',
    '```python\nprint(2)',
    '```\n```',
    '```not a language\nx\n```',
    '```{=typst}\n$$x$$\n```',
  ]) {
    const p = readPaper(blank({}));
    body(p).text = source;
    assert.equal(foldBlocks(p, path), p, source);
    assert.equal(body(p).text, source);
  }
});

test('native unnamed equations and code retain their bytes; editing names alone keeps source untouched', () => {
  const files = blank({});
  files[path] = '= 引言\r\n\r\n$  x^2  $\r\n\r\n```python\r\nprint(42)\r\n```\r\n';
  const p = readPaper(files);
  const [eq, listing] = instances(p);
  assert.equal(listing.block?.source, 'print(42)');
  assert.equal(listing.caption, undefined);
  assert.equal(eq.title, 'x^2');
  assert.deepEqual(save(p), files);
  const renamed = upsertBlock(p, { ...eq.block!, name: '平方' });
  const edited = save(renamed);
  assert.equal(edited[path], files[path]);
  assert.ok(edited[catalog]);
  assert.equal(readPaper(edited).blocks![0].name, '平方');
  body(p).text += '\n\n`@' + listing.key + '`';
  assert.ok(!save(p)[path].includes('code-listing'));
  body(p).text += '\n\n参考 @' + listing.key + '。';
  const cited = save(p);
  assert.ok(cited[path].includes('#code-listing('));
  assert.ok(cited[path].includes('<' + listing.key + '>'));
  assert.deepEqual(save(readPaper(cited)), cited);
});

test('duplicate instances have separate captions and anchors but share edited code and formula data', () => {
  const p = upsertBlock(upsertBlock(readPaper(blank({})), code), equation);
  const draft = newChapter('未进入正文', 'body', true);
  draft.text = '{@lst-example}';
  p.chapters.push(draft);
  body(p).text = ['{@lst-example}', '{@eq-example}', '{@lst-example}', '{@eq-example}'].join('\n\n');
  const [a, e, b, f] = instances(p);
  assert.notEqual(a.key, b.key);
  assert.notEqual(e.key, f.key);
  const renamed = setBlockCaption(setBlockCaption(p, b, '第二处'), a, '第一处');
  const changed = upsertBlock(upsertBlock(renamed, { ...code, name: '计算', source: 'print("updated")' }), {
    ...equation,
    name: '三次',
    source: 'x^3',
  });
  const saved = save(changed);
  assert.equal(saved[path].match(/print\("updated"\)/g)?.length, 2);
  assert.ok(saved[draft.path].includes('print("updated")'));
  assert.equal(saved[path].match(/x\^3/g)?.length, 2);
  const reopened = readPaper(saved);
  assert.equal(reopened.blocks?.length, 2);
  assert.deepEqual(
    instances(reopened).map((t) => t.caption),
    ['第一处', undefined, '第二处', undefined],
  );
  assert.deepEqual(
    instances(reopened).map((t) => t.key),
    [a.key, e.key, b.key, f.key],
  );
  assert.deepEqual(save(reopened), saved);
  body(reopened).text = '';
  reopened.chapters.find((c) => c.detached)!.text = '';
  const empty = readPaper(save(reopened));
  assert.equal(instances(empty).length, 0);
  assert.deepEqual(empty.blocks, reopened.blocks);
});

test('unused blocks persist, invalid data and a colliding library never overwrite native project files', () => {
  const p = readPaper(blank({}));
  const q = upsertBlock(upsertBlock(p, code), equation);
  const saved = save(q);
  assert.deepEqual(readPaper(saved).blocks, q.blocks);
  assert.equal(saved[path], save(p)[path]);
  assert.throws(() => upsertBlock(q, { ...equation, source: '\\unknown{' }));
  assert.throws(() => upsertBlock(q, { ...code, name: '' }));
  assert.throws(() => upsertBlock(q, { ...code, language: 'bad lang' }));
  const foreign = { ...blank({}), [catalog]: 'user file' };
  assert.deepEqual(save(readPaper(foreign)), foreign);
  const result = writePaper(upsertBlock(readPaper(foreign), code));
  assert.deepEqual(result.files, foreign);
  assert.ok(result.issues.some((i) => i.path === catalog));
});

test('mixed multi-line resources map errors to visible editor lines and preserve later annotations', () => {
  let p = upsertTable(readPaper(blank({})), { key: 'tbl-grid', name: '表', rows: [['首列'], ['第一行']] });
  p = withAssets(p, ['assets/plot.png']);
  body(p).text = ['{@tbl-grid}', '$$\nx^2\n$$', '{@fig-plot}', '```python\nprint(5)\n```', '段落。'].join('\n\n');
  const folded = foldBlocks(p, path);
  const saved = save(folded);
  const q = readPaper(saved);
  const got = targets(q)
    .filter((t) => t.kind !== 'section')
    .map((t) => [t.kind, t.line]);
  assert.deepEqual(got, [
    ['table', 1],
    ['equation', 3],
    ['figure', 5],
    ['code', 7],
  ]);
  const locate = (token: string) =>
    mapNativeIssue(
      q,
      {
        path,
        severity: 'error',
        message: 'test',
        line: saved[path].split('\n').findIndex((row) => row.includes(token)) + 1,
      },
      saved,
    ).line;
  assert.equal(locate('print(5)'), 7);
  assert.equal(locate('段落。'), 9);
  assert.deepEqual(save(q), saved);
});

test('draft migration braces only legacy insertions, preserves old inline references, and is idempotent', () => {
  let p = withAssets(readPaper(blank({})), ['assets/plot.png']);
  p = upsertTable(p, { key: 'tbl-grid', name: '表', rows: [['首列'], ['第一行']] });
  delete p.blocks;
  body(p).text = [
    '@tbl-grid',
    '@fig-plot',
    '参考 @fig-plot 及 @tbl-grid。',
    '$$x^2$$',
    '```text\n@tbl-grid\n```',
  ].join('\n\n');
  const q = migrateDraft(p);
  assert.ok(body(q).text.startsWith('{@tbl-grid}\n\n{@fig-plot}\n\n参考 @fig-plot 及 @tbl-grid。'));
  assert.equal(q.blocks?.length, 2);
  assert.equal(q.blocks![1].source, '@tbl-grid');
  assert.equal(migrateDraft(q), q);
  assert.equal(body(readPaper(save(q))).text, body(q).text);
});

test('a bare reference to a resource that is not in the article gives a diagnostic and cannot publish braces', () => {
  const files = blank({});
  let p = upsertBlock(upsertBlock(readPaper(files), equation), code);
  p = upsertTable(p, { name: '表格', key: 'tbl-grid', rows: [['项目'], ['内容']] });
  p = withAssets(p, ['assets/graph.svg']);
  for (const key of ['eq-example', 'lst-example', 'tbl-grid', 'fig-graph']) {
    body(p).text = '@' + key;
    const result = writePaper(p);
    assert.ok(
      result.issues.some((i) => i.message.includes('找不到 @' + key)),
      key,
    );
    assert.deepEqual(result.files, files);
  }
});

test('materializing a native project on first edit preserves source and makes the catalog portable', () => {
  const files = blank({});
  files[path] += '\n$ x^2 $ <eq-energy>\n';
  const paper = readPaper(files);
  assert.equal(paper.blocks?.[0].key, 'eq-energy');
  assert.deepEqual(writePaper(paper).files, files);
  const normalized = writePaper(paper, true).files;
  assert.equal(normalized[path], files[path]);
  assert.deepEqual(JSON.parse(normalized[catalog]).blocks, paper.blocks);
  assert.deepEqual(writePaper(readPaper(normalized), true).files, normalized);
});

test('reopening an older draft preserves the existing unused code and formula catalog', () => {
  const files = blank({});
  const saved = save(upsertBlock(upsertBlock(readPaper(files), equation), code));
  const draft = readPaper(files);
  delete draft.blocks;
  body(draft).text = '未保存的改动。\n\n$$x^3$$ {#eq-example}';
  const restored = migrateDraft(draft, saved);
  assert.equal(body(restored).text, '未保存的改动。\n\n{@eq-example}');
  const reopened = readPaper(save(restored));
  assert.deepEqual(reopened.blocks, [{ ...equation, source: 'x^3' }, code]);
});

test('identical native formulas and uncaptioned code keep distinct library names, even in a restored draft', () => {
  const files = blank({});
  const raw = '```python\nprint(42)\n```';
  files[path] = ['= 引言', '$ x $', raw, '$ x $', raw].join('\n\n') + '\n';
  let p = readPaper(files);
  assert.deepEqual(save(p), files);
  assert.equal(p.blocks?.length, 4);
  for (const [i, b] of p.blocks!.entries()) p = upsertBlock(p, { ...b, name: '资源' + (i + 1) });
  const first = save(p);
  assert.equal(first[path], files[path]);
  const [a, b, c, d] = p.blocks!.map((block) => '{@' + block.key + '}');
  for (const parts of [
    [c, d],
    [c, d, a, b],
  ]) {
    const draft = readPaper(first);
    body(draft).text = parts.join('\n\n');
    const changed = save(draft);
    assert.equal(changed[path].includes('code-listing'), false);
    assert.equal(changed[path].includes('<eq-'), false);
    const reopened = readPaper(changed);
    assert.deepEqual(reopened.blocks, p.blocks);
    assert.equal(body(reopened).text, body(draft).text);
    assert.deepEqual(save(reopened), changed);
    if (parts.length === 2) {
      const legacy = readPaper(blank({}));
      delete legacy.blocks;
      body(legacy).text = '$$x$$\n\n' + raw;
      const migrated = migrateDraft(legacy, changed);
      assert.equal(body(migrated).text, body(draft).text);
      assert.deepEqual(migrated.blocks, p.blocks);
      assert.equal(body(readPaper(save(migrated))).text, body(draft).text);
    }
  }
});

test('citing an unlabelled formula does not renumber its remaining identical neighbours', () => {
  const files = blank({});
  files[path] = '= 引言\n\n$ x $\n\n$ x $\n\n$ x $\n';
  const p = readPaper(files);
  const [first, second, third] = p.blocks!;
  body(p).text = [
    '{@' + first.key + '}',
    '{@' + third.key + '}',
    '{@' + second.key + '}',
    '参见 @' + first.key + '。',
  ].join('\n\n');
  const changed = save(p);
  assert.ok(changed[path].includes('<' + first.key + '>'));
  assert.ok(!changed[path].includes('<' + second.key + '>'));
  const reopened = readPaper(changed);
  assert.equal(body(reopened).text, body(p).text);
  assert.deepEqual(reopened.blocks, p.blocks);
  assert.deepEqual(save(reopened), changed);
});
