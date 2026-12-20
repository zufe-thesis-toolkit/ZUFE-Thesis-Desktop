import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blank, newChapter, readPaper, renameEquation, targets, writePaper } from '../studio/src/common/document';
import type { Paper } from '../studio/src/common/protocol';
const body = (p: Paper) => p.chapters.find((c) => c.kind === 'body')!;
const formulas = (p: Paper) => targets(p).filter((t) => t.kind === 'equation');
function save(p: Paper) {
  const { files, issues } = writePaper(p);
  assert.deepEqual(issues, []);
  return files;
}

test('automatic equation names are stable and renaming one updates displayed, detached and caption references', () => {
  const p = readPaper(blank({}));
  body(p).text = '$$\nx^2\n$$';
  const first = formulas(p)[0];
  assert.match(first.key, /^eq-[A-Za-z][A-Za-z0-9_-]*$/);
  const hidden = newChapter('草稿', 'body', true);
  hidden.text = '见 @' + first.key + '。';
  p.chapters.push(hidden);
  body(p).text =
    '$$y$$\n\n' +
    body(p).text +
    '\n\n见 @' +
    first.key +
    '所示。\n\n![取自 @' +
    first.key +
    '。](assets/image.svg){#fig-chart}';
  const changed = renameEquation(p, first, 'eq-New_3');
  assert.ok(body(changed).text.includes('$$\nx^2\n$$ {#eq-New_3}'));
  assert.ok(body(changed).text.includes('见 @eq-New_3所示。'));
  assert.equal(changed.chapters.at(-1)?.text, '见 @eq-New_3。');
  const reopened = readPaper(save(changed));
  assert.equal(formulas(reopened)[1].key, 'eq-New_3');
  assert.equal(targets(reopened).find((t) => t.kind === 'figure')?.title, '取自 @eq-New_3。');
  const again = renameEquation(reopened, formulas(reopened)[1], 'eq-new');
  assert.equal(targets(again).find((t) => t.kind === 'figure')?.title, '取自 @eq-new。');
  assert.deepEqual(save(readPaper(save(again))), save(again));
});

test('renaming skips code, math, escaped references, longer names, links and email addresses', () => {
  const p = readPaper(blank({}));
  const literal = [
    '`@eq-1` 或 \\@eq-1。邮箱 user@eq-1.com 与 https://example.org/@eq-1。',
    '```text\n@eq-1\n```',
    '$@eq-1$',
    '$$\n@eq-1\n$$',
    '见 @eq-1abc、 @eq-1.more、 @eq-1-extra。',
  ].join('\n\n');
  body(p).text = '$$x$$ {#eq-1}\n\n见 @eq-1。\n\n' + literal;
  const q = renameEquation(p, formulas(p)[0], 'eq-sum');
  assert.equal(body(q).text, '$$x$$ {#eq-sum}\n\n见 @eq-sum。\n\n' + literal);
});

test('legacy numeric keys remain accepted while new invalid or duplicate names never overwrite content', () => {
  const p = readPaper(blank({}));
  body(p).text = '$$x$$ {#eq-123}\n\n$$y$$ {#eq-other}';
  const first = formulas(p)[0];
  assert.equal(renameEquation(p, first, first.key), p);
  for (const key of ['eq-123new', 'eq-OTHER', 'eq-汉字', 'tbl-x', 'eq-'])
    assert.throws(() => renameEquation(p, first, key));
  assert.equal(body(p).text, '$$x$$ {#eq-123}\n\n$$y$$ {#eq-other}');
  assert.deepEqual(save(readPaper(save(p))), save(p));
});

test('native displays without labels retain their bytes until actually cited or renamed', () => {
  const files = blank({});
  files['article/introduction.typ'] = '= 引言\n\n$ x^2 $\n';
  const p = readPaper(files);
  assert.deepEqual(save(p), files);
  assert.ok(
    save(renameEquation(p, formulas(p)[0], 'eq-square'))['article/introduction.typ'].includes('<eq-square>'),
  );
});
