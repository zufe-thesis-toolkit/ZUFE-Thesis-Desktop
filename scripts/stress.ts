/** Repeatable in-memory stress tests. No working paper or real profile is opened. */
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import {
  blank,
  readPaper,
  writePaper,
  writeInfo,
  visibleChapters,
  foldBlocks,
  renameImage,
  upsertTable,
  upsertBlock,
  setFigureCaption,
  setTableCaption,
  setBlockCaption,
  targets,
} from '../studio/src/common/document';
import { writingIssues } from '../studio/src/common/writing-checks';
import { manuscriptNames } from '../studio/src/common/names';
import { parseTableRows, checkedTable } from '../studio/src/common/tables';
import { bibEntries, mergeBib } from '../studio/src/common/bibliography';
import { single, openTab, closeTab, moveTab, split } from '../studio/src/browser/groups';
import {
  selectionArea,
  mergeCells,
  splitCells,
  setDiagonal,
  resizeSheet,
  sheetFor,
  alignCells,
  pasteCells,
} from '../studio/src/browser/table-grid';

const seed = Number(process.argv[2] ?? 24122026);
const rounds = Number(process.argv[3] ?? 10000);
if (!Number.isSafeInteger(seed) || seed < 1 || seed > 0xffffffff || !Number.isSafeInteger(rounds) || rounds < 1)
  throw new Error('Expected a positive 32-bit seed and a positive round count.');
let state = seed;
const n = (limit: number) => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return Math.floor(((state >>> 0) / 4294967296) * limit);
};
const pick = <T>(values: readonly T[]) => values[n(values.length)];
const atoms = [
  '甲',
  '乙',
  '𠀀',
  '，',
  '🌤️',
  '【',
  '【@a】',
  'e\u0301',
  '\u00a0',
  '页',
  '12',
  '\u200b',
  '_',
  '\t',
  '\n',
  '\n\n',
  '  ',
  '#',
  '## ',
  '**',
  '~',
  '^',
  '`',
  '```',
  '@',
  '[',
  ']',
  '//',
  '\\',
  '-',
  '…',
  '|',
  '(',
  ')',
  '@a',
  '@b',
  '{@图}',
  '$$',
  '$',
  '<',
  '>',
  '\\frac',
  '{',
  '}',
  '：',
  ';',
  ':',
  '；',
  '\u2028',
  '"',
  '，',
  '。',
  ',',
  '@sec-introduction',
  'https://example.org',
  '[^1]',
  '~2~',
];
const snippets = [
  '## 数据分析\n\n### 观察时段',
  '1. 甲\n2. 乙',
  '**很重要**，*斜体*。',
  'H~2~O 和 m^2^。',
  '参考 [@a; @b]。',
  '{@图片}',
  '$$a+b=c$$',
  '行内 $\\frac{x}{y}$ 公式',
  '```python\nprint("你好")\n```',
  '| 日期 | 人数 |\n| --- | --- |\n| 一 | 23 |',
  '变量 `counts`。^[示例]',
  '[@a; @b]',
  '### ',
  '@book{a, title={甲},year=2021}',
  '日期,人数\n一,1\n二,2\n',
];
function mutate() {
  let text = pick(snippets);
  for (let i = 1 + n(17); i; i--) {
    const at = n(text.length + 1);
    const length = n(4);
    const value = pick([pick(atoms), pick(atoms), text.slice(at, at + length), '', pick(snippets)]);
    text = text.slice(0, at) + value + text.slice(at + length);
  }
  return text;
}
let errors = 0;
function run(name: string, count: number, check: (iteration: number) => void) {
  const start = performance.now();
  let failed = 0;
  for (let i = 0; i < count; i++) {
    const before = state >>> 0;
    try {
      check(i);
    } catch (err) {
      failed++;
      if (failed <= 3)
        console.error({ name, seed, i, before }, String((err as Error)?.stack ?? err).slice(0, 760));
    }
  }
  console.log(JSON.stringify({ name, seed, count, failed, ms: Math.round(performance.now() - start) }));
  errors += failed;
}
function acceptsOrExplains<T>(action: () => T, expected: RegExp) {
  try {
    return action();
  } catch (err) {
    if (!(err instanceof Error) || err.constructor !== Error || !expected.test(err.message)) throw err;
  }
}
const pages = ['引言', '方法', '结论', '致谢', '摘要', 'references.bib', '引言2'];
let editors = single();
run('tabs', rounds * 8, (i) => {
  if (i % 137 === 0) editors = single();
  const prev = JSON.stringify(editors);
  const index = () => (n(9) ? n(editors.groups.length) : n(4) - 1);
  const from = index(),
    to = index();
  const source = editors.groups[from]?.tabs ?? [];
  const id = source.length && n(2) ? pick(source) : pick(pages);
  const next = pick([
    () => openTab(editors, pick(pages), from),
    () => closeTab(editors, id, from),
    () => split(editors, from),
    () => moveTab(editors, id, from, to, pick(pages)),
    () => moveTab(editors, id, from, to),
  ])();
  assert.equal(JSON.stringify(editors), prev);
  editors = next;
  assert.ok(editors.groups.length <= 2 && editors.groups[editors.focus]);
  for (const group of editors.groups) {
    assert.equal(new Set(group.tabs).size, group.tabs.length);
    assert.ok(
      group.tabs.includes(group.active) || (!group.active && !group.tabs.length && editors.groups.length === 1),
    );
  }
});
const initial = () =>
  sheetFor([
    ['时间', '读者', '人次'],
    ['周一', '甲', '3'],
    ['周二', '乙', '5'],
  ]);
