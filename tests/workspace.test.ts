import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, readFile, mkdir, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { formulas } from '../studio/src/common/inline-math';
import { isWorkspacePath, workspaceName } from '../studio/src/common/workspace';
import { Service } from '../studio/src/node/service';

test('only a named final folder can identify a workspace, including in Windows recent paths', () => {
  assert.equal(workspaceName('论文.定稿'), '论文.定稿.zufe');
  assert.equal(workspaceName('论文.ZUFE'), '论文.ZUFE');
  assert.ok(isWorkspacePath('C:\\试写\\论文.ZuFe\\'));
  assert.ok(isWorkspacePath('/Documents/试写 ①.zufe/'));
  for (const path of ['', '/x/.zufe', 'C:\\x.zufe\\article', '/a.zufe/.zufe', 'x.zufe.bak', 'x-zufe'])
    assert.equal(isWorkspacePath(path), false, path);
});

test('papers stay outside the installation and update cache', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'zufe-location-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const installDir = join(dataDir, 'Program');
  const app = new Service({ dataDir, installDir, template: resolve('resources/template'), typst: 'unused' });
  for (const base of [installDir, join(dataDir, 'desktop-updates')]) {
    await mkdir(join(base, 'nested'), { recursive: true });
    const root = join(base, 'nested', '论文.zufe');
    await assert.rejects(app.create(root, { title: '测试' }), /安装目录/);
    assert.equal(existsSync(root), false);
    await assert.rejects(app.open(root), /安装目录/);
  }
  await mkdir(installDir + '-other');
  await app.create(join(installDir + '-other', '论文.zufe'), { title: '测试' });
});

test('create adds the extension once and never overwrites a colliding paper or an unrelated folder', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'zufe-create-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const app = new Service({ dataDir: work, template: resolve('resources/template'), typst: 'unused' });
  const plain = join(work, '调查.初稿');
  await mkdir(plain);
  await writeFile(join(plain, 'notes'), '保留');
  const info = { title: '调查' };
  const first = await app.create(plain, info);
  assert.equal(first.root, plain + '.zufe');
  assert.equal(await readFile(join(plain, 'notes'), 'utf8'), '保留');
  await assert.rejects(app.create(plain, info), /空文件夹/);
  assert.deepEqual((await app.open(first.root)).files, first.files);
  const upper = join(work, '第二稿.ZUFE');
  assert.equal((await app.create(upper, info)).root, upper);
  assert.equal((await app.open(upper)).root, upper);
  assert.equal(existsSync(upper + '.zufe'), false);
  await assert.rejects(app.create(join(work, '.zufe'), info), /名称/);
});

test('a suffix is required before scanning and cannot by itself authorize an invalid folder', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'zufe-open-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const options = { dataDir: work, template: resolve('resources/template'), typst: 'unused' };
  const paper = await new Service(options).create(join(work, '原稿'), { title: '原稿' });
  const app = new Service(options);
  const plain = join(work, '原稿');
  await rename(paper.root, plain);
  await assert.rejects(app.open(plain), /后缀为 \.zufe/);
  await assert.rejects(app.open(join(plain, '.zufe')), /后缀为 \.zufe/);
  await assert.rejects(app.open(join(work, '原稿.zufe.bak')), /后缀为 \.zufe/);
  await rename(plain, paper.root);
  const current = await app.open(paper.root);
  const invalid = join(work, '无效.zufe');
  await writeFile(invalid, '普通文件');
  await assert.rejects(app.open(invalid), /工作区/);
  await assert.rejects(app.checkOpen(invalid), /工作区/);
  await rm(invalid);
  await mkdir(invalid);
  await assert.rejects(app.open(invalid), /不完整/);
  await mkdir(join(invalid, '.zufe'));
  await writeFile(join(invalid, '.zufe/lib.typ'), 'invalid');
  await writeFile(join(invalid, 'index.typ'), 'invalid');
  await assert.rejects(app.open(invalid), /工作区标识/);
  await writeFile(join(invalid, '.zufe/workspace.json'), '{"format":"zufe-workspace-v1"}');
  await assert.rejects(app.open(invalid));
  await assert.rejects(app.save({ ...current, root: invalid }), /请先打开论文/);
  const other = await new Service(options).create(join(work, '另一篇'), { title: '另一篇' });
  await app.checkOpen(other.root);
  await assert.rejects(app.save(other), /请先打开论文/);
  assert.equal((await app.save(current)).revision, paper.revision);
});

test('an incompatible or damaged workspace cannot be opened or overwritten by an existing session', async (t) => {
  const work = await mkdtemp(join(tmpdir(), 'zufe-upgrade-'));
  t.after(() => rm(work, { recursive: true, force: true }));
  const options = { dataDir: work, template: resolve('resources/template'), typst: 'unused' };
  const app = new Service(options);
  const paper = await app.create(join(work, '研究'), { title: '研究' });
  const file = join(paper.root, '.zufe/workspace.json');
  const stamp = await readFile(file, 'utf8');
  const entry = join(paper.root, 'index.typ');
  for (const value of ['{"format":"zufe-workspace-v2"}', '{', 'null']) {
    await writeFile(file, value);
    await assert.rejects(new Service(options).open(paper.root), /工作区/);
    await assert.rejects(app.save({ ...paper, files: { ...paper.files, 'index.typ': '不可写入' } }));
    assert.equal(await readFile(file, 'utf8'), value);
    assert.equal(await readFile(entry, 'utf8'), paper.files['index.typ']);
  }
  await writeFile(file, stamp);
  assert.equal((await app.open(paper.root)).revision, paper.revision);
});

test('math previews exclude escaped, literal, fenced and unfinished math, preserving source offsets', () => {
  const text =
    '前文 $Typst$ 和 $x_1$。\\$cash \\$，\x60$literal$\x60\n\x60\x60\x60python\nprint("$code$")\n\x60\x60\x60\n$$\na+b\n$$ {#eq-a}\n$outstanding';
  const ranges = formulas(text);
  assert.deepEqual(
    ranges.map((f) => f.latex),
    ['Typst', 'x_1', 'a+b'],
  );
  assert.deepEqual(
    ranges.map((f) => text.slice(f.start, f.end)),
    ['$Typst$', '$x_1$', '$$\na+b\n$$'],
  );
  assert.deepEqual(formulas('\x60\x60\x60js\nconst value = "$money$"'), []);
});

const runtime = resolve('runtime');
const typst = join(runtime, 'typst', process.platform === 'win32' ? 'typst.exe' : 'typst');
test(
  'native vector figures are available as local PNG previews without changing the diagram',
  { skip: !existsSync(typst) },
  async (t) => {
    const dataDir = await mkdtemp(join(tmpdir(), 'zufe-fig-'));
    t.after(() => rm(dataDir, { recursive: true, force: true }));
    const root = join(dataDir, 'demo.zufe');
    const service = new Service({ dataDir, typst, template: join(runtime, 'template'), runtime });
    await service.create(root, { title: 'Demo' });
    await mkdir(join(root, 'assets'));
    const path = 'assets/workflow.typ';
    const diagram = '#rect(width: 5cm, height: 1cm)[Demo]';
    await writeFile(join(root, path), diagram);
    const doc = await service.open(root);
    assert.deepEqual(doc.assets, [{ name: 'workflow', path }]);
    assert.match(await service.asset(root, path), /^data:image\/png;base64,iVBOR/);
    await assert.rejects(service.asset(root, 'assets/../index.typ'), /路径/);
    await service.save(doc);
    assert.equal(await readFile(join(root, path), 'utf8'), diagram);
  },
);
