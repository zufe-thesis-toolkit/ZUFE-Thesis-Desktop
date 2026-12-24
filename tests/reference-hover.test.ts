import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import type { Asset, Target, ThesisTable, ThesisBlock, Paper } from '../studio/src/common/protocol';
import { queryAt, referenceAt, referenceChoices, referenceText } from '../studio/src/browser/reference-hover';
import { referenceLabels } from '../studio/src/common/numbering';
import { blank, readPaper, writePaper, targets as allTargets } from '../studio/src/common/document';
import { manuscriptNames, restoreHeadingLabels, hideHeadingLabels } from '../studio/src/common/names';

const plot: Asset = { path: 'assets/流程图.png', name: '流程图', reference: 'flow' };
const chart: ThesisTable = {
  key: 'tbl-files',
  name: '文件 统计',
  rows: [
    ['年份', '数量'],
    ['2026', '92'],
  ],
};
const equation: ThesisBlock = { key: 'eq-energy', name: '质能关系', kind: 'equation', source: 'E=mc^2' };
const targets: Target[] = [
  { key: 'sec-intro', title: '引言', kind: 'section' },
  { key: 'fig-flow', title: '研究流程', kind: 'figure', assetPath: plot.path, chapterLabel: '2.1.1 方法' },
  { key: equation.key, title: equation.source, kind: 'equation', block: equation },
  { key: chart.key, title: chart.name, kind: 'table', table: chart },
  { key: 'zhang.2026', title: '张某某', kind: 'bib' },
  { key: '王甲2026', title: '王甲', kind: 'bib' },
];
const paper: Paper = {
  info: {},
  chapters: [],
  tables: [chart],
  blocks: [equation],
  imageReferences: { [plot.path]: 'flow' },
  bib: '',
};
const names = manuscriptNames(paper, targets);
const resources = { targets, assets: [plot], tables: [chart], blocks: [equation], names };
test('completion follows the typed Chinese name or section and distinguishes insertion from reference', () => {
  function find(text: string) {
    const token = queryAt(text, text.length)!;
    return referenceChoices(resources, token.text, token.blank, token.block);
  }
  assert.equal(find('见@流')[0].displayName, '流程图');
  assert.equal(find('见@流程图q').length, 0);
  assert.equal(find('见@方法')[0].displayName, '流程图');
  assert.equal(find('见@2.1.1')[0].key, 'fig-flow');
  assert.equal(find('见@张')[0].displayName, 'zhang.2026');
  assert.equal(find('见@文件')[0].displayName, '文件 统计');
  assert.equal(find('见@章节')[0].key, 'sec-intro');
  assert.equal(find('见@fig-').length, 0);
  assert.equal(find('@流程图')[0].insert, undefined);
  assert.ok(find('{@').every((t) => t.insert));
  assert.deepEqual(
    find('{@文').map((t) => t.key),
    ['tbl-files'],
  );
  assert.equal(find('见@质能')[0].insert, undefined);
  assert.equal(find('见@质能')[0].title, 'E=mc^2');
  for (const input of ['见 @文件 ', '见 @引言。', '\\@test', '`@test`', '$@test$', 'https://example.org/@'])
    assert.equal(queryAt(input, input.length), undefined);
});

test('braces alone control placement, while BibTeX and prose keep plain references', () => {
  assert.equal(referenceText(chart.name, true, '正文', '继续'), '\n\n{@文件 统计}\n\n');
  assert.equal(referenceText(chart.name, false, '见', '中的内容'), ' @文件 统计');
  assert.equal(referenceText('zhang.2026', false, '[', ']'), '@zhang.2026');
  assert.equal(referenceText('引言', false, '如 ', 'above'), '@引言 ');
  assert.equal(names.display('@fig-flow\n{@fig-flow}\n@tbl-files'), '@流程图\n{@流程图}\n@文件 统计');
  assert.equal(names.encode('@流程图\n{@流程图}\n@文件 统计'), '@fig-flow\n{@fig-flow}\n@tbl-files');
});

test('hover is confined to the human-readable name including spaces and brace boundaries', () => {
  const line = '取值见 @质能关系所示。另见 @引言。';
  const at = (token: string) => referenceAt(line, line.indexOf(token), resources)?.item;
  assert.equal(at('@质能关系')?.title, 'E=mc^2');
  assert.equal(at('系所示')?.title, 'E=mc^2');
  assert.equal(at('所示'), undefined);
  assert.equal(at('@引言')?.title, '引言');
  assert.equal(at('。'), undefined);
  assert.equal(referenceAt('[@zhang.2026; @王甲2026]', 8, resources)?.item.title, '张某某');
  assert.equal(referenceAt('@王甲2026的论文', 3, resources)?.item.title, '王甲');
  assert.equal(referenceAt('{@流程图}', 0, resources)?.asset, plot);
  assert.equal(referenceAt('@流程图', 2, resources)?.item.chapterLabel, '2.1.1 方法');
  assert.equal(referenceAt('{@文件 统计}', 7, resources)?.table, chart);
  assert.equal(referenceAt('@流程图', 3, { ...resources, targets: [] })?.asset, plot);
});

