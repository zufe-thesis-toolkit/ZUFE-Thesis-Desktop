import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BlockEditor } from '../studio/src/browser/BlockEditor';
import { lessonFocus } from '../studio/src/browser/lesson-preview';
import { course } from '../studio/src/browser/course-content';
import { ResourceSettings } from '../studio/src/browser/ResourceSettings';
import { TableEditor } from '../studio/src/browser/TableEditor';
import { spreadsheetRows } from '../studio/src/browser/paste';
import { alignCells, sheetFor } from '../studio/src/browser/table-grid';
import {
  blank,
  foldBlocks,
  mergeBib,
  newChapter,
  readPaper,
  setBlockCaption,
  setFigureCaption,
  setTableCaption,
  targets,
  unusedBibliography,
  upsertBlock,
  upsertTable,
  writePaper,
} from '../studio/src/common/document';
import { manuscriptNames } from '../studio/src/common/names';
import type { TourContext } from '../studio/src/browser/tour-types';
import { courseExample, entrance, practiceImage, practiceTitle } from '../studio/src/common/practice';
import type { Paper, Target } from '../studio/src/common/protocol';

const steps = course.flatMap((l) => l.steps);
const examples = (id: string) => course.find((l) => l.id === id)!.steps.flatMap((s) => s.example ?? []);
const { table, image, equation, code, bib } = courseExample;
const imagePath = 'assets/' + practiceImage + '.svg';
const assets = [{ name: practiceImage, path: imagePath }];

const lesson = (id: string) => course.find((item) => item.id === id)!;
const context = (paper: Paper, panel = '', text?: string): TourContext => {
  const active = paper.chapters.find((c) => c.kind === 'body');
  return {
    paper,
    active,
    panel,
    targets: targets(paper),
    text: text ?? manuscriptNames(paper).display(active!.text),
  };
};

test('every live tour step names a real action and recovery always goes to an earlier step in its lesson', () => {
  assert.equal(new Set(course.map((item) => item.id)).size, course.length);
  assert.equal(new Set(steps.map((s) => s.title)).size, steps.length);
  for (const lesson of course) {
    assert.ok(lesson.title && lesson.steps.length > 0);
    for (const [index, step] of lesson.steps.entries()) {
      assert.ok(step.title && step.body && step.target && (step.done || step.event), step.title);
      assert.equal(step.body.split('`').length % 2, 1, step.body);
      if (step.recover)
        assert.ok(
          lesson.steps.slice(0, index).some((s) => s.title === step.recover),
          step.title,
        );
    }
  }
});

test('the spreadsheet paste, calculation, and program use the same sample', () => {
  assert.equal(image.name, practiceImage);
  const rows = spreadsheetRows(examples('tables').find((s) => s.includes('\t'))!);
  assert.deepEqual(rows, table.rows);
  const numbers = rows!.slice(1).map((r) => Number(r[1]));
  const mean = numbers.reduce((a, b) => a + b, 0) / numbers.length;
  assert.equal(equation.source, '\\frac{' + numbers.join('+') + '}{' + numbers.length + '}=' + mean);
  assert.ok(examples('equations').includes(equation.source));
  assert.ok(examples('code').includes(code.source));
  assert.equal(code.source.split('\n')[0], 'counts = [' + numbers.join(', ') + ']');
  assert.ok(examples('code').includes(code.caption));
  assert.ok(examples('images').includes(image.caption));
  assert.ok(examples('tables').includes(table.caption));
});

test('the live bibliography task uses actual records and rejects a missing separator between citations', () => {
  const p = readPaper(blank({}));
  const imported = mergeBib(
    '',
    examples('references').find((s) => s.startsWith('@misc'))!,
  );
  assert.equal(imported.added, 2);
  assert.equal(mergeBib(imported.bib, bib).skipped, 2);
  p.bib = imported.bib;
  const unused = () => unusedBibliography(p).map((t) => t.key);
  const body = p.chapters.find((c) => c.kind === 'body')!;
  assert.deepEqual(unused(), ['gateA', 'gateB']);
  const refs = lesson('references').steps.filter((s) => s.target === 'editor');
  body.text = refs[0].example!;
  assert.equal(refs[0].done!(context(p), null), true);
  assert.deepEqual(unused(), ['gateB']);
  body.text = '@gateA;@gateB';
  assert.equal(refs[1].done!(context(p), null), false);
  assert.ok(writePaper(p).issues.some((i) => i.severity === 'error'));
  for (const notGrouped of ['@gateA @gateB', '[@gateA； @gateB]', '[@gateA;@gateB]']) {
    body.text = notGrouped;
    assert.equal(refs[1].done!(context(p), null), false);
  }
  body.text = refs[1].example!;
  assert.equal(refs[1].done!(context(p), null), true);
  assert.deepEqual(unused(), []);
});

