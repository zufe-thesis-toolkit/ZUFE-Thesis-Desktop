import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  blank,
  newChapter,
  readPaper,
  upsertBlock,
  upsertTable,
  withAssets,
  writePaper,
} from '../studio/src/common/document';
import { manuscriptNames } from '../studio/src/common/names';
import { editorText, SelectionMap, type PdfRange } from '../studio/src/browser/selection-map';
import { pageText } from '../studio/src/browser/pdf-text';
import { figureBoxes } from '../studio/src/browser/pdf-figures';
import { materialize } from '../studio/src/node/files';

const typst = resolve('runtime/typst', process.platform === 'win32' ? 'typst.exe' : 'typst');
const fonts = resolve(process.env.ZUFE_FONT_PATH || '.cache/fonts');
const skip = (!existsSync(typst) || !existsSync(fonts)) && 'requires the native compiler and authorized fonts';

async function printedText(pdf: PDFDocumentProxy, ranges: PdfRange[]) {
  let result = '';
  for (const { start, end } of ranges) {
    const { runs } = await pageText(pdf, start.num);
    for (const run of runs.slice(start.run, end.run + 1)) {
      result += run.str.slice(
        run.index === start.run ? start.offset : 0,
        run.index === end.run ? end.offset : undefined,
      );
    }
  }
  return result.replace(/\s/g, '');
}