test('names round-trip without rewriting references inside examples, emails, math and bibliography', () => {
  const native = '正文 @fig-flow所示，@sec-intro 与 @eq-energy，[@zhang.2026; @王甲2026]。';
  const visible = '正文 @流程图所示，@引言 与 @质能关系，[@zhang.2026; @王甲2026]。';
  assert.equal(names.display(native), visible);
  assert.equal(names.encode(visible), native);
  for (const line of ['\\@流程图', '`@流程图`', 'https://example.org/@流程图', 'a@zhang.2026.com', '$@流程图$']) {
    assert.equal(referenceAt(line, line.indexOf('@'), resources), undefined, line);
    assert.equal(names.encode(line), line);
  }
  const literal = '```text\n@引言\n```\n\n$$\n@流程图\n$$';
  assert.equal(names.encode(literal), literal);
  assert.equal(names.display('@fig-flowing'), '@fig-flowing');
});
test('duplicate names do not shadow citations and heading labels survive edits', () => {
  const other = manuscriptNames(paper, [
    ...targets,
    { kind: 'section', key: 'sec-extra', title: '流程图' },
    { kind: 'section', key: 'sec-reader', title: '王甲2026' },
  ]);
  assert.equal(other.display('@sec-extra 和 @sec-reader'), '@流程图（2） 和 @王甲2026（2）');
  assert.equal(other.encode('@流程图（2） 和 @王甲2026（2）'), '@sec-extra 和 @sec-reader');
  assert.ok(other.validateName('引言', 'fig-flow'));
  assert.equal(other.validateName('流程图', 'fig-flow'), '');
  const original = '## 方法 {#sec-method}\n\n正文\n\n### 方案 {#sec-plan}';
  assert.equal(hideHeadingLabels(original), '## 方法\n\n正文\n\n### 方案');
  assert.equal(restoreHeadingLabels(original, '## 方法\n\n正文\n\n### 计划'), original.replace('方案', '计划'));
  assert.equal(restoreHeadingLabels(original, '前文\n' + hideHeadingLabels(original)), '前文\n' + original);
});

test('typed placements get their own paragraph without affecting references or literal braces', () => {
  assert.equal(names.encodeManuscript('之前{@流程图}之后'), '之前\n\n{@fig-flow}\n\n之后');
  assert.equal(names.encodeManuscript('请见 @流程图。'), '请见 @fig-flow。');
  assert.equal(names.encodeManuscript('`{@流程图}` 和 `@引言`'), '`{@流程图}` 和 `@引言`');
  assert.equal(names.encodeManuscript('示例\n\n{@文件 统计}\n\n@文件 统计'), '示例\n\n{@tbl-files}\n\n@tbl-files');
});

test('a short resource name cannot swallow adjacent prose matching a longer name', () => {
  const names = manuscriptNames(paper, [
    { kind: 'section', key: 'sec-a', title: '模型' },
    { kind: 'section', key: 'sec-b', title: '模型结果' },
  ]);
  const native = '根据 @sec-a结果，另见 @sec-b。引用 @sec-a。';
  assert.equal(names.display(native), '根据 @模型（1）结果，另见 @模型结果。引用 @模型。');
  assert.equal(names.encodeManuscript(names.display(native)), native);
});

test('a referenced subsection keeps its hidden identifier on rename before first save', () => {
  const before = '## 研究方法\n\n见 @sec-auto。';
  const after = '## 调查方法\n\n见 @sec-auto。';
  const next = restoreHeadingLabels(before, after, [
    { kind: 'section', line: 1, key: 'sec-auto', title: '研究方法' },
  ]);
  assert.equal(next, after.replace('调查方法', '调查方法 {#sec-auto}'));
  assert.equal(hideHeadingLabels(next), after);
});

