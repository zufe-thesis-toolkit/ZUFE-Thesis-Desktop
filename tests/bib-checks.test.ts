import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bibEntries, mergeBib, deleteBib } from '../studio/src/common/bibliography';
import {
  availableFields,
  availableTypes,
  bibTypes,
  checkBibFields,
  defaultFields,
  readBibRules,
  type BibRules,
} from '../studio/src/common/bib-checks';
import { blank, readPaper, writePaper } from '../studio/src/common/document';
import type { Issue } from '../studio/src/common/protocol';

const byType = (...types: string[]): BibRules =>
  Object.fromEntries(types.map((k) => [k, { enabled: true, required: defaultFields(k) }]));
const source = [
  '% @book{ignore, title={demo}}',
  '@string{press = "University Press"}',
  '@preamble{"\\newcommand{key}{text}"}',
  '@comment{comment @book{test, title={demo}}}',
  '  @Book(王2025, AUTHOR = {{研究组}}, Title="A {Nested, Book} title", date={2025-06}, publisher = press)',
  '@online{docs,',
  '  title = {链接与 {数据}},',
  '  url = {https://example.org/?q=foo%20bar&key=1},',
  '  urldate = {2025-07-31}}',
  '@article{paper, title = {题名}, author={Author}, journaltitle="Journal", year=2020}',
].join('\r\n');
test('the defaults match common Book, Online and Article entries without altering the original library', () => {
  const issues: Issue[] = [];
  const entries = bibEntries(source, issues);
  assert.deepEqual(issues, []);
  assert.deepEqual(
    entries.map((e) => [e.type, e.key, e.line]),
    [
      ['book', '王2025', 5],
      ['online', 'docs', 6],
      ['article', 'paper', 10],
    ],
  );
  for (const entry of entries) assert.equal(source.slice(entry.keyAt, entry.keyAt + entry.key.length), entry.key);
  assert.equal(entries[0].workTitle, 'A Nested, Book title');
  assert.deepEqual(checkBibFields(source, byType('book', 'online', 'article')), []);
  assert.equal(deleteBib(source, 'unused'), source);
  assert.equal(mergeBib('', source).added, 3);
  const files = { ...blank({}), 'references.bib': source };
  const paper = readPaper(files);
  assert.deepEqual(writePaper(paper).files, files);
});
test('required fields use the selected type only, report one error per work, and disappear when completed', () => {
  const incomplete =
    '@book{b, title={例题}, author={ }, year={}, note={publisher={伪字段}}}\n@online{w,title={网页},url="",urldate={{ }}}\n@book(c, publisher={甲出版社})';
  assert.deepEqual(checkBibFields(incomplete, {}), []);
  const rules = byType('book', 'online');
  rules.online.enabled = false;
  const problems = checkBibFields(incomplete, rules);
  assert.deepEqual(
    problems.map((p) => [p.key, p.missing, p.line, p.path, p.severity]),
    [
      ['b', ['author', 'publisher', 'year'], 1, 'references.bib', 'error'],
      ['c', ['author', 'title', 'year'], 3, 'references.bib', 'error'],
    ],
  );
  assert.match(problems[0].message, /作者.*出版者.*年份/);
  rules.online.enabled = true;
  rules.book.required = ['title'];
  assert.deepEqual(
    checkBibFields(incomplete, rules).map((p) => [p.key, p.missing]),
    [
      ['w', ['url', 'urldate']],
      ['c', ['title']],
    ],
  );
  assert.deepEqual(checkBibFields(source, rules), []);
  const p = readPaper(blank({}));
  p.bib = incomplete;
  assert.equal(writePaper(p).files['references.bib'], incomplete);
});
test('accept equivalent field spellings, concatenated values, comments and custom fields', () => {
  const bib =
    '@phdthesis{th, school={大学}, title="A" # " B", author="Li", date={2024}, address={Hangzhou}}\n@archive{a, % editor={test}\ncustom-id = {11}, title={ {{ }} }, note={year=2026, doi={fake}}}';
  const items = bibEntries(bib);
  assert.equal(items[0].workTitle, 'A B');
  const rules = readBibRules({
    phdthesis: { enabled: true, required: ['school', 'institution', 'year', 'location'] },
    archive: { enabled: true, required: ['custom-id', 'year', 'title', 'editor', 'doi'] },
  });
  assert.deepEqual(rules.phdthesis.required, ['institution', 'year', 'location']);
  assert.deepEqual(
    checkBibFields(bib, rules).map((p) => p.missing),
    [['year', 'title', 'editor', 'doi']],
  );
  assert.deepEqual(availableTypes(items, {}).slice(0, 2), [
    { type: 'phdthesis', count: 1 },
    { type: 'archive', count: 1 },
  ]);
  assert.ok(availableFields('archive', items, []).includes('custom-id'));
  assert.ok(!availableFields('phdthesis', items, []).includes('custom-id'));
});
test('invalid saved preferences do not silently add requirements', () => {
  for (const value of [
    'book',
    null,
    [],
    true,
    [1],
    { book: { required: null } },
    JSON.parse('{"__proto__":{"enabled":true,"required":["title"]}}'),
  ]) {
    assert.deepEqual(Object.keys(readBibRules(value)), []);
  }
  const r = readBibRules({ book: { enabled: 'true', required: [1, 'title', {}, 'title', '<', 'publisher'] } });
  assert.equal(r.book.enabled, false);
  assert.deepEqual(r.book.required, ['title', 'publisher']);
});
for (const [type, settings] of bibTypes)
  test('check missing, complete, and blank fields for @' + type, () => {
    const rules = byType(type);
    const line = (empty: string) =>
      '@' +
      type +
      '{work,' +
      settings.fields.map((field) => field + '={' + (field === empty ? ' \u200b' : 'example') + '}').join(',') +
      '}';
    assert.deepEqual(checkBibFields(line(''), rules), []);
    assert.deepEqual(checkBibFields('@' + type + '{work, note={content}}', rules)[0].missing, settings.fields);
    for (const key of settings.fields) assert.deepEqual(checkBibFields(line(key), rules)[0].missing, [key]);
  });
