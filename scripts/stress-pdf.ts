/** Optional end-to-end matrix. Native Typst, real files, no editor or production project. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { opened } from '../studio/src/browser/project-session';
import { alignCells, mergeCells, setDiagonal, sheetFor } from '../studio/src/browser/table-grid';
import {
  readPaper,
  setBlockCaption,
  setFigureCaption,
  setTableCaption,
  targets,
  upsertTable,
  writePaper,
} from '../studio/src/common/document';
import { sandboxProject } from '../studio/src/common/sandbox';
import { writingIssues } from '../studio/src/common/writing-checks';
import { Service } from '../studio/src/node/service';

const count = Number(process.argv[2] ?? 30);
assert.ok(Number.isSafeInteger(count) && count > 0, 'Expected a positive export count.');
const labels = [
  '数据',
  'A_B',
  '第 #1 份',
  '百分比 75%',
  '样本 8~9',
  '2025—2026',
  '应收账款（万元）',
  '列 A*',
  '证券 000001.SZ',
  '合计￥1.50',
  '甲/乙',
  'R&D 成本',
  '0.01 < 1',
  '收支 + 调整',
  '题名「人流统计」',
  'C++',
  '第[1]组',
  'Revenue : 9',
  '第一项 | a',
  '(未调整)',
];
const degrees = ['bachelor', 'bachelor', 'bachelor', 'master', 'doctor'];
const reviews = ['none', 'append', 'separate'];
const widths = [1, 5, 25, 50, 71, 99, 100];

async function extract(bytes: Buffer) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: false });
  try {
    const doc = await task.promise;
    let text = '';
    for (let j = 1; j <= doc.numPages; j++) {
      const page = await doc.getPage(j);
      const content = await page.getTextContent();
      text += content.items
        .map((x) => ('str' in x ? x.str : ''))
        .join('')
        .replace(/\s/g, '');
    }
    return { text, pages: doc.numPages };
  } finally {
    await task.destroy();
  }
}

async function run() {
  const dataDir = await mkdtemp(join(tmpdir(), 'zufe-pdf-sample-'));
  const service = new Service({
    template: resolve('resources/template'),
    typst: resolve('runtime/typst', process.platform === 'win32' ? 'typst.exe' : 'typst'),
    fonts: resolve(process.env.ZUFE_FONT_PATH || '.cache/fonts'),
    dataDir,
  });
  const stats = { papers: 0, pages: 0, anonymous: 0, reviews: 0 };
  try {
    const root = join(dataDir, '试写手稿.zufe');
    let saved = await service.create(root, { title: '试写论文' });
    const sample = sandboxProject();
    for (let i = 0; i < count; i++) {
      const marker = 'CASE' + String(i).padStart(5, '0') + 'Z';
      const token = labels[(13 * i + Math.floor(i / labels.length)) % labels.length];
      const mode = i % degrees.length;
      const anonymous = i % 2 === 1;
      const report = mode === 1 || mode === 2 ? mode : 0;
      const width = widths[i % widths.length];
      const style = reviews[i % reviews.length];
      let p = opened(sample).draft.paper;
      Object.assign(p.info, {
        degree: degrees[mode],
        'report-style': report,
        anonymous,
        'review-form': style,
        title: '观察 ' + marker,
      });
      // A unique body string (independent of cover metadata) catches stale output.
      const line = '本次观测' + marker;
      p.chapters.find((c) => c.kind === 'body')!.text +=
        '\n\n## 新增统计\n\n' + line + '。分析 $x_i^2$，另见 [@gateA; @gateB]。';
      const table = p.tables![0];
      const rows = [
        ['时间', '登记', '金额'],
        ['周一', token, '120'],
        ['周二', '乙', '150'],
        ['周三', '丙', '180'],
      ];
      let grid = alignCells(sheetFor(rows), { left: 2, right: 2, top: 1, bottom: 3 }, 'right');
      const layout = Math.floor(i / 3) % 3;
      if (layout === 1) grid = mergeCells(grid, { left: 0, right: 0, top: 1, bottom: 2 });
      if (layout === 2) grid = setDiagonal(grid, { row: 0, column: 0 }, i % 2 ? 'down' : 'up', '姓名');
      p = upsertTable(p, { ...table, ...grid }, table.key);
      const at = (kind: string) => targets(p).find((t) => t.kind === kind && t.chapterId)!;
      p = setFigureCaption(p, at('figure'), '插图 ' + token, width);
      p = setTableCaption(p, at('table'), '统计 ' + token);
      p = setBlockCaption(p, at('code'), '程序 ' + token);
      const first = writePaper(p, true);
      assert.deepEqual(
        writingIssues(p, first.references, first.issues).filter((a) => a.severity === 'error'),
        [],
        marker,
      );
      await service.save({ ...saved, files: first.files, assets: sample.assets });
      saved = await service.open(root);
      assert.equal(saved.draft, undefined);
      p = readPaper(saved.files, saved.assets);
      assert.deepEqual({ ...writePaper(p, true).files }, { ...first.files }, marker);
      assert.equal(at('figure').width ?? 100, width);
      assert.equal(at('figure').title, '插图 ' + token);
      assert.equal(at('table').title, '统计 ' + token);
      assert.equal(at('code').caption, '程序 ' + token);
      assert.equal(p.tables![0].rows[1][1], token);
      const output = join(dataDir, '结果 ' + marker + '.pdf');
      const result = await service.exportPdf(saved, output);
      assert.ok(result.pdf, JSON.stringify(result.issues));
      assert.equal(!!result.reviewPath, style === 'separate' || (style === 'append' && anonymous), marker);
      if (result.reviewPath) {
        const sheet = await extract(await readFile(result.reviewPath));
        assert.ok(sheet.pages > 0 && sheet.text.includes(marker), marker);
        // Graduate review sheets identify the discipline, not the author.
        const field = degrees[mode] === 'bachelor' ? 'author' : 'major';
        assert.ok(sheet.text.includes(String(p.info[field])), marker + ' ' + field);
        stats.reviews++;
      }
      const bytes = await readFile(output);
      assert.ok(bytes.equals(Buffer.from(result.pdf, 'base64')));
      const { text, pages } = await extract(bytes);
      assert.ok(text.includes(line), marker);
      assert.equal(text.includes('感谢参与计数练习'), !anonymous && !report, marker);
      assert.ok(text.includes('插图') && text.includes('统计') && text.includes('程序'), marker);
      if (anonymous) {
        for (const field of ['author', 'supervisor', 'student-id'])
          assert.ok(!text.includes(String(p.info[field])), marker + ' ' + field);
        stats.anonymous++;
      }
      stats.pages += pages;
      stats.papers++;
      if (stats.papers % 30 === 0 || stats.papers === count) console.log(JSON.stringify(stats));
      await rm(output);
      if (result.reviewPath) await rm(result.reviewPath);
    }
  } finally {
    service.dispose();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 4 });
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
