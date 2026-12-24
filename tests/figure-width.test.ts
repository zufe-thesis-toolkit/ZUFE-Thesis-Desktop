import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { figureBoxes } from '../studio/src/browser/pdf-figures';
import {
  blank,
  draftPaper,
  readPaper,
  renameImage,
  restorePaper,
  setFigureCaption,
  targets,
  withAssets,
  writePaper,
} from '../studio/src/common/document';
import { imageWidth } from '../studio/src/common/images';
import type { Paper } from '../studio/src/common/protocol';
import { materialize } from '../studio/src/node/files';

const intro = 'article/introduction.typ';
const body = (p: Paper) => p.chapters.find((c) => c.path === intro)!;
const pictures = (p: Paper) => targets(p).filter((t) => t.kind === 'figure');
const save = (p: Paper) => {
  const { issues, files } = writePaper(p);
  assert.deepEqual(issues, []);
  return files;
};

test('figure widths accept student input but cannot escape the page or inject Typst', () => {
  assert.equal(imageWidth(' ７５ ％ '), 75);
  assert.equal(imageWidth('100%'), 100);
  assert.equal(imageWidth(1), 1);
  for (const raw of [
    '',
    '自动',
    '8cm',
    '25.5',
    '０',
    '1mm',
    '0',
    '-50',
    '101%',
    '16.1cm',
    '161mm',
    'NaN',
    '1e2',
    'Infinity',
    '6.3in',
    '500pt',
    '+1%',
    '8em',
    '50px',
    '100%%',
    '75%); panic()',
    '90%#',
    '100\n% #include',
  ]) {
    assert.equal(imageWidth(raw), undefined, raw);
  }
});

for (const ext of ['png', 'svg', 'webp', 'jpg', 'typ'])
  test('independent widths survive caption edits, renames and save/reopen for ' + ext, () => {
    const file = 'assets/photo.' + ext;
    const base = withAssets(readPaper(blank({})), [file]);
    body(base).text = '{@fig-photo}\n\n{@fig-photo}\n\n见 @fig-photo。';
    const a = setFigureCaption(base, pictures(base)[0], '局部', 50);
    const b = setFigureCaption(a, pictures(a)[1], '整体', 75);
    assert.throws(() => setFigureCaption(b, pictures(b)[0], '局部', 101), /宽度/);
    assert.deepEqual(
      pictures(base).map((x) => x.width),
      [undefined, undefined],
    );
    const c = renameImage(b, file, 'assets/示意图.' + ext);
    body(c).text = '新增段落\n\n' + body(c).text;
    const restored = restorePaper(JSON.parse(JSON.stringify(draftPaper(c))), base);
    const files = save(restored);
    assert.match(files[intro], ext === 'typ' ? /scale\(75%/ : /width: 75%/);
    const reopened = readPaper(files);
    assert.deepEqual(
      pictures(reopened).map((x) => [x.title, x.width]),
      [
        ['局部', 50],
        ['整体', 75],
      ],
    );
    assert.equal(body(reopened).text, body(c).text);
    assert.deepEqual(save(reopened), files);
    const changed = setFigureCaption(reopened, pictures(reopened)[0], '局部细节');
    const reset = setFigureCaption(changed, pictures(changed)[1], '整体', 100);
    const result = save(reset);
    assert.doesNotMatch(result[intro], /75%/);
    assert.deepEqual(
      pictures(readPaper(result)).map((x) => [x.title, x.width]),
      [
        ['局部细节', 50],
        ['整体', undefined],
      ],
    );
  });

test('Quarto-style percentage placement preserves custom native image code', () => {
  const files = blank({});
  files[intro] =
    '= 引言 <sec-intro>\n\n#figure(image("../assets/a.png", width: 60.5%), caption: [图 A]) <fig-a>\n\n#figure(image("../assets/b.png", width: 60%, height: 10cm), caption: [图 B]) <fig-b>\n';
  const p = readPaper(files);
  assert.ok(pictures(p).every((t) => !t.assetPath));
  assert.match(body(p).text, /\{=typst\}/);
  assert.deepEqual(save(p), files);
  body(p).text += ' \n\n![图名](assets/c.png){#fig-third width=90%}';
  assert.match(save(p)[intro], /width: 90% .*caption: \[图名\]\) <fig-third>/);
  body(p).text = '![图名](assets/c.png){#fig-third width=125%}';
  assert.ok(writePaper(p).issues.some((i) => i.message.includes('宽度')));
});

const typst = resolve('runtime/typst', process.platform === 'win32' ? 'typst.exe' : 'typst');
const fonts = resolve(process.env.ZUFE_FONT_PATH || '.cache/fonts');
test(
  'the rendered thesis scales the original sizes for both SVG and fixed-size vector drawing widths',
  { skip: (!existsSync(typst) || !existsSync(fonts)) && 'requires compiler and licensed fonts' },
  async (t) => {
    const path = await mkdtemp(join(tmpdir(), 'zufe-figure-width-'));
    t.after(() => rm(path, { recursive: true, force: true }));
    await cp(resolve('resources/template'), path, { recursive: true });
    let p = withAssets(readPaper(blank({ title: '图宽校验' })), [
      'assets/photo.svg',
      'assets/chart.typ',
      'assets/wide.svg',
      'assets/tall.svg',
    ]);
    body(p).text = '{@fig-photo}\n\n{@fig-chart}\n\n{@fig-wide}\n\n{@fig-tall}';
    p = setFigureCaption(p, pictures(p)[0], '插图', 75);
    p = setFigureCaption(p, pictures(p)[1], '流程图', 50);
    p = setFigureCaption(p, pictures(p)[2], '宽图', 50);
    p = setFigureCaption(p, pictures(p)[3], '长图', 50);
    const entries = new Map(
      Object.entries(save(p)).map(([file, content]) => [file, Buffer.from(content)] as const),
    );
    entries.set(
      'assets/photo.svg',
      Buffer.from(
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="20"><rect width="100" height="20"/></svg>',
      ),
    );
    entries.set(
      'assets/chart.typ',
      Buffer.from('#rect(width:144mm, height:28.8mm, fill:red, stroke:none)[#text(size: 9pt)[Flow]]'),
    );
    for (const [name, w, h] of [
      ['wide', 4000, 400],
      ['tall', 400, 4000],
    ]) {
      entries.set(
        'assets/' + name + '.svg',
        Buffer.from(
          '<svg xmlns="http://www.w3.org/2000/svg" width="' +
            w +
            '" height="' +
            h +
            '"><rect width="' +
            w +
            '" height="' +
            h +
            '"/></svg>',
        ),
      );
    }
    await materialize(path, entries);
    const data = execFileSync(
      typst,
      ['compile', '--ignore-system-fonts', '--font-path', fonts, 'index.typ', '-'],
      { cwd: path, maxBuffer: 10 * 1024 * 1024 },
    );
    const { getDocument, OPS, Util } = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const task = getDocument({ data: new Uint8Array(data) });
    t.after(() => task.destroy());
    const pdf = await task.promise;
    const sizes = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      for (const b of await figureBoxes(pdf, i, { OPS, Util }))
        sizes.push([Math.round((b.right - b.left) * 210), Math.round((b.bottom - b.top) * 297)]);
    }
    assert.deepEqual(sizes, [
      [20, 4],
      [72, 14],
      [80, 8],
      [10, 95],
    ]);
  },
);