test('actual placements, caption edits and real citations advance the four tours with custom names', () => {
  for (const [id, page] of [
    ['images', '图片'],
    ['tables', '表格'],
    ['equations', '公式'],
    ['code', '代码'],
  ]) {
    const name = '我的' + page;
    let p = readPaper(blank({}), page === '图片' ? [{ path: 'assets/' + name + '.svg', name }] : []);
    if (page === '表格') p = upsertTable(p, { key: 'tbl-custom', name, rows: table.rows });
    if (page === '公式') p = upsertBlock(p, { key: 'eq-custom', kind: 'equation', name, source: equation.source });
    if (page === '代码') p = upsertBlock(p, { key: 'lst-custom', kind: 'code', name, source: code.source });
    const all = lesson(id).steps;
    const completed = (action: string, override?: string) => {
      const step = all.find((s) => s.target === '[data-guide="' + action + '-' + page + '"]')!;
      return step.done!(context(p, page, override), null);
    };
    assert.equal(all[0].done!(context(p), null), false);
    assert.equal(all[0].done!(context(p, page), null), true);
    assert.equal(completed('place'), false);
    const block = '{@' + name + '}';
    p.chapters.find((c) => c.kind === 'body')!.text = manuscriptNames(p).encodeManuscript(block);
    assert.equal(completed('place'), true);
    assert.equal(completed('cite'), false);
    if (page !== '公式') {
      assert.equal(completed('caption-save'), false);
      const target = targets(p).find((t) => t.assetPath || t.block || t.table)!;
      p =
        page === '表格'
          ? setTableCaption(p, target, '新表注')
          : page === '图片'
            ? setFigureCaption(p, target, '新图注')
            : setBlockCaption(p, target, '新的题注');
      assert.equal(completed('caption-save'), true);
    }
    for (const value of [
      block,
      '@' + name,
      '@' + name + '。',
      '`@' + name + '`',
      '```text\n@' + name + '\n```',
      '见@' + name,
      '见 @其他。',
    ])
      assert.equal(completed('cite', value), false, value);
    assert.equal(completed('cite', '见 @' + name + '。'), true);
  }
});

test('the table guide accepts manual entry and waits for the intended number cell to be aligned', () => {
  const ctx = context(readPaper(blank({})), '表格');
  const grid = lesson('tables').steps.filter((s) => s.target.startsWith('.zt-table-form'));
  const cells = new Map<string, { value: string; style: { textAlign: string } }>();
  const input = {
    ownerDocument: { querySelector: (selector: string) => cells.get(selector) },
  } as unknown as HTMLElement;
  const entered = () => grid[0].done!(ctx, input);
  assert.equal(entered(), false);
  const number = { value: '42', style: { textAlign: 'left' } };
  for (const [id, value] of [
    ['0-0', '时间'],
    ['0-1', '人次'],
    ['1-0', '上午'],
  ])
    cells.set('.zt-table-form input[data-at="' + id + '"]', { value, style: { textAlign: 'left' } });
  assert.equal(entered(), false);
  cells.set(grid[1].target, number);
  assert.equal(entered(), true);
  assert.equal(grid[2].done!(ctx, input), false);
  number.style.textAlign = 'right';
  assert.equal(grid[2].done!(ctx, input), true);
});

