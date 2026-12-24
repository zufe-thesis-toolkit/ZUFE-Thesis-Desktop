import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import {
  blank,
  codeBlocks,
  deleteBib,
  mapNativeIssue,
  mergeBib,
  newChapter,
  newKey,
  omittedCitation,
  readPaper,
  renameImage,
  setBlockCaption,
  upsertBlock,
  setFigureCaption,
  targets,
  upsertTable,
  visibleChapters,
  writePaper,
  writeInfo,
} from '../studio/src/common/document';
import type { Chapter, Files, Paper } from '../studio/src/common/protocol';
import { writingIssues } from '../studio/src/common/writing-checks';

function get(paper: Paper, kind: Chapter['kind'] = 'body'): Chapter {
  return paper.chapters.find((c) => c.kind === kind)!;
}

function save(paper: Paper): Files {
  const { files, issues } = writePaper(paper);
  assert.deepEqual(issues, []);
  return files;
}

const intro = 'article/introduction.typ';
const bib = '@article{lin2026,\n  title = {关于 {Typst} 的研究},\n  author = "林同学",\n  year = 2026,\n}\n';

test('a detached chapter has its own file, persists across reopening and enters only by inclusion', () => {
  const files = blank({});
  const paper = readPaper(files);
  const chapter = newChapter('待整理', 'body', true);
  chapter.text = '## 拟议方案 {#sec-draft}\n\n尚未发表。';
  paper.chapters.push(chapter);
  const detached = save(paper);
  assert.equal(detached['index.typ'], files['index.typ']);
  assert.match(detached[chapter.path], /= 待整理 <sec-/);
  assert.ok(!visibleChapters(paper).includes(chapter));
  assert.ok(!targets(paper).some((t) => t.chapterId === chapter.id));
  const reopened = readPaper(detached);
  const pending = reopened.chapters.find((c) => c.id === chapter.id)!;
  assert.equal(pending.detached, true);
  assert.equal(pending.text, chapter.text);
  assert.deepEqual(save(reopened), detached);
  pending.title = '研究设计';
  pending.text += '\n\n补充内容。';
  const revised = save(reopened);
  assert.equal(revised['index.typ'], files['index.typ']);
  const next = readPaper(revised);
  const [dragged] = next.chapters.splice(
    next.chapters.findIndex((c) => c.detached),
    1,
  );
  dragged.detached = false;
  next.chapters.splice(2, 0, dragged);
  const inserted = save(next);
  assert.equal(inserted[dragged.path], revised[dragged.path]);
  assert.ok(inserted['index.typ'].indexOf(dragged.path) < inserted['index.typ'].indexOf(intro));
  const restored = readPaper(inserted);
  assert.equal(get(restored).title, '研究设计');
  assert.ok(!get(restored).detached);
  assert.ok(targets(restored).some((t) => t.key === 'sec-draft'));
  get(restored).detached = true;
  assert.deepEqual(save(restored), revised);
});

test('only explicit removals make an unrelated legacy article a managed draft', () => {
  const files: Files = {
    'index.typ':
      '#import ".zufe/lib.typ": thesis\r\n#show: thesis.with(info: (title: "论文"))\r\n#include "article/正文.typ"\r\n',
    'article/正文.typ': '= 正文 <legacy>\r\n\r\n我的文字。\r\n',
    'article/old.typ': '= 曾经的草稿\n\n外部用户文件。',
    'article/chapter-f9d2360a-abb.typ': '= 另一个文件 <custom>\n',
    'article/other.typ': '#let a = 1\n',
  };
  const old = readPaper(files);
  assert.equal(old.chapters.length, 1);
  assert.deepEqual(save(old), files);
  get(old).detached = true;
  const draft = save(old);
  assert.ok(!draft['index.typ'].includes('#include'));
  assert.ok(draft['article/正文.typ'].endsWith(files['article/正文.typ']));
  const reopened = readPaper(draft);
  assert.equal(reopened.chapters.length, 1);
  assert.equal(get(reopened).detached, true);
  assert.deepEqual(visibleChapters(reopened), []);
  get(reopened).detached = false;
  const restored = save(reopened);
  assert.ok(restored['index.typ'].includes('#include "article/正文.typ"'));
  assert.equal(get(readPaper(restored)).text, '我的文字。');
  assert.deepEqual(restored, files);
  for (const path of ['article/old.typ', 'article/other.typ', 'article/chapter-f9d2360a-abb.typ']) {
    assert.equal(restored[path], files[path]);
  }
});