let grid = initial();
run('sheet', rounds * 4, (i) => {
  if (i % 101 === 0) grid = initial();
  const snapshot = JSON.stringify(grid);
  const cell = () => ({ row: n(grid.rows.length), column: n(grid.rows[0].length) });
  const a = cell(),
    b = cell();
  const box = selectionArea(grid.cells, a, b);
  const at = { row: box.top, column: box.left };
  const axis = pick(['row', 'column'] as const);
  const next = pick([
    () => mergeCells(grid, box),
    () => splitCells(grid, box),
    () => setDiagonal(grid, at, pick(['up', 'down', undefined] as const), '人次'),
    () => resizeSheet(grid, a, axis, !!n(2)),
    () => resizeSheet(grid, b, axis, !!n(2)),
    () => alignCells(grid, box, pick(['left', 'center', 'right'] as const)),
    () =>
      acceptsOrExplains(
        () =>
          pasteCells(grid, a, [
            ['零', '2'],
            ['33', '尾'],
          ]),
        /^粘贴区域包含/,
      ) ?? grid,
  ])();
  assert.equal(JSON.stringify(grid), snapshot);
  checkedTable({ ...next, key: 'tbl-test', name: '测试表' });
  grid = next;
});
run('pasted tables and bibliography', rounds, (i) => {
  const text = mutate();
  const table = acceptsOrExplains(() => parseTableRows(text), /表格|粘贴|引号|数据/);
  if (table) assert.ok(table.every((row) => row.length === table[0].length));
  const entries = bibEntries(text);
  for (const entry of entries) assert.ok(entry.start >= 0 && entry.end <= text.length && entry.end > entry.start);
  acceptsOrExplains(() => mergeBib('@misc{a,title={模拟资料}}', text), /文献|BibTeX|引用|缺少|括号|格式|第|键/);
});
const files = blank({ title: '测试文章', author: '示例' });
files['references.bib'] = '@book{a,title={入馆记录},author={张三},year={2000}}\n@misc{b,title={三天},year={2001}}';
let saved = 0;
run('manuscript', rounds, (i) => {
  const text = mutate();
  let paper = readPaper(files);
  const body = paper.chapters.find((c) => c.kind === 'body')!;
  const names = manuscriptNames(paper);
  body.text = names.encodeManuscript(text);
  if (i % 2 === 0) paper = foldBlocks(paper, body.id);
  const previous = paper.chapters.map((c) => c.text);
  const written = writePaper(paper, true);
  const issues = writingIssues(paper, written.references, written.issues);
  assert.deepEqual(
    paper.chapters.map((c) => c.text),
    previous,
  );
  for (const item of issues) {
    assert.ok(item.message);
    if (item.line !== undefined) assert.ok(Number.isSafeInteger(item.line) && item.line > 0);
  }
  if (issues.some((issue) => issue.severity === 'error')) return;
  const again = readPaper(written.files);
  assert.equal(again.info.title, '测试文章');
  assert.equal(again.bib, paper.bib);
  assert.ok(again.chapters.some((c) => c.id === body.id));
  const resaved = writePaper(again, false);
  assert.equal(resaved.files[body.path], written.files[body.path], JSON.stringify(text));
  saved++;
});
console.log(JSON.stringify({ seed, saved }));
let original = { ...files };
const ack = 'article/acknowledgements.typ';
run('switch paper types', Math.ceil(rounds / 5), (i) => {
  if (i % 12 === 0) {
    const paper = readPaper(files);
    paper.chapters.find((c) => c.kind === 'acknowledgements')!.text = '原文 ' + i + '。资料 [@a]。';
    original = writePaper(paper, true).files;
  }
  const degree = pick(['bachelor', 'master', 'doctor']);
  const style = degree === 'bachelor' ? n(3) : 0;
  const anonymous = !!n(2);
  const info = { ...readPaper(original).info, degree, anonymous, 'report-style': style };
  const reopened = readPaper({ ...original, 'index.typ': writeInfo(original, info) });
  assert.equal(
    visibleChapters(reopened).some((c) => c.kind === 'acknowledgements'),
    !style && !anonymous,
  );
  assert.equal(
    reopened.chapters.find((c) => c.kind === 'acknowledgements')!.text,
    '原文 ' + (i - (i % 12)) + '。资料 [@a]。',
  );
  const written = writePaper(reopened, true);
  assert.equal(written.files[ack], original[ack]);
  original = written.files;
});