function practiceManuscript() {
  const [author, cn, en] = examples('properties');
  let p = readPaper(blank({ title: practiceTitle, author, 'keywords-cn': [cn], 'keywords-en': [en] }), assets);
  p.bib = mergeBib('', bib).bib;
  const intro = p.chapters.find((c) => c.kind === 'body')!;
  const observation = newChapter(examples('outline')[0]);
  p.chapters.splice(3, 0, observation);
  const grid = alignCells(sheetFor(table.rows), { left: 1, right: 1, top: 1, bottom: 3 }, 'right');
  p = upsertTable(p, { key: 'tbl-sample', name: table.name, ...grid });
  p = upsertBlock(p, { key: 'eq-sample', kind: 'equation', ...equation });
  p = upsertBlock(p, { key: 'lst-sample', kind: 'code', ...code });
  const editorSamples = (id: string) =>
    lesson(id)
      .steps.filter((s) => s.target === 'editor')
      .map((s) => s.example!);
  const names = manuscriptNames(p);
  intro.text = names.encodeManuscript(
    [
      '记录了三天的入馆人数。',
      ...editorSamples('syntax'),
      ...[image, table, equation, code].flatMap((item) => ['{@' + item.name + '}', '详见 @' + item.name + '。']),
      ...editorSamples('equations'),
      ...editorSamples('code'),
      ...editorSamples('references'),
    ].join('\n\n'),
  );
  p = foldBlocks(p, intro.id);
  const placementsOf = (kind: Target['kind']) => targets(p).filter((t) => t.kind === kind);
  p = setFigureCaption(p, placementsOf('figure')[0], image.caption);
  p = setTableCaption(p, placementsOf('table')[0], table.caption);
  p = setBlockCaption(p, placementsOf('code')[0], code.caption);
  return p;
}

function saved(p: Paper) {
  const { files, issues } = writePaper(p, true);
  assert.deepEqual(issues, []);
  return files;
}

test('the actual guided writing steps produce a manuscript that can be saved, reopened and edited', () => {
  const p = practiceManuscript();
  const files = saved(p);
  const reopened = readPaper(files, assets);
  assert.deepEqual(saved(reopened), files);
  assert.deepEqual(reopened.tables![0].rows, table.rows);
  assert.deepEqual(unusedBibliography(reopened), []);
  const ctx = context(reopened);
  for (const step of [...lesson('equations').steps, ...lesson('code').steps].filter((s) => s.target === 'editor'))
    assert.equal(step.done!(ctx, null), true);
  const caption = (kind: Target['kind']) => {
    const t = ctx.targets.find((t) => t.kind === kind)!;
    return t.caption ?? t.title;
  };
  assert.equal(caption('figure'), image.caption);
  assert.equal(caption('table'), table.caption);
  assert.equal(caption('code'), code.caption);
  for (const item of [image, table, equation, code]) {
    assert.ok(ctx.text.includes('{@' + item.name + '}'), item.name);
    assert.ok(ctx.text.includes(' @' + item.name + '。'), item.name);
  }
  assert.match(ctx.text, /\$n\s*=\s*3\$/);
});

test('modal targets point to actual fields and save controls in the resource editors', () => {
  const paper = practiceManuscript();
  const props = { paper, validateName: manuscriptNames(paper).validateName, change: () => {}, close: () => {} };
  const editors = [
    createElement(TableEditor, { ...props, mode: 'create' }),
    createElement(BlockEditor, { ...props, kind: 'equation' }),
    createElement(BlockEditor, { ...props, kind: 'code' }),
    ...targets(paper)
      .filter((t) => ['table', 'figure', 'code'].includes(t.kind))
      .map((target) => createElement(ResourceSettings, { ...props, target })),
  ]
    .map((element) => renderToStaticMarkup(element))
    .join('\n');
  for (const { target } of steps) {
    if (/^\[data-guide="(?:name-|source-|add-|caption-input-|caption-save-)/.test(target))
      assert.ok(editors.includes(target.slice(1, -1)), target);
  }
});

const typst = resolve('runtime/typst', process.platform === 'win32' ? 'typst.exe' : 'typst');
const fonts = resolve(process.env.ZUFE_FONT_PATH || '.cache/fonts');
test(
  'the course manuscript compiles with the real template and the bundled practice image',
  {
    skip: !existsSync(typst) || !existsSync(fonts) ? 'Requires prepared runtime and authorized fonts' : false,
  },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'zufe-course-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    await cp(resolve('resources/template'), dir, { recursive: true });
    for (const [path, value] of Object.entries({ ...saved(practiceManuscript()), [imagePath]: entrance })) {
      const full = join(dir, path);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, value);
    }
    const result = spawnSync(typst, ['compile', '--ignore-system-fonts', '--font-path', fonts, 'index.typ', '-'], {
      cwd: dir,
      maxBuffer: 8_000_000,
    });
    assert.equal(result.status, 0, result.stderr.toString());
    assert.equal(result.stdout.subarray(0, 4).toString(), '%PDF');
  },
);