test('inserting a first table while moving a legacy chapter keeps both the import and its draft state', () => {
  for (const whenDetached of [true, false]) {
    const files = blank({});
    files[intro] = '= 旧章 <legacy>\r\n\r\n原文。\r\n';
    let paper = readPaper(files);
    for (const detached of [true, false]) {
      const chapter = get(paper);
      chapter.detached = detached;
      if (detached === whenDetached) chapter.text += '\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n: 数值';
      const saved = save(paper);
      paper = readPaper(saved);
      assert.equal(!!get(paper).detached, detached);
      if (!detached || whenDetached) {
        assert.equal(saved[intro].match(/^#import "\.\.\/\.zufe\/lib\.typ": thesis-table$/gm)?.length, 1);
        assert.match(get(paper).text, /@tbl-/);
        assert.equal(paper.tables?.[0].name, '数值');
      }
      assert.deepEqual(save(paper), saved);
    }
  }
});

test('template visibility preserves hidden content and cannot remove or detach fixed sections', () => {
  const p = readPaper(blank({}));
  get(p, 'acknowledgements').text = '感谢导师。';
  p.chapters.push(newChapter('材料', 'appendix'), newChapter('草稿', 'body', true));
  const all = ['abstract-cn', 'abstract-en', 'body', 'conclusion', 'appendix', 'acknowledgements'];
  const order = p.chapters.map((c) => c.id);
  for (const degree of ['bachelor', 'master', 'doctor']) {
    for (const style of [0, 1, 2]) {
      for (const anonymous of [true, false]) {
        Object.assign(p.info, { degree, 'report-style': style, anonymous });
        const hidden = anonymous || (degree === 'bachelor' && style !== 0);
        assert.deepEqual(
          visibleChapters(p).map((c) => c.kind),
          hidden ? all.slice(0, -1) : all,
        );
        assert.deepEqual(
          p.chapters.map((c) => c.id),
          order,
        );
        const saved = save(p);
        assert.ok(saved['index.typ'].includes('article/acknowledgements.typ'));
        assert.equal(get(readPaper(saved), 'acknowledgements').text, '感谢导师。');
      }
    }
  }
  const original = save(p);
  for (const kind of ['abstract-cn', 'abstract-en', 'conclusion', 'acknowledgements'] as const) {
    for (const action of ['remove', 'detach']) {
      const changed = readPaper(original);
      if (action === 'remove') changed.chapters = changed.chapters.filter((c) => c.kind !== kind);
      else get(changed, kind).detached = true;
      const result = writePaper(changed);
      assert.ok(result.issues.some((i) => i.severity === 'error'));
      assert.deepEqual(result.files, original);
    }
  }
});

test('protected citations survive changes to the type, anonymous mode, autosave and reopening', () => {
  const paper = readPaper(blank({}));
  paper.bib = bib + '\n@book{lin, title={名字开头相同}}';
  const original = '感谢图书馆。资料 [@lin2026]。\n\n行内示例 `@lin`。\n\n```text\n@lin\n```';
  get(paper, 'acknowledgements').text = original;
  get(paper, 'conclusion').text = '结论应始终保留。';
  const files = save(paper);
  const path = get(paper, 'acknowledgements').path;
  let reopened = readPaper(files);
  for (const [degree, style, anonymous] of [
    ['bachelor', 1, false],
    ['bachelor', 2, false],
    ['master', 0, true],
    ['doctor', 0, true],
    ['bachelor', 0, false],
  ] as const) {
    const info = { ...reopened.info, degree, 'report-style': style, anonymous };
    const current = save(reopened);
    current['index.typ'] = writeInfo(current, info);
    reopened = readPaper(current);
    assert.equal(save(reopened)[path], files[path]);
    assert.equal(omittedCitation(reopened, 'lin'), undefined);
    assert.equal(omittedCitation(reopened, 'lin2026')?.kind, style || anonymous ? 'acknowledgements' : undefined);
    assert.equal(get(reopened, 'conclusion').text, '结论应始终保留。');
  }
  const baseline = readPaper(files);
  assert.equal(get(reopened, 'acknowledgements').text, get(baseline, 'acknowledgements').text);
  assert.ok(reopened.blocks?.some((block) => block.source === '@lin'));
  assert.deepEqual(reopened.blocks, baseline.blocks);
});

test('hidden parts suppress writing tips but keep a pending unsafe edit recoverable', () => {
  const p = readPaper(blank({ anonymous: true }));
  const thanks = get(p, 'acknowledgements');
  const check = () => {
    const { issues, references } = writePaper(p);
    return writingIssues(p, references, issues);
  };
  thanks.text = '##未完成的小节';
  assert.deepEqual(check(), []);
  thanks.text = '$$\\frac{1}$$';
  assert.ok(
    check().some((i) => i.severity === 'error' && i.message.includes('致谢') && i.message.includes('隐藏')),
  );
  p.info.anonymous = false;
  assert.equal(thanks.text, '$$\\frac{1}$$');
  assert.ok(check().some((i) => i.severity === 'error' && !i.message.includes('隐藏')));
});

test('omitted chapters cannot supply references or block the paper with unused reference keys', () => {
  const p = readPaper(blank({ anonymous: true }));
  const draft = newChapter('后续内容', 'body', true);
  draft.text = '## 后续工作 {#sec-draft}\n\n见 @missing。';
  p.chapters.push(draft);
  get(p, 'acknowledgements').text = '感谢 @other。';
  const saved = save(p);
  const next = readPaper(saved);
  get(next).text = '见 @sec-draft。';
  const result = writePaper(next);
  assert.equal(result.issues.length, 1);
  assert.match(result.issues[0].message, /sec-draft/);
  assert.deepEqual(result.files, saved);
  get(next).text = '';
  next.chapters = next.chapters.filter((c) => !c.detached);
  const after = save(next);
  assert.ok(!Object.hasOwn(after, draft.path));
  assert.equal(after['index.typ'], saved['index.typ']);
});

test('five manuscript types keep all literal fields and have no parallel manuscript data', () => {
  for (const [degree, mode] of [
    ['bachelor', 0],
    ['bachelor', 1],
    ['bachelor', 2],
    ['master', 0],
    ['doctor', 0],
  ] as const) {
    const info = {
      degree,
      'report-style': mode,
      title: '浙财 "数字" 与\\符号\n副行',
      'student-id': '00010',
      'abstract-title': '摘要标题',
      'keywords-cn': ['甲，乙'],
      'keywords-en': ['a', 'b'],
      toc: false,
      'toc-depth': 5,
      anonymous: true,
      provenance: false,
      'review-form': 'separate',
      date: '2026-03-14',
      'date-cn': '二〇二六年',
      'date-en': 'March 2026',
      nocite: ['@*'],
    };
    const files = blank(info);
    assert.ok(Object.keys(files).every((path) => path.endsWith('.typ') || path === 'references.bib'));
    const paper = readPaper(files);
    for (const [key, value] of Object.entries(info)) assert.deepEqual(paper.info[key], value, key);
    assert.ok(paper.chapters.every((c) => !c.text && !c.readonly));
    assert.deepEqual(save(JSON.parse(JSON.stringify(paper))), files);
  }
});

test('keywords keep only the matching empty abstract visible and never become abstract text', () => {
  const original = blank({ title: '关键词先行' });
  const paper = readPaper(original);
  paper.info['keywords-en'] = ['P'];
  const index = writeInfo(original, paper.info);
  assert.match(index, /abstract-en: \[#h\(0pt\)\]/);
  assert.doesNotMatch(index, /abstract-cn:/);
  assert.equal(save(paper)['index.typ'], index);
  const next = readPaper({ ...original, 'index.typ': index });
  next.info['keywords-cn'] = ['摘'];
  const both = save(next);
  assert.match(both['index.typ'], /abstract-cn: /);
  assert.equal(both['article/abstract.typ'], original['article/abstract.typ']);
  const editing = readPaper(both);
  assert.equal(get(editing, 'abstract-en').text, '');
  get(editing, 'abstract-en').text = 'Real abstract';
  const disk = writeInfo(both, { ...editing.info, 'keywords-en': ['Revised'] });
  assert.match(disk, /abstract-en: /);
  const real = save(editing);
  assert.doesNotMatch(real['index.typ'], /abstract-en: /);
  assert.match(real['article/abstract.typ'], /Real abstract/);
  const cleared = readPaper(real);
  get(cleared, 'abstract-en').text = '';
  cleared.info['keywords-cn'] = [];
  cleared.info['keywords-en'] = [];
  assert.deepEqual(save(cleared), original);
});

test('keyword autosave preserves custom abstract arguments, comments and line endings', () => {
  const files = blank({});
  files['index.typ'] = files['index.typ']
    .replace('thesis.with(', 'thesis.with(\n  abstract-cn: [自定义], // 保留')
    .replaceAll('\n', '\r\n');
  const withWords = writeInfo(files, { ...readPaper(files).info, 'keywords-cn': ['文'], 'keywords-en': ['Data'] });
  assert.equal(withWords.match(/abstract-cn:/g)?.length, 1);
  assert.ok(withWords.includes('abstract-cn: [自定义], // 保留'));
  assert.doesNotMatch(withWords, /(?<!\r)\n/);
  const updated = { ...files, 'index.typ': withWords };
  assert.deepEqual(save(readPaper(updated)), updated);
  assert.equal(
    writeInfo(updated, { ...readPaper(updated).info, 'keywords-cn': [], 'keywords-en': [] }),
    files['index.typ'],
  );
});

test('native round trip preserves whitespace, unrelated files, comments, and code blocks', () => {
  const files: Files = {
    'index.typ':
      '#import ".zufe/lib.typ": thesis\r\n#show: thesis.with(info: (title: "旧标题", // 保留\r\n  author: "作者",))\r\n#include "article/introduction.typ"\r\n',
    [intro]:
      '= 引言 <sec-original>\r\n\r\n正文甲。\r\n\r\n#figure(\r\n  include "../assets/plot.typ", kind: image,\r\n  caption: [示意图],\r\n) <fig-plot>\r\n\r\n@fig-plot 展示示例。\r\n\r\n$ 1/n sum_(i=1)^n x_i $ <eq-mean>\r\n',
    'article/unrelated.typ': '#let helper = 42\n',
  };
  const paper = readPaper(files);
  const chapter = get(paper);
  assert.ok(!chapter.readonly);
  assert.ok(chapter.text.includes('\n{@fig-plot}\n'));
  assert.ok(targets(paper).find((t) => t.key === 'fig-plot' && t.title === '示意图'));
  assert.deepEqual(save(paper), files);
  chapter.text = chapter.text.replace('正文甲', '正文乙');
  paper.info.title = '新标题';
  assert.deepEqual(save(paper), {
    ...files,
    [intro]: files[intro].replace('正文甲', '正文乙'),
    'index.typ': files['index.typ'].replace('旧标题', '新标题'),
  });
  const target = targets(paper).find((t) => t.key === 'fig-plot')!;
  const renamed = renameImage(setFigureCaption(paper, target, '流程图'), 'assets/plot.typ', 'assets/workflow.typ');
  const updated = save(renamed);
  assert.ok(
    updated[intro].includes(
      '#figure(include "../assets/workflow.typ", kind: image, caption: [流程图]) <fig-plot>',
    ),
  );
  assert.equal(get(readPaper(updated)).text, chapter.text);
});

test('unknown native blocks are shown in editable Typst fences and preserve original syntax, labels and whitespace', () => {
  const files = blank({});
  files[intro] = '= 开始\n\n第一段。\n\n#box(width: 85%)[题注 `Typst`] <fig-raw>\n\n看 @fig-raw。\n';
  const p = readPaper(files);
  const chapter = get(p);
  assert.ok(chapter.text.includes('```{=typst}\n#box(width: 85%)[题注 `Typst`] <fig-raw>\n```'));
  assert.deepEqual(save(p), files);
  chapter.text = chapter.text.replace('题注', '说明').replace('第一段', '前文');
  assert.equal(save(p)[intro], files[intro].replace('题注', '说明').replace('第一段', '前文'));
  chapter.text = chapter.text.replace('\n```\n', '\n');
  assert.deepEqual(writePaper(p).files, files);
});

test('dynamic content is read-only and cannot be accidentally removed', () => {
  const files = blank({});
  files[intro] = '#let title = "章节"\n= #title\n\n#for i in range(3) { [内容 #i] }\n';
  const paper = readPaper(files);
  assert.ok(get(paper).readonly);
  assert.deepEqual(save(paper), files);
  paper.chapters = paper.chapters.filter((c) => !c.readonly);
  assert.ok(writePaper(paper).issues.some((i) => i.severity === 'error'));
  assert.deepEqual(writePaper(paper).files, files);
});

test('Chinese file names, citation keys and missing optional fields survive an imported native project', () => {
  const files = {
    'index.typ':
      '#import ".zufe/lib.typ": thesis\n#show: thesis.with(info: (title: "论文", // 备注\n))\n' +
      '#include "article/绪论.typ"\n#include "article/研究.typ"\n',
    'article/绪论.typ': '= 绪论',
    'article/研究.typ': '// 前言\n= 研究\n\n示例。\n',
    'references.bib': '@book{张三2025,title={书},author={张三},year=2025}',
  };
  const p = readPaper(files);
  assert.deepEqual(save(p), files);
  assert.equal(new Set(targets(p).map((t) => t.key)).size, 3);
  p.info['keywords-cn'] = ['文献', '检索'];
  p.info.author = '李同学';
  get(p).text = '据 @张三2025研究发现，参见本章。';
  const changed = save(p);
  assert.ok(changed['index.typ'].includes('title: "论文", // 备注'));
  assert.equal(changed['article/绪论.typ'], '= 绪论\n\n据 #ref(<张三2025>)研究发现，参见本章。');
  const next = readPaper(changed);
  assert.deepEqual(next.info, p.info);
  assert.equal(get(next).text, get(p).text);
  assert.deepEqual(save(next), changed);
});

test('rename, reorder, add and remove chapters without disturbing abstract blocks or references', () => {
  const paper = readPaper(blank({ title: '学位论文' }));
  get(paper, 'abstract-cn').text = '中文摘要正文。';
  get(paper, 'abstract-en').text = 'English abstract.';
  get(paper, 'conclusion').text = '结论。';
  get(paper, 'acknowledgements').text = '感谢。';
  const chapter = newChapter('研究设计');
  chapter.text = '如 @sec-introduction所述。';
  paper.chapters.splice(2, 0, chapter);
  paper.chapters.splice(-1, 0, { ...newChapter('补充材料', 'appendix'), text: '附录正文。' });
  get(paper).title = '研究方法';
  paper.info.author = '王同学';
  const files = save(paper);
  const next = readPaper(files);
  assert.deepEqual(
    next.chapters.map((c) => c.title),
    ['摘要', 'Abstract', '研究方法', '引言', '结论', '补充材料', '致谢'],
  );
  assert.equal(get(next).id, chapter.id);
  assert.equal(get(next).text, chapter.text);
  assert.equal(get(next, 'abstract-cn').text, '中文摘要正文。');
  assert.equal(get(next, 'abstract-en').text, 'English abstract.');
  assert.equal(get(next, 'appendix').text, '附录正文。');
  const label = targets(next).find((t) => t.chapterId === chapter.id)?.key;
  [next.chapters[2], next.chapters[3]] = [next.chapters[3], next.chapters[2]];
  next.chapters[3].title = '研究设计 #2';
  get(next, 'appendix').title = '补充材料 2';
  const reopened = readPaper(save(next));
  assert.equal(targets(reopened).find((t) => t.chapterId === chapter.id)?.key, label);
  assert.equal(reopened.chapters[3].title, '研究设计 #2');
  assert.equal(get(reopened, 'appendix').title, '补充材料 2');
  reopened.chapters.splice(3, 1);
  const after = save(reopened);
  assert.ok(!Object.hasOwn(after, chapter.path));
  assert.ok(!after['index.typ'].includes(chapter.path));
  assert.equal(after[intro], files[intro]);
  assert.deepEqual(save(readPaper(after)), after);
});

test('typing a new display, figure, table or heading above a saved target keeps the previous keys', () => {
  const first = readPaper(blank({}));
  const content = [
    '## 第一节',
    '$$x^2$$',
    '![数据](assets/数据.png)',
    '| A | B |\n| --- | --- |\n| 1 | 2 |\n: 第一表',
  ].join('\n\n');
  get(first).text = content;
  const paper = readPaper(save(first));
  const start = targets(paper).filter((t) => t.key !== 'sec-introduction');
  assert.equal(start.length, 4);
  assert.equal(new Set(start.map((t) => t.key)).size, 4);
  get(paper).text =
    content + '\n\n' + get(paper).text + '\n\n' + start.map((t) => '见 @' + t.key + '所示。').join('');
  const again = readPaper(save(paper));
  const end = targets(again);
  assert.equal(end.length, 9);
  for (const { key, line } of start) {
    assert.equal(end.filter((t) => t.key === key).length, 1);
    assert.ok(end.find((t) => t.key === key)!.line! > line!);
  }
  assert.notEqual(newKey('equation'), newKey('equation'));
});

test('a citation can address an existing native heading that previously had no key', () => {
  const files = blank({});
  files[intro] = '= 引言\n\n== 研究背景\n\n内容。\n';
  const paper = readPaper(files);
  const section = targets(paper).find((t) => t.title === '研究背景')!;
  assert.deepEqual(save(paper), files);
  get(paper, 'conclusion').text = '如 @' + section.key + '所示。';
  assert.ok(save(paper)[intro].includes('== 研究背景 <' + section.key + '>'));
});

test('native compiler lines map back through shared abstracts and multiline Markdown blocks', () => {
  const paper = readPaper(blank({}));
  const english = get(paper, 'abstract-en');
  get(paper, 'abstract-cn').text = '第一段\n\n第二段。';
  english.text = 'Part one\n\nPart two.';
  get(paper).text = '| A | B |\n| --- | --- |\n| 1 | 2 |\n: 数字\n\n$$\nx^2\n$$\n\n后续内容';
  const files = save(paper);
  const locate = (path: string, text: string) =>
    mapNativeIssue(
      paper,
      {
        path: 'C:\\paper\\' + path,
        line: files[path].split('\n').findIndex((s) => s.includes(text)) + 1,
        message: '测试',
        severity: 'error',
      },
      files,
    );
  assert.equal(locate(english.path, 'Part two').chapterId, english.id);
  assert.equal(locate(english.path, 'Part two').line, 3);
  assert.equal(locate(intro, '[1], [2]').line, 3);
  assert.equal(locate(intro, 'x^2').line, 7);
  assert.equal(locate(intro, '后续内容').line, 10);
});

test('inserting a table and formula before the very first save cannot redirect existing references', () => {
  const paper = readPaper(blank({}));
  const body = get(paper);
  body.text = '$$x$$\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n: 原表';
  const original = targets(paper).filter((t) => t.kind === 'table' || t.kind === 'equation');
  body.text =
    '$$y$$\n\n| C | D |\n| --- | --- |\n| 3 | 4 |\n: 新表\n\n' +
    body.text +
    '\n\n参考 ' +
    original.map((t) => '@' + t.key).join('及 ') +
    '。';
  const saved = targets(readPaper(save(paper)));
  for (const t of original) assert.equal(saved.find((o) => o.key === t.key)?.title, t.title);
});

test('bibliography append, lookup and deletion preserve original entries and reject duplicates', () => {
  const extra = '@book(elsewhere, title="Another {Book}", year={2024})';
  const merged = mergeBib(bib, bib + '\n% comment\n' + extra + '\n' + extra);
  assert.equal(merged.added, 1);
  assert.equal(merged.skipped, 2);
  assert.ok(merged.bib.startsWith(bib));
  const paper = readPaper(blank({}));
  paper.bib = merged.bib;
  assert.match(targets(paper).find((t) => t.key === 'lin2026')!.title, /关于 Typst 的研究 · 林同学 · 2026/);
  assert.ok(!deleteBib(merged.bib, 'lin2026').includes('lin2026'));
  assert.ok(deleteBib(merged.bib, 'elsewhere').startsWith(bib));
  assert.throws(() => mergeBib('', '@book{bad, title={not closed}'), /括号/);
  assert.throws(() => mergeBib('', '普通文字'), /BibTeX/);
  paper.bib = bib + bib;
  assert.match(writePaper(paper).issues[0].message, /重复/);
});

test('bad input yields actionable diagnostics and never replaces native bytes', () => {
  const files = blank({});
  for (const invalid of [
    '# 引言',
    '$x',
    '$$x',
    '$\\notACommand{y}$',
    '见 @missing所示',
    '![图](assets/../x.jpg)',
    '| A | B |\n| --- | --- |\n| 1 |',
    '```js\nfoo',
    '$$x$$ {#eq-a}\n\n$$y$$ {#eq-a}',
  ]) {
    const p = readPaper(files);
    get(p).text = '第一行\n\n' + invalid;
    const { files: after, issues } = writePaper(p);
    assert.ok(
      issues.some((i) => i.chapterId === get(p).id && i.line! >= 3 && i.severity === 'error'),
      invalid,
    );
    assert.deepEqual(after, files);
  }
});

function example() {
  const p = readPaper(
    blank({ title: '数学写作', author: '王同学', 'student-id': '00123', 'keywords-cn': ['甲', '乙'] }),
  );
  get(p, 'abstract-cn').text = '本文研究公式排版。';
  get(p, 'abstract-en').text = 'A summary.';
  p.bib = bib;
  get(p).text = [
    '## 背景 {#sec-topic}',
    '这是**粗体**和*斜体*。公式 $x_1$ 与 $\\alpha$，@lin2026指出，见 @fig-demo与 @eq-mean。',
    '![示意图](assets/demo.svg){#fig-demo}',
    '$$\n\\frac{1}{2} + \\sqrt{x}\n$$ {#eq-mean}',
    '| A | B |\n| :--- | ---: |\n| 1 | 2 |\n: 数值 {#tbl-data}',
    '如 @tbl-data和 @sec-topic所示。',
    '- 无序项\n- 第二项',
    '1. 第一项\n2. 第二项',
    '> 引文',
    '这是[链接](https://www.example.com)和^[脚注]，以及~~删除线~~。',
    '行内代码 `#abc`。邮箱 a@example.org。',
    '```python\nprint(42) # @ignored\n```',
  ].join('\n\n');
  return save(p);
}

test('Markdown and LaTeX produce editable native Typst including code, references, assets and tables', () => {
  const files = example();
  const text = files[intro];
  assert.match(text, /#ref\(<fig-demo>\)与/);
  assert.match(text, /thesis-table\(columns: 2/);
  assert.match(text, /1\/2 \+ sqrt\(x\)/);
  assert.match(text, /image\("\.\.\/assets\/demo.svg"\)/);
  const opened = readPaper(files);
  const chapter = get(opened);
  assert.ok(!chapter.readonly);
  assert.ok(!chapter.text.includes('只读原文'));
  assert.ok(chapter.text.includes('{@eq-mean}'));
  assert.equal(opened.blocks?.find((b) => b.key === 'eq-mean')?.source, '\\frac{1}{2} + \\sqrt{x}');
  assert.ok(chapter.text.includes('\n{@fig-demo}\n'));
  assert.ok(chapter.text.includes('**粗体**和*斜体*'));
  assert.ok(chapter.text.includes('1. 第一项\n2. 第二项'));
  assert.ok(chapter.text.includes('a@example.org'));
  assert.deepEqual(save(opened), files);
});

const typst = resolve('runtime/typst', process.platform === 'win32' ? 'typst.exe' : 'typst');
const fonts = resolve(process.env.ZUFE_FONT_PATH || '.cache/fonts');
test(
  'the native compiler sees a chapter only after dragging it into the paper',
  { skip: !existsSync(typst) || !existsSync(fonts) ? 'Requires prepared runtime and authorized fonts' : false },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'zufe-drag-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    await cp(resolve('resources/template'), dir, { recursive: true });
    await mkdir(join(dir, 'article'), { recursive: true });
    const draft = newChapter('补充分析', 'body', true);
    draft.text = '## 回归检验 {#sec-extra}\n\n公式 $x_1$。';
    let paper = readPaper(blank({}));
    paper.chapters.splice(3, 0, draft);
    for (const include of [false, true, false]) {
      const chapter = paper.chapters.find((c) => c.id === draft.id)!;
      chapter.detached = !include;
      const files = save(paper);
      for (const [path, data] of Object.entries(files)) await writeFile(join(dir, path), data);
      const query = spawnSync(
        typst,
        ['query', '--ignore-system-fonts', '--font-path', fonts, 'index.typ', '<sec-extra>'],
        { cwd: dir, encoding: 'utf8' },
      );
      assert.equal(query.status, 0, query.stderr);
      assert.equal(JSON.parse(query.stdout).length, include ? 1 : 0);
      paper = readPaper(files);
      assert.equal(paper.chapters.find((c) => c.id === draft.id)?.text, draft.text);
    }
  },
);
test(
  'a complete saved paper and each empty template compile with the native Typst CLI',
  {
    skip: !existsSync(typst) || !existsSync(fonts) ? 'Requires prepared runtime and authorized fonts' : false,
  },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'zufe-document-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    await cp(resolve('resources/template'), dir, { recursive: true });
    await mkdir(join(dir, 'assets'), { recursive: true });
    await writeFile(
      join(dir, 'assets/demo.svg'),
      '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><rect width="12" height="12"/></svg>',
    );
    const examples = [
      example(),
      save(codeAndAlgorithm()),
      blank({}),
      blank({ 'report-style': 1 }),
      blank({ 'report-style': 2 }),
      blank({ degree: 'master' }),
      blank({ degree: 'doctor' }),
      blank({ 'keywords-cn': ['测'] }),
      blank({ 'keywords-en': ['P'] }),
      blank({ degree: 'master', 'keywords-cn': ['标题'], 'keywords-en': ['Data'] }),
    ];
    for (const files of examples) {
      for (const [path, data] of Object.entries(files)) {
        await mkdir(dirname(join(dir, path)), { recursive: true });
        await writeFile(join(dir, path), data);
      }
      const result = spawnSync(
        typst,
        ['compile', '--ignore-system-fonts', '--font-path', fonts, 'index.typ', '-'],
        { cwd: dir },
      );
      assert.equal(result.status, 0, result.stderr.toString());
      assert.equal(result.stderr.toString(), '');
      assert.equal(result.stdout.subarray(0, 4).toString(), '%PDF');
    }
  },
);

test('inline words, Pandoc super/subscripts, citation groups and named footnotes survive editing', () => {
  const paper = readPaper(blank({}));
  paper.bib = bib + '\n@book{knuth1984,title={The TeXbook},author={Knuth, Donald E.},year={1984}}\n';
  const text = [
    '数学记号 $Typst$、$TeX$ 和 $ABC$；x^2^、H~2~O、x^a\\ b^ 与 ~~已删除~~。',
    '文献 [@lin2026; @knuth1984]，单条 [@lin2026]。[^collaboration] 复用同一脚注[^collaboration]。',
    '[^collaboration]: 文字含**重点**与 $TeX$。',
  ].join('\n\n');
  get(paper).text = text;
  const files = save(paper);
  assert.doesNotMatch(files[intro], /T y p s t|T e X/);
  assert.ok(files[intro].includes('x#super[2]、H#sub[2]O'));
  assert.ok(files[intro].includes('#[@lin2026 @knuth1984]'));
  assert.ok(files[intro].includes('#footnote[文字含*重点*'));
  assert.ok(files[intro].includes('#footnote(<fn-introduction-collaboration>)'));
  const reopened = readPaper(files);
  assert.equal(get(reopened).text, text);
  assert.deepEqual(save(reopened), files);
  get(reopened).text = text.replace('重点', '修订');
  const revised = save(reopened);
  assert.ok(revised[intro].includes('文字含*修订*'));
  assert.equal(get(readPaper(revised)).text, get(reopened).text);
  const legacy = { ...files, [intro]: '= 引言\n\n$T y p s t$ 和 $T e X$。\n' };
  const prior = readPaper(legacy);
  assert.equal(get(prior).text, '$Typst$ 和 $TeX$。');
  assert.deepEqual(save(prior), legacy);
  for (const invalid of [
    '[^missing]',
    '[^unused]: 请先引用。',
    '引用[^a]\n\n[^a]: 甲\n[^a]: 乙',
    '见 [@unknown]。',
  ]) {
    const changed = readPaper(files);
    get(changed).text = invalid;
    const result = writePaper(changed);
    assert.ok(
      result.issues.some((i) => i.severity === 'error'),
      invalid,
    );
    assert.deepEqual(result.files, files);
  }
});

function codeAndAlgorithm() {
  const p = readPaper(blank({}));
  get(p).text = [
    '````python\nprint("```")\n\n#@literal\n````\n: 代码示例 {#lst-demo}',
    '```c++\nint value = 3;\n```\n: 取值',
    '```java\nSystem.out.println("demo");\n```',
    '::: algorithm\n输入：$n > 0$\n输出：均值 $m$\n1. $s = 0$\n  2. $s = s + x_i$\n:::\n: 示例算法 {#alg-demo}',
    '见 @lst-demo与 @alg-demo。[字体]{.songti}',
    '| 项目 | 数值 |\n| ---- | ---: |\n| 甲 | 10 |\n\n: 表格 {#tbl-demo}',
  ].join('\n\n');
  return p;
}

test('the code library indexes plain and captioned fences, nested ticks, algorithms and stable labels', () => {
  const paper = codeAndAlgorithm();
  const before = codeBlocks(get(paper));
  assert.equal(before.length, 3);
  assert.equal(before[0].line, 1);
  assert.equal(before[0].endLine, 6);
  assert.equal(before[0].key, 'lst-demo');
  assert.equal(before[0].text, 'print("```")\n\n#@literal');
  assert.equal(before[2].title, undefined);
  const files = save(paper);
  assert.ok(files[intro].includes('code-listing, algorithm, songti'));
  assert.equal(files[intro].match(/#code-listing\(/g)?.length, 2);
  assert.ok(files[intro].includes('#h(1.5em)'));
  assert.ok(files[intro].includes('<tbl-demo>'));
  const reopened = readPaper(files);
  const after = targets(reopened).filter((t) => t.kind === 'code');
  assert.equal(after[0].block!.source, before[0].text);
  assert.equal(after[1].block!.source, before[1].text);
  assert.equal(after[1].block!.language, 'c++');
  assert.match(after[1].key, /^lst-/);
  assert.equal(after[2].block!.source, before[2].text);
  assert.equal(after.length, 3);
  assert.equal(targets(reopened).find((t) => t.kind === 'algorithm')?.key, 'alg-demo');
  assert.ok(!get(reopened).text.includes('{=typst}'));
  get(reopened).text = get(reopened).text.replace('示例算法', '求和');
  const edited = upsertBlock(reopened, { ...after[1].block!, source: 'int value = 9;' });
  const updated = save(setBlockCaption(edited, after[1], '计算'));
  const next = readPaper(updated);
  const renamed = targets(next).filter((t) => t.kind === 'code')[1];
  assert.equal(renamed.key, after[1].key);
  assert.equal(renamed.caption, '计算');
  assert.equal(renamed.block!.source, 'int value = 9;');
  assert.equal(targets(next).find((t) => t.kind === 'algorithm')?.title, '求和');
  assert.deepEqual(save(next), updated);
});

test(
  'real upstream example projects every template block into editable markup and compiles edits',
  {
    skip: !process.env.ZUFE_TYPST_SAMPLE && 'set ZUFE_TYPST_SAMPLE to a native v2.0.7 checkout',
  },
  async (t) => {
    const upstream = resolve(process.env.ZUFE_TYPST_SAMPLE!);
    const files: Files = {};
    const article = await readdir(join(upstream, 'article'));
    for (const path of [
      'index.typ',
      'references.bib',
      ...article.filter((name) => name.endsWith('.typ')).map((name) => 'article/' + name),
    ]) {
      files[path] = await readFile(join(upstream, path), 'utf8');
    }
    const p = readPaper(files);
    assert.equal(p.chapters.length, 8);
    const inspected = writePaper(p);
    assert.deepEqual(writingIssues(p, inspected.references, inspected.issues), []);
    assert.ok(p.chapters.every((chapter) => !chapter.readonly && !/只读原文|\{=typst\}/.test(chapter.text)));
    assert.deepEqual(save(p), files);
    for (const chapter of p.chapters) {
      const original = chapter.text;
      chapter.text += '\n\n末尾新增。';
      const changed = save(p);
      assert.equal(changed[chapter.path].replace('\n\n末尾新增。', ''), files[chapter.path], chapter.title);
      chapter.text = original;
    }
    const appendix = get(p, 'appendix');
    assert.equal(targets(p).filter((t) => t.kind === 'code' && t.chapterId === appendix.id).length, 4);
    const method = p.chapters.find((c) => c.path.endsWith('/method.typ'))!;
    const results = p.chapters.find((c) => c.path.endsWith('/results.typ'))!;
    assert.ok(method.text.includes('\n{@fig-workflow}\n'));
    const equation = p.blocks!.find((b) => b.key === 'eq-squared-deviation')!;
    assert.ok(equation.source.includes('\\sum_{i = 1}'));
    assert.ok(results.text.includes('{@eq-squared-deviation}'));
    assert.ok(get(p).text.includes('[@typst-docs; @knuth1984]'));
    assert.ok(get(p).text.includes('[^1]: 附录中的代码'));
    get(p).text =
      get(p).text.replace('Typst 与 TeX', '$Typst$ 与 $TeX$') +
      '\n\nH~2~O，x^2^。[^demo] 再次引用[^demo]及[^1]。\n\n[^demo]: 说明。';
    assert.ok(method.text.includes('\n{@tbl-files}'));
    assert.ok(!method.text.includes('分工写作'));
    const program = p.blocks!.find((b) => b.key === 'lst-demo-python')!;
    appendix.text =
      appendix.text.replace('计算一组数值', '计算示例数值').replace('楷体示例。', '示例用楷体。') +
      '\n\n见 @lst-demo-python。';
    const figure = targets(p).find((t) => t.key === 'fig-workflow')!;
    const renamed = setFigureCaption(p, figure, figure.title.replace('到 PDF 成品', '到 PDF 结果'));
    const table = p.tables!.find((t) => t.key === 'tbl-files')!;
    const updated = save(
      upsertTable(
        upsertBlock(upsertBlock(renamed, { ...equation, source: equation.source.replace('= 2.', '= 3.') }), {
          ...program,
          source: program.source.replace('print(mean)', 'print(mean + 1)'),
        }),
        { ...table, rows: table.rows.map((r) => r.map((c) => c.replace('分工写作', '共同写作'))) },
        table.key,
      ),
    );
    const reopened = readPaper(updated);
    assert.ok(get(reopened).text.includes('$Typst$ 与 $TeX$'));
    assert.ok(reopened.blocks?.find((b) => b.key === program.key)?.source.includes('print(mean + 1)'));
    assert.ok(updated[appendix.path].includes('#kaishu[示例用楷体。]'));
    assert.ok(updated[method.path].includes('到 PDF 结果'));
    assert.ok(updated[method.path].includes('共同写作'));
    assert.ok(updated[results.path].includes('= 3'));
    assert.ok(reopened.chapters.every((c) => !c.readonly && !/只读原文|\{=typst\}/.test(c.text)));
    assert.deepEqual(save(reopened), updated);
    const dir = await mkdtemp(join(tmpdir(), 'zufe-projection-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    await cp(resolve('resources/template'), dir, { recursive: true });
    await cp(join(upstream, 'assets'), join(dir, 'assets'), { recursive: true });
    await mkdir(join(dir, 'article'), { recursive: true });
    for (const [path, content] of Object.entries(updated)) await writeFile(join(dir, path), content);
    const result = spawnSync(
      typst,
      ['compile', '--ignore-system-fonts', '--font-path', join(upstream, '.zufe/fonts'), 'index.typ', '-'],
      { cwd: dir },
    );
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(result.stderr.toString(), '');
  },
);

test('adding a first captioned code listing to an already saved draft keeps that draft discoverable', () => {
  const p = readPaper(blank({}));
  p.chapters.push(newChapter('未使用的章节', 'body', true));
  const reopened = readPaper(save(p));
  const draft = reopened.chapters.find((c) => c.detached)!;
  draft.text = '```python\nprint("hello")\n```\n: 打印文本 {#lst-print}';
  const detached = save(reopened);
  assert.ok(!detached['index.typ'].includes(draft.path));
  const next = readPaper(detached);
  const stillThere = next.chapters.find((c) => c.id === draft.id)!;
  assert.ok(stillThere.detached);
  assert.equal(stillThere.text, '{@lst-print}');
  stillThere.detached = false;
  const actual = readPaper(save(next));
  assert.equal(targets(actual).find((t) => t.key === 'lst-print')!.kind, 'code');
  assert.equal(actual.blocks?.find((b) => b.key === 'lst-print')?.source, 'print("hello")');
});
