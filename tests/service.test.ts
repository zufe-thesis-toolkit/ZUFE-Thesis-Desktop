import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { appendFile, cp, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Draft, Files } from '../studio/src/common/protocol';
import { downloadFolder, supportsDownload } from '../studio/src/node/font-download';
import { chooseFonts, families, type LocatedFace } from '../studio/src/node/font-sources';
import { diagnostics } from '../studio/src/node/compiler';
import { Service } from '../studio/src/node/service';

const win = process.platform === 'win32';
const git = resolve('runtime/git', win ? 'cmd/git.exe' : 'bin/git');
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

async function fixture(t: TestContext, gitEnabled = false) {
  const work = await mkdtemp(join(tmpdir(), 'zufe-test-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const root = join(work, '论文 ①');
  const options = { template, git, typst, dataDir: join(work, 'private'), fonts };
  const service = new Service(options);
  const project = await service.create(root, source(), gitEnabled);
  return { work, root, options, service, project };
}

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
  await assert.rejects(service.create(root, source(), false), /空文件夹/);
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
  await assert.rejects(service.exportPdf(project, join(root, 'assets/source.pdf')), /资源/);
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
  'local history records only thesis files, handles new chapters and restores a separate copy',
  { skip: !existsSync(git) && 'run npm run prepare:runtime' },
  async (t) => {
    const { service, project, work, root } = await fixture(t, true);
    assert.equal(project.git, true);
    assert.deepEqual(await service.history(root), []);
    await mkdir(join(root, '.zufe/fonts'));
    await writeFile(join(root, '.zufe/fonts/restricted.ttf'), 'private');
    await writeFile(join(root, 'unrelated.txt'), 'private');
    await writeFile(join(root, 'manual.pdf'), 'private');
    const run = (...args: string[]) => execFileSync(git, args, { cwd: root, encoding: 'utf8' });
    const hooks = join(work, 'hooks');
    await mkdir(hooks);
    run('config', 'core.hooksPath', hooks);
    await writeFile(join(hooks, 'post-commit'), '#!/bin/sh\necho called > unexpected-hook.txt\n', { mode: 0o700 });
    run('add', '--', 'unrelated.txt');
    assert.match(await service.diff(root), /第一章/);
    assert.equal(run('diff', '--cached', '--name-only').trim(), 'unrelated.txt');
    await service.commit(root, '第一版');
    assert.equal(existsSync(join(root, 'unexpected-hook.txt')), false);
    const [first] = await service.history(root);
    assert.equal(first.message, '第一版');
    assert.doesNotMatch(run('ls-tree', '-r', '--name-only', 'HEAD'), /private|unrelated|manual|restricted/);
    assert.equal(run('diff', '--cached', '--name-only').trim(), 'unrelated.txt');
    assert.equal(await service.diff(root), '');
    await service.save({ ...project, files: { ...source(), 'article/第二章.typ': '= 新章节\n' } });
    assert.match(await service.diff(root), /新章节/);
    await writeFile(join(root, '.git', 'index.lock'), '');
    await assert.rejects(service.commit(root, '有其他工具正在写入'), /其他工具/);
    await rm(join(root, '.git', 'index.lock'));
    await service.commit(root, '新增章节');
    const versions = await service.history(root);
    assert.equal(versions.length, 2);
    assert.match(await service.diff(root, versions[0].hash), /新章节/);
    await assert.rejects(service.diff(root, '--help'), /找不到/);
    const copy = join(work, '副本');
    await service.restore(root, first.hash, copy);
    assert.deepEqual((await service.open(copy)).files, source());
    assert.equal((await service.open(copy)).git, false);
    assert.equal(existsSync(join(root, 'article/第二章.typ')), true);
    await assert.rejects(service.restore(root, first.hash, root), /之外/);
    await assert.rejects(service.restore(root, first.hash, copy), /空文件夹/);
    await assert.rejects(service.commit(root, '无变化'), /没有需要/);
    await appendFile(join(root, '.git/config'), '\n[filter "example"]\n clean = program\n');
    await assert.rejects(service.diff(root), /外部版本管理配置/);
  },
);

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
    const service = new Service({ template, git, typst, runtime: resolve('runtime'), dataDir });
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
      git,
      dataDir,
    });
    const original = await service.open(upstream);
    const root = join(work, '副本');
    await service.create(root, original.files, false);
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

test('only a separate tutorial project gets a ready-to-use example image', async (t) => {
  const { service, project, work } = await fixture(t);
  const root = join(work, '练习论文');
  const tutorial = await service.create(root, source(), false, true);
  assert.deepEqual(project.assets, []);
  assert.equal(tutorial.assets[0].name, '入口示意图');
  assert.match(await readFile(join(root, tutorial.assets[0].path), 'utf8'), /<svg /);
  await assert.rejects(service.create(project.root, source(), false, true), /空文件夹/);
  assert.deepEqual((await service.open(project.root)).assets, []);
});