test('live exercises distinguish completed syntax from literals, partial input and other formats', () => {
  const ctx = context(readPaper(blank({ title: '跟练' })));
  const exercises = lesson('syntax').steps;
  for (const step of exercises) {
    const accepts = (text: string) => step.done!({ ...ctx, text }, null);
    assert.equal(accepts(step.example!), true, step.title);
    assert.equal(accepts(''), false, step.title);
    assert.equal(accepts('```text\n' + step.example + '\n```'), false, step.title);
    assert.equal(accepts('$$\n' + step.example + '\n$$'), false, step.title);
    assert.equal(step.feedback?.target, 'text');
  }
  for (const [index, invalid] of [
    [
      '# 观察方法',
      '##',
      '## ',
      '## 研',
      '## 𠀀',
      '## 研！！！',
      '##   # 标题',
      '## 研\u200b',
      '##观察方法',
      '### 测试',
    ],
    ['## 记录时段', '### 观', '### 观  ', '#### 方法'],
    ['`**文字**`', '**文字*', '\\*\\*加粗\\*\\*', '*文字*', '**  **'],
    ['**重点**', '`*visits*`', '*visits', '* *'],
    ['`变量', '` `', '\\`内容\\`'],
    ['1. 第一点\n2.  ', '1. 第一点\n3. 第二点'],
    ['H~2~O', 'm^2^', '`x^2^ CO~2~`'],
    ['^[', '^[]', '`^[测试]`', '^[  ]'],
    ['$$x$$', '$x', '`$x$`', '\\$x\\$', '$ $'],
    ['{@引言}', '`@引言`', '@引', '没有空格@引言'],
  ].entries()) {
    const step = exercises[index];
    for (const text of invalid) assert.equal(step.done!({ ...ctx, text }, null), false, step.title + ' / ' + text);
  }
  const [one, many] = lesson('references').steps.filter((s) => s.target === 'editor');
  assert.equal(one.done!({ ...ctx, text: '`[@gateA]`' }, null), false);
  assert.equal(many.done!({ ...ctx, text: '`[@gateA; @gateB]`' }, null), false);
});

test('feedback locates just this entry in editor coordinates, including multibyte characters and named resources', () => {
  const paper = practiceManuscript();
  const ctx = context(paper);
  const text = '前一题。🌐\n\n## 课题范围\n';
  const start = text.indexOf('##');
  const focus = lessonFocus({ ...ctx, text }, lesson('syntax').steps[0], start, () => {});
  assert.deepEqual(focus.source, { id: ctx.active!.id, start, end: text.trimEnd().length });
  const graphic = lesson('images').steps.find((s) => s.feedback?.target === 'block')!;
  const figure = lessonFocus(ctx, graphic, 0, () => {}).source!;
  assert.equal(ctx.text.slice(figure.start, figure.end), '{@' + image.name + '}');
  for (const lessonId of ['images', 'tables', 'equations', 'code']) {
    const feedback = lesson(lessonId).steps.filter((step) => step.feedback);
    assert.ok(feedback.length >= 2);
    assert.equal(feedback[0].feedback?.target, 'block');
    const block = lessonFocus(ctx, feedback[0], 0, () => {}).source!;
    const name = { images: image.name, tables: table.name, equations: equation.name, code: code.name }[lessonId];
    assert.equal(ctx.text.slice(block.start, block.end), '{@' + name + '}');
    assert.ok(feedback.find((step) => step.target.includes('cite-'))?.feedback?.target === 'text');
  }
});