test(
  'two-way PDF mapping uses printed runs, repeated text and the exact visible editor offsets',
  { skip },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'zufe-selection-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    await cp(resolve('resources/template'), root, { recursive: true });
    const initial = blank({
      title: '数字经济与教育',
      author: '测试作者',
      'keywords-cn': ['研究方法'],
      'keywords-en': ['Edu'],
    });
    let paper = withAssets(readPaper(initial), ['assets/plot.svg']);
    paper = upsertTable(paper, {
      name: '分组情况',
      key: 'tbl-groups',
      rows: [['地区', '人数'], ...Array.from({ length: 89 }, (_, i) => ['杭州' + i, String(i + 30)])],
    });
    paper = upsertBlock(paper, { kind: 'equation', name: '面积', key: 'eq-area', source: 'x^2' });
    paper = upsertBlock(paper, {
      kind: 'code',
      name: '示例代码',
      key: 'lst-demo',
      source: Array.from({ length: 94 }, (_, i) => 'print(' + i + ')').join('\n'),
      language: 'python',
    });
    paper.bib = [
      '@book{unused, title = {Unused study}, author = {Li, Jane}, year = {2020}}',
      '@book{book, title = {Learning with Data}, author = {Li, Jane}, year = {2022}}',
      '@book{other, title = {Another study}, author = {Li, John}, year = {2023}}',
    ].join('\r\n');
    const first = paper.chapters.find((c) => c.kind === 'body')!;
    const second = newChapter(first.title);
    paper.chapters.splice(paper.chapters.indexOf(first) + 1, 0, second);
    const repeat = '相同的句子在文章中多次出现。';
    const body = [
      '## 数据来源 {#sec-data}',
      repeat,
      '需要关注**浙江财经大学**的教学质量。',
      '### 方法选择',
      repeat,
      '样本中含有 $x_1$，请检查公式 @eq-area。',
      '{@eq-area}',
      '{@tbl-groups}',
      '{@lst-demo}',
      '{@fig-plot}',
      'English words in a mixed language paragraph.',
      '参考 @other 和 @book。',
      '结尾文字。',
    ];
    first.text = body.join('\n\n');
    second.text = [
      '## 数据来源',
      ...Array.from({ length: 78 }, (_, i) => repeat + '第' + (i + 1) + '条记录。'),
      '末页的最后一段文字。',
    ].join('\n\n');
    const { files, issues, references } = writePaper(paper, true);
    assert.deepEqual(issues, []);
    const entries = new Map(Object.entries(files).map(([path, content]) => [path, Buffer.from(content)] as const));
    entries.set(
      'assets/plot.svg',
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="50"><rect width="100" height="40"/></svg>',
      ),
    );
    await materialize(root, entries);
    const bytes = execFileSync(
      typst,
      ['compile', '--ignore-system-fonts', '--font-path', fonts, 'index.typ', '-'],
      { cwd: root, maxBuffer: 10 * 1024 * 1024 },
    );
    const { getDocument, OPS, Util } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = getDocument({ data: new Uint8Array(bytes) });
    t.after(() => task.destroy());
    const pdf = await task.promise;
    const names = manuscriptNames(paper, references);
    const map = new SelectionMap(pdf, { paper, names, targets: references });
    const visible = editorText(first, names);
    assert.doesNotMatch(visible, /sec-data|eq-area|lst-demo/);
    async function roundTrip(chapter: typeof first, value: string, which = 0) {
      const text = editorText(chapter, names);
      let start = -1;
      for (let i = 0; i <= which; i++) start = text.indexOf(value, start + 1);
      assert.ok(start >= 0, 'missing in editor: ' + value);
      const source = { id: chapter.id, start, end: start + value.length };
      const ranges = await map.toPdf(source);
      assert.ok(ranges.length, 'no print match for ' + value);
      assert.deepEqual(await map.toSource(ranges[0].start, ranges.at(-1)!.end), source, value);
      assert.deepEqual(await map.toSource(ranges[0].start), { ...source, end: start }, value);
      return ranges;
    }
    const a = await roundTrip(first, repeat);
    const b = await roundTrip(first, repeat, 1);
    const c = await roundTrip(second, repeat, 60);
    assert.notDeepEqual(a[0].start, b[0].start);
    assert.ok(c[0].start.num > b[0].start.num);
    for (const sample of ['来源', '方法选择', '浙江财经大学', 'words in a mixed', '结尾文字。']) {
      const result = await roundTrip(first, sample);
      assert.equal(await printedText(pdf, result), sample.replace(/\s/g, ''));
    }
    for (const sample of ['$x_1$', '@面积', '{@面积}', '{@plot}', '{@分组情况}', '{@示例代码}']) {
      const result = await roundTrip(first, sample);
      assert.ok(await printedText(pdf, result));
      if (sample === '{@plot}') {
        const range = result[0];
        assert.ok(range.figure);
        const boxes = await figureBoxes(pdf, range.start.num, { OPS, Util });
        const box = boxes.find((b) => b.run === range.start.run)!;
        assert.ok(box && box.left > 0 && box.right < 1 && box.top < box.bottom);
        assert.ok(box.left < 0.5 && box.right > 0.5);
      }
      if (sample === '{@分组情况}' || sample === '{@示例代码}') {
        assert.ok(result.length >= 2, 'a multiline resource should span pages');
        const start = visible.indexOf(sample);
        for (const range of result) {
          assert.deepEqual(await map.toSource(range.start), { id: first.id, start, end: start });
          assert.deepEqual(await map.toSource(range.start, range.end), {
            id: first.id,
            start,
            end: start + sample.length,
          });
        }
      }
    }
    await roundTrip(first, '@book');
    const bibRange = (value: string) => {
      const start = paper.bib.indexOf(value);
      assert.ok(start >= 0);
      return { id: 'references.bib', start, end: start + value.length };
    };
    const printed = await map.toPdf(bibRange('Learning with Data'));
    assert.match(await printedText(pdf, printed), /LearningwithData/i);
    const bibliography = await pageText(pdf, printed[0].start.num);
    assert.ok(bibliography.runs[printed[0].start.run].str.trim());
    assert.ok(bibliography.runs[printed[0].end.run].str.trim());
    const key = paper.bib.indexOf('{book,') + 1;
    assert.deepEqual(await map.toSource(printed[0].start, printed[0].end), {
      id: 'references.bib',
      start: key,
      end: key + 4,
    });
    assert.deepEqual(await map.toPdf(bibRange('unused')), []);
    const duplicate = new SelectionMap(pdf, {
      paper: { ...paper, bib: paper.bib.replace('Unused study', 'Learning with Data') },
      names,
      targets: references,
    });
    assert.equal(await duplicate.toSource(printed[0].start), undefined);
    const full = await roundTrip(second, second.text.slice(second.text.indexOf(repeat)));
    assert.ok(new Set(full.map((r) => r.start.num)).size > 1);
    const metadata = new Set<string>();
    for (let num = 1; num < a[0].start.num; num++) {
      const { runs } = await pageText(pdf, num);
      for (const run of runs) {
        if (!run.str.trim() || run.artifact) continue;
        const result = await map.toSource({ num, run: run.index, offset: 0 });
        if (result && 'field' in result) metadata.add(result.field);
        else if (result && result.id === first.id && result.start === visible.indexOf('###')) metadata.add('toc');
      }
    }
    for (const key of ['title', 'author', 'keywords-cn', 'keywords-en', 'toc']) assert.ok(metadata.has(key), key);
    assert.deepEqual(await map.toPdf({ id: 'detached', start: 0, end: 1 }), []);
    assert.equal(await map.toSource({ num: a[0].start.num, run: 99999, offset: 0 }), undefined);
  },
);
