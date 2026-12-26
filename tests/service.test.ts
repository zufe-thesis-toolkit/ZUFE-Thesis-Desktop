import { strict as assert } from 'node:assert';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { sandboxProject } from '../studio/src/common/sandbox';
import { opened } from '../studio/src/browser/project-session';
import type { Draft, Files } from '../studio/src/common/protocol';
import { downloadFolder, supportsDownload } from '../studio/src/node/font-download';
import { chooseFonts, families, type LocatedFace } from '../studio/src/node/font-sources';
import { diagnostics } from '../studio/src/node/compiler';
import { describe, scan } from '../studio/src/node/files';
import { Service } from '../studio/src/node/service';

const win = process.platform === 'win32';
const typst = resolve('runtime/typst', win ? 'typst.exe' : 'typst');
const template = resolve('resources/template');
const fonts = resolve(process.env.ZUFE_FONT_PATH || '.cache/fonts');
const chapter = 'article/第一章.typ';
test('Typst diagnostics match chapter paths on Windows and macOS', () => {
  const location = ':3:1: error: unknown variable: broken';
  for (const [work, file] of [
    ['C:\\temp\\project', '\\\\?\\C:\\temp\\project\\article\\第一章.typ'],
    ['C:/temp/project', '//?/c:/temp/project/' + chapter],
    ['//server/share/project', '//?/UNC/server/share/project/' + chapter],
    ['/tmp/project', '/tmp/project/' + chapter],
    ['/tmp/project', chapter],
  ]) {
    assert.equal(diagnostics(file + location, work)[0].path, chapter);
  }
  assert.equal(diagnostics('/tmp/project2/x.typ' + location, '/tmp/project')[0].path, '/tmp/project2/x.typ');
});

const source = (review = 'none', anonymous = false): Files => ({
  'index.typ':
    '#import ".zufe/lib.typ": thesis\n' +
    '#show: thesis.with(info: (title: "我的测试", author: "示例作者", degree: "bachelor", review-form: "' +
    review +
    '", anonymous: ' +
    anonymous +
    '))\n#include "' +
    chapter +
    '"\n',
  [chapter]: '= 第一章\n\n初稿。\n',
  'references.bib': '',
});