const names = [
  '数据',
  '数据对照',
  'STEM-01',
  'β值',
  '调查 1',
  'AB.C',
  'A+B',
  '图（甲）',
  '比例%',
  '研究_对象',
  '答卷[初稿]',
  '行列 #1',
  '2026',
  '𠀀',
  'C++',
  '上册、下册',
  '支出与(收入)',
  '4:3',
];
run('named resources', Math.ceil(rounds / 35), (i) => {
  const image = '插图' + pick(names);
  const table = '表格' + pick(names);
  const equation = '公式' + pick(names);
  const code = '代码' + pick(names);
  const caption = '标题 ' + pick(names);
  const asset = { name: image, path: 'assets/' + image + '.svg', reference: 'diagram' };
  let p = readPaper(files, [asset]);
  p = upsertTable(p, {
    key: 'tbl-counts',
    name: table,
    rows: [
      ['日期', '人数'],
      ['周一', String(i)],
    ],
    alignment: [
      ['left', 'center'],
      ['left', 'right'],
    ],
  });
  p = upsertBlock(p, { kind: 'equation', key: 'eq-total', name: equation, source: 'x+' + i });
  p = upsertBlock(p, {
    kind: 'code',
    key: 'lst-source',
    name: code,
    source: 'print("结果' + i + '")',
    language: 'python',
  });
  const labels = [image, table, equation, code];
  const visible = labels.flatMap((label) => ['{@' + label + '}', '引用 @' + label + '。']).join('\n\n');
  const chapter = p.chapters.find((c) => c.kind === 'body')!;
  const namesBefore = manuscriptNames(p);
  chapter.text = namesBefore.encodeManuscript(visible);
  assert.equal(namesBefore.display(chapter.text), visible);
  const at = (kind: string) => targets(p).find((t) => t.kind === kind && t.chapterId === chapter.id)!;
  const width = 1 + n(100);
  p = setFigureCaption(p, at('figure'), caption, width);
  p = setTableCaption(p, at('table'), caption);
  p = setBlockCaption(p, at('code'), caption);
  const moved = { ...asset, name: '新名称' + i, path: 'assets/新名称' + i + '.svg' };
  p = renameImage(p, asset.path, moved.path);
  const written = writePaper(p, true);
  assert.deepEqual(written.issues, [], JSON.stringify({ visible, caption, issues: written.issues }).slice(0, 360));
  p = readPaper(written.files, [moved]);
  assert.equal(at('figure').width ?? 100, width);
  assert.equal(at('figure').title, caption);
  assert.equal(at('table').title, caption);
  assert.equal(at('code').caption, caption);
  assert.equal(p.tables?.[0].rows[1][1], String(i));
  const text = p.chapters.find((c) => c.id === chapter.id)!.text;
  const roundtrip = manuscriptNames(p);
  assert.equal(roundtrip.display(text).trim(), visible.replaceAll(image, moved.name));
  assert.equal(roundtrip.encodeManuscript(roundtrip.display(text)), text);
  assert.equal(writePaper(p, true).files[chapter.path], written.files[chapter.path]);
});
if (errors) process.exitCode = 1;
