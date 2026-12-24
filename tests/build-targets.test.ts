import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { buildAll } from '../scripts/package-all.mjs';
import { checkBinary, checkTheia, hostTarget, installer, targets } from '../scripts/targets.mjs';

function temporary(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'zufe-targets-'));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

test('应用、工作区与锁文件使用一致的发行版本', () => {
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  const desktop = JSON.parse(readFileSync('desktop/package.json', 'utf8'));
  const { version } = desktop;
  assert.equal(lock.version, version);
  assert.equal(desktop.dependencies['zufe-studio'], version);
  assert.equal(lock.packages.desktop.dependencies['zufe-studio'], version);
  for (const workspace of ['', 'studio', 'desktop']) {
    assert.equal(JSON.parse(readFileSync(join(workspace, 'package.json'), 'utf8')).version, version);
    assert.equal(lock.packages[workspace].version, version);
  }
});

test('每个原生平台有独立的下载校验值和安装包名，拒绝用当前机器假冒其他平台', () => {
  const lock = JSON.parse(readFileSync('scripts/runtime-lock.json', 'utf8'));
  const ids = Object.keys(targets);
  assert.deepEqual(ids.sort(), ['darwin-arm64', 'darwin-x64', 'win32-x64']);
  for (const id of ids) assert.equal(lock[id].git, undefined);
  for (const tool of ['typst', 'tinymist']) {
    const checksums = ids.map((id) => lock[id][tool].checksum);
    assert.equal(new Set(checksums).size, 3);
    for (const hash of checksums) assert.match(hash, /^[a-f0-9]{64}$/);
  }
  assert.equal(new Set(ids.map((id) => installer(id, '1.0.0'))).size, 3);
  assert.throws(() => hostTarget('unsupported'));
});

function macho(cpu: number) {
  const header = Buffer.alloc(32);
  header.writeUInt32LE(0xfeedfacf);
  header.writeUInt32LE(cpu, 4);
  return header;
}

test('从实际文件识别 Mach-O、通用程序与 PE32+，不接受混用的终端组件', (t) => {
  const root = temporary(t);
  const path = join(root, 'helper');
  const arm = macho(0x0100000c),
    intel = macho(0x01000007);
  const pe = Buffer.alloc(128);
  pe.write('MZ');
  pe.writeUInt32LE(64, 60);
  pe.write('PE', 64);
  pe.writeUInt16LE(0x8664, 68);
  pe.writeUInt16LE(0x20b, 88);
  for (const [id, header] of Object.entries({ 'darwin-arm64': arm, 'darwin-x64': intel, 'win32-x64': pe })) {
    writeFileSync(path, header);
    for (const target of Object.keys(targets)) {
      if (target === id) checkBinary(path, target);
      else assert.throws(() => checkBinary(path, target), /架构不匹配/);
    }
  }
  const fat = Buffer.alloc(48);
  fat.writeUInt32BE(0xcafebabe);
  fat.writeUInt32BE(2, 4);
  fat.writeUInt32BE(0x0100000c, 8);
  fat.writeUInt32BE(48, 16);
  fat.writeUInt32BE(0x01000007, 28);
  fat.writeUInt32BE(80, 36);
  writeFileSync(path, Buffer.concat([fat, arm, intel]));
  checkBinary(path, 'darwin-arm64');
  checkBinary(path, 'darwin-x64');
  writeFileSync(path, Buffer.concat([fat, arm]));
  assert.throws(() => checkBinary(path, 'darwin-x64'), /架构不匹配/);

  mkdirSync(join(root, 'backend/native'), { recursive: true });
  for (const file of [
    'native/drivelist.node',
    'native/keymapping.node',
    'native/keytar.node',
    'native/watcher.node',
    'macos-trash',
  ])
    writeFileSync(join(root, 'backend', file), arm);
  checkTheia(root, 'darwin-arm64');
  mkdirSync(join(root, 'prebuilds/darwin-x64'), { recursive: true });
  assert.throws(() => checkTheia(root, 'darwin-arm64'), /残留终端或扩展组件/);
});

test('有未提交更改或远程版本不一致时不会触发工作流', async (t) => {
  const root = temporary(t);
  await assert.rejects(
    buildAll(root, 'main', () => ' M package.json'),
    /未提交/,
  );
  const run = (command: string, ...args: string[]) => {
    assert.ok(!args.includes('POST'));
    if (command === 'gh') return 'old';
    return args.includes('status') ? '' : 'new';
  };
  await assert.rejects(buildAll(root, 'main', run), /HEAD 不一致/);
});

test('手动运行绑定提交号，只有三份安装包全部校验通过才保留结果', async (t) => {
  const root = temporary(t);
  mkdirSync(join(root, 'desktop'));
  writeFileSync(join(root, 'desktop/package.json'), '{"version":"1.2.3"}');
  const head = 'a'.repeat(40);
  let corrupt = true;
  const run = (command: string, ...args: string[]) => {
    if (command === 'git') return args.includes('branch') ? 'topic/demo' : args.includes('rev-parse') ? head : '';
    assert.equal(command, 'gh');
    if (args.includes('POST')) {
      assert.ok(args.includes('inputs[expected_sha]=' + head));
      assert.ok(args.includes('ref=topic/demo'));
      return JSON.stringify({ workflow_run_id: 123, html_url: 'https://example.org/123' });
    }
    if (args[0] === 'api') {
      if (args[1].endsWith('/commits/topic%2Fdemo')) return head;
      assert.ok(args[1].endsWith('/actions/runs/123'));
      return JSON.stringify({ head_sha: head, status: 'completed', conclusion: 'success' });
    }
    assert.deepEqual(args.slice(0, 3), ['run', 'download', '123']);
    const target = args[args.indexOf('--name') + 1].slice('zufe-'.length);
    const dir = args[args.indexOf('--dir') + 1];
    mkdirSync(dir);
    const name = installer(target, '1.2.3');
    writeFileSync(join(dir, name), corrupt && target === 'win32-x64' ? 'bad' : target);
    const hash = createHash('sha256').update(target).digest('hex');
    writeFileSync(join(dir, name + '.sha256'), hash + '  ' + name + '\n');
    return '';
  };
  await assert.rejects(buildAll(root, undefined, run), /校验失败/);
  assert.deepEqual(readdirSync(join(root, 'release/runs')), []);
  corrupt = false;
  const result = await buildAll(root, undefined, run);
  assert.equal(result, join(root, 'release/runs/123'));
  assert.deepEqual(readdirSync(result).sort(), Object.keys(targets).sort());
});