async function fixture(t: TestContext) {
  const work = await mkdtemp(join(tmpdir(), 'zufe-test-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const root = join(work, '论文 ①.zufe');
  const options = { template, typst, dataDir: join(work, 'private'), fonts };
  const service = new Service(options);
  const empty = await service.create(root, { title: '我的测试' });
  const project = await service.save({ ...empty, files: source() });
  return { work, root, options, service, project };
}

test('the sandbox cannot save, export, read project assets or replace a real recovery draft', async (t) => {
  const { work, root, project, options, service } = await fixture(t);
  const real = opened(project).draft;
  real.paper.chapters[0].text = '保留真实草稿';
  await service.draft(root, project.revision, real);
  const before = await readdir(join(options.dataDir, 'drafts'));
  const sample = sandboxProject();
  const { draft } = opened(sample);
  const blocked = /请先打开论文/;
  await assert.rejects(service.save(sample), blocked);
  await assert.rejects(service.saveInfo(sample.root, sample.revision, draft.paper.info, draft), blocked);
  await assert.rejects(service.draft(sample.root, sample.revision, draft), blocked);
  await assert.rejects(service.exportPdf(sample, join(work, 'sandbox.pdf')), blocked);
  await assert.rejects(service.asset(sample.root, sample.assets[0].path), blocked);
  await service.releaseSandbox(sample.root);
  assert.deepEqual(await readdir(join(options.dataDir, 'drafts')), before);
  assert.equal(existsSync(join(work, 'sandbox.pdf')), false);
  assert.deepEqual((await service.open(root)).draft?.paper.chapters, real.paper.chapters);
  assert.deepEqual((await service.open(root)).files, project.files);
});

test(
  'the bundled sandbox and clean exercises compile with no filesystem project',
  {
    skip: !existsSync(typst) || !existsSync(fonts) ? 'Requires prepared runtime and authorized fonts' : false,
  },
  async (t) => {
    const { service, root, project } = await fixture(t);
    for (const sample of [sandboxProject(), sandboxProject(true)]) {
      const rendered = await service.render(sample);
      assert.deepEqual(rendered.issues, []);
      assert.equal(Buffer.from(rendered.pdf!, 'base64').subarray(0, 5).toString(), '%PDF-');
      await service.releaseSandbox(sample.root);
    }
    assert.deepEqual((await service.open(root)).files, project.files);
  },
);

test('manual saves preserve unsaved drafts privately, persist images, and reject stale sessions', async (t) => {
  const { root, service, project, options } = await fixture(t);
  const picture = { path: 'assets/示意 图.svg', name: '示意 图', data: Buffer.from('<svg/>').toString('base64') };
  const draft: Draft = { paper: { info: { title: '草稿' }, chapters: [], bib: '' }, assets: [picture] };
  await service.draft(root, project.revision, draft);
  assert.equal(await readFile(join(root, chapter), 'utf8'), source()[chapter]);
  assert.deepEqual((await new Service(options).open(root)).draft, draft);
  assert.equal(existsSync(join(root, '.thesis')), false);
  assert.equal(existsSync(join(root, '.zufe/fonts')), false);
  const files = { ...project.files, [chapter]: '= 已保存' };
  const saved = await service.save({ ...project, files, assets: [picture] });
  assert.equal(saved.draft, undefined);
  assert.equal((await service.open(root)).draft, undefined);
  assert.equal(await service.asset(root, picture.path), picture.data);
  assert.deepEqual(saved.assets, [{ path: picture.path, name: picture.name }]);
  assert.notEqual(project.revision, saved.revision);
  assert.deepEqual((await service.open(root)).files, files);
  await assert.rejects(service.save(project), /其他地方修改/);
  await writeFile(join(root, chapter), '外部编辑');
  await assert.rejects(service.save(saved), /其他地方修改/);
  assert.equal(await readFile(join(root, chapter), 'utf8'), '外部编辑');
});

test('invalid or conflicting project paths are never written', async (t) => {
  const { root, service, project, work } = await fixture(t);
  await assert.rejects(service.create(root, { title: '已有内容' }), /空文件夹/);
  await assert.rejects(service.asset(root, 'assets/../../other.png'), /路径/);
  await assert.rejects(
    service.save({ ...project, files: { ...source(), 'article/../../escape.typ': '#' } }),
    /无法写入/,
  );
  await assert.rejects(service.save({ ...project, files: { ...source(), '.zufe/lib.typ': 'bad' } }), /无法写入/);
  for (const key of [
    'article/CON.typ',
    'article/bad:ads.typ',
    'article/..\\escape.typ',
    'article/.hidden/file.typ',
  ]) {
    await assert.rejects(service.save({ ...project, files: { ...source(), [key]: 'bad' } }), /无法写入/);
  }
  await assert.rejects(
    service.save({ ...project, files: { ...source(), 'article/ABC.typ': '', 'article/abc.typ': '' } }),
    /同名/,
  );
  await assert.rejects(service.exportPdf(project, join(root, 'index.typ')), /pdf/);
  for (const folder of ['assets', 'article', '.zufe', '.git']) {
    const output = join(root, folder, 'source.pdf');
    await assert.rejects(service.exportPdf(project, output), /资源.*另选位置/);
    assert.equal(existsSync(output), false);
  }
  assert.equal(existsSync(join(work, 'escape.typ')), false);
  if (!win) {
    await symlink(work, join(root, 'assets'));
    await assert.rejects(service.asset(root, 'assets/not-an-image.png'), /文件夹不可用/);
    await rm(join(root, 'assets'));
    await symlink(join(root, '.zufe'), join(work, 'alias'));
    await assert.rejects(service.exportPdf(project, join(work, 'alias', 'source.pdf')), /资源/);
    await symlink(work, join(root, 'article', 'escape'));
    await assert.rejects(service.open(root), /链接/);
    await rm(join(root, 'article', 'escape'));
  }
  await mkdir(join(root, '.thesis'));
  await assert.rejects(service.open(root), /旧版/);
});

test('simultaneous saves cannot overwrite a newer revision', async (t) => {
  const { service, project, options } = await fixture(t);
  const second = new Service(options);
  await second.open(project.root);
  const saves = [service, second].map((client, i) =>
    client.save({ ...project, files: { ...source(), [chapter]: i ? '二' : '一' } }),
  );
  const statuses = await Promise.allSettled(saves);
  assert.deepEqual(
    statuses.map((s) => s.status),
    ['fulfilled', 'rejected'],
  );
  assert.equal((await service.open(project.root)).files[chapter], '一');
});

test(
  'preview uses unsaved native sources and reports a chapter error without touching disk',
  { skip: !existsSync(typst) && 'run npm run prepare:runtime' },
  async (t) => {
    const { service, project, root, work } = await fixture(t);
    const actualTemp = join(work, 'temporary directory');
    const alias = join(work, 'alias');
    await mkdir(actualTemp);
    await symlink(actualTemp, alias, win ? 'junction' : 'dir');
    const key = win ? 'TEMP' : 'TMPDIR';
    const previous = process.env[key];
    process.env[key] = alias;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    const preview = await service.render({
      ...project,
      files: { ...source(), [chapter]: '= 第一章\n\n修改后。' },
    });
    assert.ok(preview.pdf, JSON.stringify(preview.issues));
    assert.equal(Buffer.from(preview.pdf, 'base64').subarray(0, 5).toString(), '%PDF-');
    assert.equal(await readFile(join(root, chapter), 'utf8'), source()[chapter]);
    assert.equal(
      (await readdir(root)).some((n) => n.endsWith('.pdf')),
      false,
    );
    const error = await service.render({ ...project, files: { ...source(), [chapter]: '= 第一章\n\n#broken()' } });
    assert.equal(error.pdf, undefined);
    assert.ok(
      error.issues.some((i) => i.path === chapter && i.line === 3 && i.severity === 'error'),
      JSON.stringify(error.issues),
    );
  },
);

test(
  'real fonts, PDF and review export preserve existing annotated copies and respect anonymous mode',
  { skip: !(existsSync(typst) && existsSync(fonts)) && 'requires runtime and local ZUFE_FONT_PATH' },
  async (t) => {
    const { service, project, root, work, options } = await fixture(t);
    const imported = new Service({ ...options, fonts: undefined });
    assert.ok((await imported.importFonts(fonts)).every((f) => f.available));
    assert.equal(existsSync(join(root, '.zufe/fonts')), false);
    const path = join(work, '论文.pdf');
    const review = join(work, '论文-review.pdf');
    const first = await service.exportPdf({ ...project, files: source('append', true) }, path);
    assert.equal(first.reviewPath, review, JSON.stringify(first.issues));
    assert.ok((await readFile(review)).includes('% ZUFE-Thesis-Typst review'));
    const normal = await service.exportPdf(project, path);
    assert.ok(normal.pdf, JSON.stringify(normal.issues));
    assert.equal(existsSync(review), false);
    const original = await readFile(path);
    await writeFile(review, '已批注');
    const blocked = await service.exportPdf({ ...project, files: source('separate') }, path);
    assert.ok(blocked.issues.some((i) => i.message.includes('批注')));
    assert.equal(await readFile(review, 'utf8'), '已批注');
    assert.deepEqual(await readFile(path), original);
  },
);

test(
  'missing template fonts allow an explicitly marked draft but never replace a submitted PDF',
  { skip: !existsSync(typst) && 'run npm run prepare:runtime' },
  async (t) => {
    const { options, root, project, work } = await fixture(t);
    const service = new Service({ ...options, fonts: undefined });
    await service.open(root);
    const missing = (await service.fonts()).filter((f) => !f.available && !f.optional);
    if (!missing.length) return t.skip('all template fonts are installed on this computer');
    assert.ok(missing.every((f) => supportsDownload(f.name)));
    const preview = await service.render(project);
    assert.ok(preview.pdf, JSON.stringify(preview.issues));
    assert.ok(preview.issues.some((i) => i.severity === 'warning' && i.message.includes(missing[0].name)));
    const path = join(work, '正式稿.pdf');
    await writeFile(path, '旧稿');
    const result = await service.exportPdf(project, path);
    assert.equal(result.pdf, undefined);
    assert.ok(result.issues.some((i) => i.severity === 'error' && i.message.includes('字体')));
    assert.equal(await readFile(path, 'utf8'), '旧稿');
  },
);

test(
  'failed review compilation and failed publication both preserve the last pair of files',
  { skip: !(existsSync(typst) && existsSync(fonts)) && 'requires runtime and local ZUFE_FONT_PATH' },
  async (t) => {
    const { service, project, work } = await fixture(t);
    const path = join(work, '导出.pdf');
    const review = join(work, '导出-review.pdf');
    const files = source('separate');
    assert.equal((await service.exportPdf({ ...project, files }, path)).reviewPath, review);
    const original = await readFile(path);
    const sheet = await readFile(review);
    files['index.typ'] += '\n#if sys.inputs.at("zufe-output", default: "") == "review" { panic("评阅表出错") }';
    assert.equal((await service.exportPdf({ ...project, files }, path)).pdf, undefined);
    assert.deepEqual(await readFile(path), original);
    assert.deepEqual(await readFile(review), sheet);
    await rm(path);
    await mkdir(path);
    assert.equal((await service.exportPdf(project, path)).pdf, undefined);
    assert.deepEqual(await readFile(review), sheet);
  },
);

const builtins = [
  'Latin Modern Math',
  'Latin Modern Mono 12',
  'Latin Modern Mono 9',
  'Latin Modern Sans',
  'Times New Roman',
];
test(
  'a fresh offline install exposes the five bundled families without a project or private font downloads',
  { skip: !existsSync(typst) && 'run npm run prepare:runtime' },
  async (t) => {
    const dataDir = await mkdtemp(join(tmpdir(), 'zufe-offline-'));
    t.after(() => rm(dataDir, { recursive: true, force: true }));
    const service = new Service({ template, typst, runtime: resolve('runtime'), dataDir });
    const status = await service.fonts();
    assert.deepEqual(
      status
        .filter((f) => f.available && f.bundled)
        .map((f) => f.name)
        .sort(),
      builtins,
    );
    assert.equal(existsSync(join(dataDir, 'fonts')), false);
  },
);

const sample = process.env.ZUFE_TYPST_SAMPLE;
test(
  'all five upstream examples, anonymous copies and review sheets match native PDFs with five bundled families',
  { skip: !sample && 'set ZUFE_TYPST_SAMPLE to the v2.0.7 upstream checkout with verified reference PDFs' },
  async (t) => {
    const upstream = resolve(sample!);
    const reference = join(upstream, 'output/pdf/v2.0.7');
    const work = await mkdtemp(join(tmpdir(), 'zufe-parity-'));
    t.after(() => rm(work, { recursive: true, force: true }));
    const dataDir = join(work, 'private');
    const imported = join(dataDir, 'fonts');
    await mkdir(imported, { recursive: true });
    // The upstream checkout also has Times and Latin Modern. Keep those out of
    // the test project so that only the packaged runtime can provide them.
    const chinese = ['simfang.ttf', 'simhei.ttf', 'simkai.ttf', 'simli.ttf', 'simsun.ttf'];
    for (const file of chinese) await cp(join(upstream, '.zufe/fonts', file), join(imported, file));
    const service = new Service({
      template: resolve('runtime/template'),
      runtime: resolve('runtime'),
      typst,
      dataDir,
    });
    const original = describe(await scan(upstream));
    const root = join(work, '副本.zufe');
    const empty = await service.create(root, { title: '副本' });
    await service.save({ ...empty, files: original.files });
    await cp(join(upstream, 'assets'), join(root, 'assets'), { recursive: true });
    const project = await service.open(root);
    const status = await service.fonts();
    assert.ok(
      status.every((f) => f.available),
      JSON.stringify(status),
    );
    assert.deepEqual(
      status
        .filter((f) => f.bundled)
        .map((f) => f.name)
        .sort(),
      builtins,
    );
    assert.deepEqual(
      status
        .filter((f) => !f.bundled)
        .map((f) => f.name)
        .sort(),
      ['FangSong', 'KaiTi', 'LiSu', 'SimHei', 'SimSun'],
    );
    for (const key of ['bachelor', 'practice-1', 'practice-2', 'master', 'doctor']) {
      const practice = key.startsWith('practice-');
      for (const anonymous of [false, true]) {
        const name = key + (anonymous ? '-anonymous' : '');
        const entry = project.files['index.typ']
          .replace('degree: "bachelor"', 'degree: "' + (practice ? 'bachelor' : key) + '"')
          .replace('report-style: 0', 'report-style: ' + (practice ? key.at(-1) : '0'))
          .replace('anonymous: false', 'anonymous: ' + anonymous);
        const snapshot = { ...project, files: { ...project.files, 'index.typ': entry } };
        const result = await service.exportPdf(snapshot, join(work, name + '.pdf'));
        assert.ok(result.pdf, JSON.stringify(result.issues));
        assert.ok((await service.render(snapshot)).pdf === result.pdf, name + ' preview');
        assert.equal(!!result.reviewPath, anonymous);
        for (const suffix of anonymous ? ['.pdf', '-review.pdf'] : ['.pdf']) {
          const file = name + suffix;
          const expected = await readFile(join(reference, file));
          assert.ok(expected.equals(await readFile(join(work, file))), file);
        }
      }
    }
    assert.deepEqual((await readdir(imported)).sort(), chinese);
    assert.equal(existsSync(join(root, '.zufe/fonts')), false);
  },
);

test('choices are independent, incomplete Times faces cannot be mixed, and missing sources fall back', () => {
  const faces: LocatedFace[] = [
    { family: 'SimSun', variant: 'Normal400', source: 'downloaded', path: 'download-song' },
    { family: 'SimSun', variant: 'Normal400', source: 'system', path: 'local-song' },
    { family: 'SimHei', variant: 'Normal400', source: 'downloaded', path: 'download-hei' },
    { family: 'SimHei', variant: 'Normal400', source: 'system', path: 'local-hei' },
    ...['Normal400', 'Normal700', 'Italic400', 'Italic700'].map((variant, i) => ({
      family: 'Times New Roman',
      variant,
      source: i < 2 ? ('system' as const) : ('imported' as const),
      path: 'times' + i,
    })),
  ];
  const picked = chooseFonts(faces, { SimSun: 'downloaded', SimHei: 'system' });
  assert.deepEqual(picked.files, ['download-song', 'local-hei']);
  assert.equal(picked.fonts.find((f) => f.name === 'Times New Roman')?.available, false);
  assert.deepEqual(chooseFonts(faces, { SimSun: 'system', SimHei: 'project' }).files, ['local-song', 'local-hei']);
  assert.equal(families.length, 10);
  assert.ok(families.every(supportsDownload));
});

test(
  'bundled font choices are immutable, non-bundled preferences persist independently',
  { skip: !(existsSync(typst) && existsSync(fonts)) && 'requires runtime and local fonts' },
  async (t) => {
    const { root, project, options } = await fixture(t);
    const runtime = resolve('runtime');
    await mkdir(options.dataDir, { recursive: true });
    // Earlier versions allowed switching built-in fonts. Ignore those preferences.
    await writeFile(join(options.dataDir, 'font-sources.json'), JSON.stringify({ 'Times New Roman': 'system' }));
    const service = new Service({ ...options, runtime });
    const dir = join(root, '.zufe/fonts');
    await mkdir(dir, { recursive: true });
    await cp(join(fonts, 'simhei.ttf'), join(dir, 'simhei.ttf'));
    await service.open(root);
    const list = await service.fonts();
    const protectedFonts = list.filter((font) => font.bundled);
    assert.equal(protectedFonts.length, 5);
    for (const font of protectedFonts) {
      assert.deepEqual(font.sources, ['bundled']);
      assert.equal(font.selected, 'bundled');
      assert.equal(font.preference, undefined);
      for (const source of ['system', 'downloaded', 'bundled', 'auto'] as const)
        await assert.rejects(service.selectFont(font.name, source), /内置字体/);
      await assert.rejects(service.downloadFont(font.name), /内置字体/);
    }
    const original = await service.render(project);
    assert.ok(original.pdf);
    await service.selectFont('SimSun', 'imported');
    await service.selectFont('SimHei', 'project');
    const practice = await service.fonts(true);
    assert.equal(
      practice.some((f) => f.sources.includes('project')),
      false,
    );
    await assert.rejects(service.selectFont('SimHei', 'project', true), /来源不可用/);
    assert.equal((await service.fonts()).find((f) => f.name === 'SimHei')?.selected, 'project');
    const restarted = new Service({ ...options, runtime });
    await restarted.open(root);
    const restored = await restarted.fonts();
    assert.equal(restored.find((f) => f.name === 'SimSun')?.preference, 'imported');
    assert.equal(restored.find((f) => f.name === 'SimHei')?.selected, 'project');
    await rm(dir, { recursive: true });
    const fallback = (await restarted.fonts()).find((f) => f.name === 'SimHei')!;
    assert.equal(fallback.preference, 'project');
    assert.equal(fallback.selected, 'imported');
    await assert.rejects(restarted.selectFont('SimHei', 'project'), /来源不可用/);
    await assert.rejects(restarted.selectFont('../bad', 'auto'), /来源不可用/);
    const reset = await restarted.selectFont('SimSun', 'auto');
    assert.equal(reset.find((f) => f.name === 'SimSun')?.preference, undefined);
    assert.equal(reset.find((f) => f.name === 'SimHei')?.preference, 'project');
    assert.equal((await restarted.render(project)).pdf, original.pdf);
  },
);

test(
  'downloaded Chinese faces work alongside the fixed offline fonts after restart',
  { skip: process.env.ZUFE_TEST_FONT_DOWNLOAD !== '1' && 'requires authorized font download tests' },
  async (t) => {
    const { options, root, project, work } = await fixture(t);
    const config = { ...options, fonts: undefined, runtime: resolve('runtime') };
    const service = new Service(config);
    await service.open(root);
    for (const { name, bundled } of await service.fonts()) {
      if (bundled) continue;
      const items = await service.downloadFont(name);
      assert.equal(items.find((f) => f.name === name)?.selected, 'downloaded', name);
    }
    const again = new Service(config);
    await again.open(root);
    const items = await again.fonts();
    assert.ok(items.every((f) => f.available && f.selected === (f.bundled ? 'bundled' : 'downloaded')));
    const output = await again.exportPdf(project, join(work, '字体验证.pdf'));
    assert.ok(output.pdf, JSON.stringify(output.issues));
    assert.equal(existsSync(join(root, '.zufe/fonts')), false);
    const damaged = join(downloadFolder(options.dataDir, 'SimHei'), 'simhei.ttf');
    const bytes = await readFile(damaged);
    bytes[bytes.length - 1] ^= 1;
    await writeFile(damaged, bytes);
    const fallback = (await again.fonts()).find((f) => f.name === 'SimHei')!;
    assert.equal(fallback.preference, 'downloaded');
    assert.notEqual(fallback.selected, 'downloaded');
    assert.ok(!fallback.sources.includes('downloaded'));
  },
);

test('metadata autosave rebases the protected draft without publishing an unfinished chapter', async (t) => {
  const { root, service, project, options } = await fixture(t);
  const { readPaper } = await import('../studio/src/common/document');
  const paper = readPaper(project.files);
  paper.info.author = '新作者';
  paper.chapters[0].text = '未完成 @unknown';
  const draft = { paper, assets: [] };
  const next = await service.saveInfo(root, project.revision, paper.info, draft);
  assert.match(next.files['index.typ'], /新作者/);
  assert.equal(next.files[chapter], project.files[chapter]);
  assert.equal((await new Service(options).open(root)).draft?.paper.chapters[0].text, paper.chapters[0].text);
  await assert.rejects(service.saveInfo(root, project.revision, paper.info, null), /其他地方修改/);
  await writeFile(join(root, chapter), '外部更新');
  await assert.rejects(service.saveInfo(root, next.revision, paper.info, null), /其他地方修改/);
  assert.equal(await readFile(join(root, chapter), 'utf8'), '外部更新');
});

test('unused picture IDs survive reopening and filename changes without displacing other assets', async (t) => {
  const { root, service, project, options } = await fixture(t);
  const path = 'assets/流程图.svg';
  const data = Buffer.from('<svg/>').toString('base64');
  const first = await service.save({
    ...project,
    assets: [{ name: '流程图', path, reference: 'workflow', data }],
  });
  const picture = first.assets[0];
  assert.equal(picture.reference, 'workflow');
  const renamed = { ...picture, originalPath: path, path: 'assets/工作流程.svg', name: '工作流程' };
  await assert.rejects(
    service.save({ ...first, assets: [{ ...renamed, path: 'assets/工作流程.png' }] }),
    /图片改名失败/,
  );
  await assert.rejects(service.save({ ...first, assets: [{ ...renamed, reference: 'name-1' }] }), /英文字母/);
  await assert.rejects(
    service.save({
      ...first,
      assets: [picture, { name: 'other', path: 'assets/other.png', data, reference: 'Workflow' }],
    }),
    /引用名重复/,
  );
  const next = await service.save({ ...first, assets: [renamed] });
  assert.equal(existsSync(join(root, path)), false);
  assert.equal(await service.asset(root, renamed.path), data);
  const edited = { ...next.assets[0], reference: 'pipeline', referenceEdited: true };
  await service.save({ ...next, assets: [edited] });
  const reopened = await new Service(options).open(root);
  assert.deepEqual(reopened.assets, [{ name: renamed.name, path: renamed.path, reference: 'pipeline' }]);
  assert.deepEqual(reopened.files, project.files);
  await writeFile(join(root, 'assets/zufe-image-references.json'), '{"other":true}');
  const collision = await service.open(root);
  await assert.rejects(service.save({ ...collision, assets: [edited] }), /其他文件/);
  assert.equal(await readFile(join(root, 'assets/zufe-image-references.json'), 'utf8'), '{"other":true}');
});

test('an older draft cannot replace or remove an unrelated file at the table catalog path', async (t) => {
  const { root, service } = await fixture(t);
  const path = 'assets/zufe-tables.json';
  await mkdir(join(root, 'assets'), { recursive: true });
  await writeFile(join(root, path), '{"keep":true}');
  const project = await service.open(root);
  await assert.rejects(service.save({ ...project, files: source() }), /同名文件/);
  await assert.rejects(service.save({ ...project, files: { ...source(), [path]: '{}' } }), /同名文件/);
  assert.equal(await readFile(join(root, path), 'utf8'), '{"keep":true}');
});

test('broken recovery JSON and malformed drafts are preserved without blocking an existing thesis', async (t) => {
  const { root, service, project, options } = await fixture(t);
  const directory = join(options.dataDir, 'drafts');
  const { readPaper } = await import('../studio/src/common/document');
  const draft = { paper: readPaper(project.files), assets: [] };
  draft.paper.chapters[0].text = '本机草稿';
  for (const damaged of [
    '{"paper":',
    'null',
    '{"paper":{"chapters":null},"assets":[]}',
    JSON.stringify({ ...draft, paper: { ...draft.paper, chapters: [{ text: null }] } }),
    JSON.stringify({ ...draft, paper: { ...draft.paper, imageReferences: null } }),
    JSON.stringify({
      ...draft,
      paper: { ...draft.paper, chapters: [{ ...draft.paper.chapters[0], figures: [{ line: 1, title: null }] }] },
    }),
    JSON.stringify({
      ...draft,
      paper: { ...draft.paper, tables: [{ key: 'tbl-t', name: '表', rows: [['标题'], ['正文']], cells: [null] }] },
    }),
  ]) {
    await service.draft(root, project.revision, draft);
    const current = (await readdir(directory)).find((name) => name.endsWith('.json'))!;
    await writeFile(join(directory, current), damaged);
    const next = await new Service(options).open(root);
    assert.equal(next.draft, undefined);
    assert.match(next.recoveryWarning!, /已保留副本/);
    assert.deepEqual(next.files, project.files);
    const backups = await Promise.all(
      (await readdir(directory))
        .filter((name) => name.endsWith('.bak'))
        .map((name) => readFile(join(directory, name), 'utf8')),
    );
    assert.ok(backups.includes(damaged));
    assert.equal((await service.open(root)).recoveryWarning, undefined);
  }
  await service.draft(root, project.revision, draft);
  assert.equal((await new Service(options).open(root)).draft?.paper.chapters[0].text, '本机草稿');
});

test('creating a new paper with a reused path and identical revision does not adopt an old recovery copy', async (t) => {
  const { work, service, options } = await fixture(t);
  const second = join(work, '同名.zufe');
  const info = { title: '同名论文', date: '2026-01-01' };
  const prior = await service.create(second, info);
  const { readPaper } = await import('../studio/src/common/document');
  const draft = { paper: readPaper(prior.files), assets: [] };
  draft.paper.chapters[0].text = '先前项目的未保存内容';
  await service.draft(second, prior.revision, draft);
  await rm(second, { recursive: true });
  const fresh = await service.create(second, info);
  assert.equal(fresh.revision, prior.revision);
  assert.equal(fresh.draft, undefined);
  assert.equal((await new Service(options).open(second)).draft, undefined);
  const dir = join(options.dataDir, 'drafts');
  const backup = (await readdir(dir)).find((name) => name.endsWith('.bak'))!;
  assert.equal(
    JSON.parse(await readFile(join(dir, backup), 'utf8')).paper.chapters[0].text,
    draft.paper.chapters[0].text,
  );
});