for (const [text, problem] of [
  ['@book{key, title={漏逗号} year=2026}', /逗号/],
  ['@book{key, title={逗号}， year=2026}', /逗号/],
  ['@book{key, title {无等号}}', /等号/],
  ['@article{key, title={一}, TITLE={二}}', /重复/],
  ['@book{key,\n  title=,year=2026}', /字段值/],
  ['@book{key,\n  title={漏括号}', /括号/],
  ['@book{, title={缺键}}', /引用键/],
  ['＠book{key,title={bad}}', /英文符号/],
  ['@book［key,title={bad}］', /英文符号/],
] as const)
  test('explain BibTeX mistakes before import ' + text, () => {
    const issues: Issue[] = [];
    bibEntries('\n\n' + text, issues);
    assert.equal(issues[0].path, 'references.bib');
    assert.ok(issues[0].line! >= 3);
    assert.match(issues[0].message, problem);
    assert.throws(() => mergeBib(source, text), problem);
  });

test('deduplication keeps shared string definitions for new entries', () => {
  const initial = '@book{old, title={书}}';
  const incoming = '@string{org="研究所"}\n' + initial + '\n@report{fresh,title={报告}, institution=org}';
  const { bib, added, skipped } = mergeBib(initial, incoming);
  assert.equal(added, 1);
  assert.equal(skipped, 1);
  assert.ok(bib.includes('@string{org="研究所"}'));
  assert.deepEqual(
    bibEntries(bib).map((e) => e.key),
    ['old', 'fresh'],
  );
  assert.equal(mergeBib(bib, incoming).bib, bib);
});
