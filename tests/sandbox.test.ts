import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { opened } from '../studio/src/browser/project-session';
import { targets, visibleChapters, writePaper, unusedBibliography } from '../studio/src/common/document';
import { manuscriptNames } from '../studio/src/common/names';
import { isSandbox } from '../studio/src/common/protocol';
import { sandboxProject } from '../studio/src/common/sandbox';
import { Service } from '../studio/src/node/service';

test('a new sandbox resets content, assets, references, metadata and the editor identity', () => {
  const first = sandboxProject();
  const baseline = structuredClone(first);
  const { paper } = opened(first).draft;
  assert.ok(isSandbox(first.root));
  assert.equal(isSandbox('/Users/student/zufe-sandbox:project'), false);
  assert.deepEqual(unusedBibliography(paper), []);
  assert.deepEqual(writePaper(paper).issues, []);
  const names = manuscriptNames(paper);
  const body = paper.chapters.map((c) => names.display(c.text)).join('\n');
  for (const name of ['入口示意图', '每日人数', '均值计算', '日均人数']) {
    assert.ok(body.includes('{@' + name + '}'), name);
    assert.ok(body.includes(' @' + name + '。'), name);
  }
  assert.equal(targets(paper).find((t) => t.kind === 'figure')?.width, 75);
  first.files['index.typ'] = '';
  first.assets[0].data = '';
  paper.tables![0].rows[1][1] = '999';
  paper.info.author = '临时练习';
  paper.blocks![0].source = 'changed';
  const fresh = sandboxProject();
  assert.notEqual(first.root, fresh.root);
  assert.deepEqual({ ...fresh, root: first.root }, baseline);
  const exercise = opened(sandboxProject(true)).draft;
  assert.equal(exercise.assets.length, 0);
  assert.equal(exercise.paper.bib, '');
  assert.ok(exercise.paper.chapters.every((chapter) => !chapter.text.trim()));
  assert.ok(!exercise.paper.tables?.length && !exercise.paper.blocks?.length);
});

const typst = resolve('runtime/typst', process.platform === 'win32' ? 'typst.exe' : 'typst');
const fonts = resolve(process.env.ZUFE_FONT_PATH || '.cache/fonts');

test(
  'the outline and real PDF hide exactly the same protected parts across all five formats',
  {
    skip: !existsSync(typst) || !existsSync(fonts) ? 'Requires prepared runtime and authorized fonts' : false,
  },
  async (t) => {
    const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const dataDir = await mkdtemp(join(tmpdir(), 'zufe-practice-render-'));
    const service = new Service({ template: resolve('resources/template'), typst, fonts, dataDir });
    t.after(async () => {
      service.dispose();
      await rm(dataDir, { recursive: true, force: true });
    });
    const sample = sandboxProject();
    const { paper } = opened(sample).draft;
    const thanks = paper.chapters.find((c) => c.kind === 'acknowledgements')!;
    for (const [degree, style] of [
      ['bachelor', 0],
      ['bachelor', 1],
      ['bachelor', 2],
      ['master', 0],
      ['doctor', 0],
    ] as const) {
      for (const anonymous of [true, false]) {
        Object.assign(paper.info, { degree, 'report-style': style, anonymous });
        const shown = !anonymous && style === 0;
        const label = JSON.stringify({ degree, style, anonymous });
        assert.equal(visibleChapters(paper).includes(thanks), shown, label);
        const { files, issues } = writePaper(paper, true);
        assert.deepEqual(issues, [], label);
        assert.equal(files[thanks.path], sample.files[thanks.path], label);
        const render = await service.render({ ...sample, files });
        assert.deepEqual(render.issues, [], label);
        const pdf = getDocument({
          data: new Uint8Array(Buffer.from(render.pdf!, 'base64')),
          useSystemFonts: false,
        });
        try {
          const doc = await pdf.promise;
          const pages = await Promise.all(
            Array.from({ length: doc.numPages }, async (_, i) => {
              const text = await (await doc.getPage(i + 1)).getTextContent();
              return text.items.map((item) => ('str' in item ? item.str : '')).join('');
            }),
          );
          const text = pages.join('').replace(/\s/g, '');
          assert.equal(text.includes('感谢参与计数练习'), shown, label);
          assert.ok(text.includes('周三比周一多了60人次'), label);
          assert.ok(text.includes('图书馆入口位置') && text.includes('三个观测日的入馆人数'), label);
          assert.ok(text.includes('计算三天的平均入馆人数'), label);
        } finally {
          await pdf.destroy();
        }
      }
    }
  },
);
