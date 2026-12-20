import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { compare } from '../studio/src/common/changes';
import { formulas } from '../studio/src/common/inline-math';
import { Service } from '../studio/src/node/service';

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

test('side-by-side Git hunks align replacement runs, context, Unicode names and binary assets', () => {
  const [a, b] = compare(
    'diff --git a/article/第 一章.typ b/article/第 一章.typ\nindex a..b 100644\n--- a/article/第 一章.typ\n+++ b/article/第 一章.typ\n@@ -1,4 +1,3 @@\n unchanged\n-old 1\n-old 2\n+new\n end\n@@ -10 +9 @@\n--- original\n+++ changed\n\\ No newline at end of file\ndiff --git a/assets/icon.png b/assets/icon.png\nnew file mode 100644\nBinary files /dev/null and b/assets/icon.png differ\n',
  );
  assert.equal(a.path, 'article/第 一章.typ');
  assert.deepEqual([a.removed, a.added], [3, 2]);
  assert.equal(a.rows[1].before?.text, 'old 1');
  assert.equal(a.rows[1].after?.text, 'new');
  assert.equal(a.rows[2].after, undefined);
  assert.equal(a.rows[3].after?.line, 3);
  assert.equal(a.rows.at(-1)?.before?.line, 10);
  assert.equal(b.kind, 'added');
  assert.ok(b.binary);
});

const runtime = resolve('runtime');
const git = join(runtime, 'git', process.platform === 'win32' ? 'cmd/git.exe' : 'bin/git');
const typst = join(runtime, 'typst', process.platform === 'win32' ? 'typst.exe' : 'typst');
test(
  'desktop and external Git read the same branch, staging area, author and commits',
  { skip: !existsSync(git) },
  async (t) => {
    const dataDir = await mkdtemp(join(tmpdir(), 'zufe-native-git-'));
    t.after(() => rm(dataDir, { recursive: true, force: true }));
    const root = join(dataDir, 'paper');
    const service = new Service({ dataDir, git, typst, template: join(runtime, 'template'), runtime });
    const path = 'article/第一章.typ';
    const files = { 'index.typ': '#include "' + path + '"\n', [path]: '= 引言\n' };
    let project = await service.create(root, files, true);
    const run = (...args: string[]) =>
      execFileSync(git, ['-c', 'commit.gpgSign=false', ...args], { cwd: root, encoding: 'utf8' }).trim();
    run('config', 'user.name', '论文作者');
    run('config', 'user.email', 'demo@example.org');
    const first = await service.changes(root);
    assert.ok(first.added.includes(path));
    assert.equal(first.branch, 'main');
    await service.commit(root, '初稿');
    assert.equal(run('log', '-1', '--format=%an'), '论文作者');
    assert.deepEqual((await service.changes(root)).added, []);
    run('switch', '-q', '-c', 'edit');
    project = await service.save({ ...project, files: { ...files, [path]: '= 引言\n正文修改\n' } });
    assert.deepEqual((await service.changes(root)).modified, [path]);
    run('add', '--', path);
    await service.commit(root, '外部暂存的正文');
    assert.equal(run('status', '--porcelain'), '');
    await writeFile(join(root, path), '= 引言\n第二次修改\n');
    run('add', '--', path);
    await writeFile(join(root, path), '= 引言\n第三次修改\n');
    await service.open(root);
    await assert.rejects(service.commit(root, '不能吞掉部分暂存的内容'), /暂存/);
    assert.match(run('show', ':' + path), /第二次修改/);
    run('commit', '-qam', '外部提交');
    assert.equal((await service.history(root))[0].message, '外部提交');
    assert.equal((await service.changes(root)).branch, 'edit');
    assert.equal((await service.changes(root)).head, run('rev-parse', 'HEAD'));
    assert.equal(await service.diff(root), '');
    const change = compare(await service.diff(root, run('rev-parse', 'HEAD')))[0];
    assert.equal(change.path, path);
    assert.equal(change.rows.at(-1)?.after?.text, '第三次修改');
    run('rm', '-q', '--cached', '--', path);
    await writeFile(join(root, path), '= 引言\n重建文件\n');
    await service.open(root);
    await assert.rejects(service.commit(root, '不得覆盖暂存的删除'), /暂存/);
    assert.equal(run('ls-files', '--', path), '');
  },
);

test(
  'native vector figures are available as local PNG previews without changing the diagram',
  { skip: !existsSync(typst) },
  async (t) => {
    const dataDir = await mkdtemp(join(tmpdir(), 'zufe-fig-'));
    t.after(() => rm(dataDir, { recursive: true, force: true }));
    const root = join(dataDir, 'demo');
    const service = new Service({ dataDir, git, typst, template: join(runtime, 'template'), runtime });
    await service.create(root, { 'index.typ': '= Demo' }, false);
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