test('identical subsection titles keep distinct labels when other paragraphs change', () => {
  const source = '## 小结\n\n甲。\n\n## 小结 {#sec-second}\n\n乙。\n\n## 小结\n\n丙。';
  const visible = hideHeadingLabels(source);
  assert.equal(restoreHeadingLabels(source, visible + '新句。'), source + '新句。');
  assert.equal(
    restoreHeadingLabels(source, visible.replace('## 小结', '## 讨论')),
    source.replace('## 小结', '## 讨论'),
  );
  assert.equal(restoreHeadingLabels(source, '新行。\n' + visible), '新行。\n' + source);
  const added = '## 小结\n\n插入。\n\n';
  assert.equal(
    restoreHeadingLabels(source, added + visible, [], {
      startLineNumber: 1,
      endLineNumber: 1,
      endColumn: 1,
    }),
    added + source,
  );
  const second = '## 小结\n\n乙。\n\n';
  assert.equal(
    restoreHeadingLabels(source, visible.replace(second, ''), [], {
      startLineNumber: 5,
      endLineNumber: 9,
      endColumn: 1,
    }),
    visible.replace(second, ''),
  );
  const moved = '## 乙\n\n## 甲';
  assert.equal(
    restoreHeadingLabels('## 甲 {#sec-a}\n\n## 乙 {#sec-b}', moved),
    '## 乙 {#sec-b}\n\n## 甲 {#sec-a}',
  );
});

test('editing the third identical title keeps cross-chapter citations stable before and after a save', () => {
  const p = readPaper(blank({}));
  const c = p.chapters.find((t) => t.kind === 'body')!;
  const other = p.chapters.find((t) => t.kind === 'conclusion')!;
  c.text = '## 小结\n\n甲。\n\n## 小结\n\n乙。\n\n## 小结\n\n丙。';
  const label = allTargets(p).find((t) => t.line === 9 && t.title === '小结')!.key;
  other.text = '参见 @' + label + '。';
  const names = manuscriptNames(p);
  assert.equal(names.display(other.text), '参见 @小结（3）。');
  c.text = restoreHeadingLabels(c.text, c.text + '\n\n更新。', names.referencedHeadings(c.id));
  for (const text of [
    hideHeadingLabels(c.text),
    hideHeadingLabels(c.text).replace('## 小结\n\n丙', '## 改名\n\n丙'),
  ]) {
    c.text = restoreHeadingLabels(c.text, text);
    const written = writePaper(p);
    assert.deepEqual(written.issues, []);
    const reopened = readPaper(written.files);
    const kept = allTargets(reopened).filter((t) => t.key === label);
    assert.equal(kept.length, 1);
    assert.equal(kept[0].line, 9);
    assert.equal(kept[0].title, text.includes('改名') ? '改名' : '小结');
    assert.deepEqual(writePaper(reopened).files, written.files);
  }
});

test('a deleted cited heading is reported rather than silently pointing at an uncited twin', () => {
  const p = readPaper(blank({}));
  const c = p.chapters.find((t) => t.kind === 'body')!;
  c.text = '## 结果\n\n甲。\n\n## 结果\n\n乙。\n\n## 结果\n\n丙。';
  const label = allTargets(p).find((t) => t.line === 5 && t.title === '结果')!.key;
  c.text += '\n\n见 @' + label + '。';
  c.text = restoreHeadingLabels(
    c.text,
    c.text.replace('## 结果\n\n乙。\n\n', ''),
    manuscriptNames(p).referencedHeadings(c.id),
    {
      startLineNumber: 5,
      endLineNumber: 9,
      endColumn: 1,
    },
  );
  assert.ok(!allTargets(p).some((t) => t.key === label));
  assert.ok(writePaper(p).issues.some((i) => i.message.includes(label)));
});

test('many repeated titles skip existing label and display suffixes without changing their spelling', () => {
  const p = readPaper(blank({}));
  const c = p.chapters.find((t) => t.kind === 'body')!;
  c.text = '  ## 观察';
  const base = allTargets(p).find((t) => t.title === '观察')!.key;
  c.text = '## 保留 {#' + base + '-2}\n\n## 观察（2）\n\n' + '  ## 观察\n\n'.repeat(3200);
  const all = allTargets(p);
  const names = manuscriptNames(p, all);
  const duplicates = all.filter((t) => t.title === '观察');
  assert.equal(duplicates.length, 3200);
  assert.equal(referenceLabels(p, duplicates).at(-1)?.title, '1.3202 观察');
  assert.equal(duplicates[0].key, base);
  assert.equal(duplicates[1].key, base + '-3');
  assert.equal(names.displayName(duplicates[1].key), '观察（3）');
  assert.equal(duplicates.at(-1)!.key, base + '-3201');
  const raw = '见 @' + base + '-3201。';
  assert.equal(names.display(raw), '见 @观察（3201）。');
  assert.equal(names.encode(names.display(raw)), raw);
  const labeled = restoreHeadingLabels(c.text, c.text, [duplicates[1]]);
  assert.ok(labeled.includes('  ## 观察 {#' + base + '-3}'));
});
