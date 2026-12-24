import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, writeFile, readFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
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

const runtime = resolve('runtime');
const typst = join(runtime, 'typst', process.platform === 'win32' ? 'typst.exe' : 'typst');
test(
  'native vector figures are available as local PNG previews without changing the diagram',
  { skip: !existsSync(typst) },
  async (t) => {
    const dataDir = await mkdtemp(join(tmpdir(), 'zufe-fig-'));
    t.after(() => rm(dataDir, { recursive: true, force: true }));
    const root = join(dataDir, 'demo');
    const service = new Service({ dataDir, typst, template: join(runtime, 'template'), runtime });
    await service.create(root, { 'index.typ': '= Demo' });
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
