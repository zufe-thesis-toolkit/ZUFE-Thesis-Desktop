import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createUpdater } from '../desktop/update/index.cjs';
import { feed, installer, newer, readManifest, signedBytes } from '../desktop/update/manifest.cjs';
import { hasWorkspace, checkFile } from '../desktop/update/install.cjs';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const platforms = ['darwin-arm64', 'darwin-x64', 'win32-x64'];
const target = platforms[0];
const current = '1.0.0';
const content = Buffer.from('Local test data, never an executable');
const sha256 = createHash('sha256').update(content).digest('hex');
const version = '1.0.1';
const name = installer(target, version);
const file = { size: content.length, sha256 };
const release = { version, files: Object.fromEntries(platforms.map((id) => [installer(id, version), file])) };
function signed(data: unknown = release) {
  return Buffer.from(
    JSON.stringify({ release: data, signature: sign(null, signedBytes(data), privateKey).toString('base64') }),
  );
}
async function setup(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'zufe-update-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cache = join(root, 'updates');
  await mkdir(cache);
  const calls: string[] = [];
  const installs: string[] = [];
  const prepare = async (_options: unknown, path: string, item: typeof file) => {
    checkFile(path, item);
    return () => {
      checkFile(path, item);
      installs.push(path);
    };
  };
  const request = async (url: string, init: RequestInit) => {
    calls.push(url);
    assert.equal(init.credentials, 'omit');
    assert.equal(init.cache, 'no-store');
    if (url === feed) return new Response(signed());
    assert.equal(
      url,
      'https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/releases/download/v1.0.1/' + name,
    );
    return new Response(
      new ReadableStream({
        start(controller) {
          for (const byte of content) controller.enqueue(Uint8Array.of(byte));
          controller.close();
        },
      }),
    );
  };
  return { root, calls, installs, options: { cache, current, request, target, publicKey, prepare } };
}

test('仅接受更高的正式版本，按数字比较，不回退或升级至预览版', () => {
  assert.ok(newer('1.10.1', '1.9.9'));
  assert.ok(newer('2.0.0', '1.10.99'));
  assert.equal(newer(current, current), false);
  assert.equal(newer('1.1.1', '1.2.0'), false);
  for (const value of [null, '', '1.0.0-beta.3', '01.01.01', 'v1.0.0', '1.0.1+tag', '1.0.2/../a', '2.0.3\n', 3])
    assert.throws(() => newer(value, current));
});

test('检查签名、目标平台、文件名和大小，不能用测试密钥为正式客户端发布', () => {
  for (const id of platforms) {
    const item = readManifest(signed(), id, publicKey);
    assert.equal(item.name, installer(id, version));
    assert.ok(item.url.endsWith('/v1.0.1/' + item.name));
    assert.equal(item.sha256, sha256);
  }
  assert.throws(() => readManifest(signed(), target));
  assert.throws(() => readManifest(signed(), 'linux-arm64', publicKey));
  assert.throws(() => readManifest(Buffer.from(signed().toString().replace('1.0.1', '2.0.0')), target, publicKey));
  for (const fields of [
    {},
    { size: 0, sha256 },
    { size: 3.1, sha256 },
    { size: 1024 ** 3 + 1, sha256 },
    { ...file, sha256: 'no' },
  ])
    assert.throws(() => readManifest(signed({ version, files: { [name]: fields } }), target, publicKey));
  for (const version of ['2.0.0-rc.1', '../1.0.0', '1.0.0+build'])
    assert.throws(() => readManifest(signed({ ...release, version }), target, publicKey));
});

test('后台检查和手动检查共用一次下载，退出前不安装，未完成的下载下次可重试', async (t) => {
  const { calls, installs, options } = await setup(t);
  const { cache } = options;
  await writeFile(join(cache, name + '.part'), 'interrupted');
  await writeFile(join(cache, installer(target, current)), 'previous');
  await writeFile(join(cache, '论文资料'), '保留');
  const updater = createUpdater(options);
  const first = updater.check();
  assert.equal(first, updater.check());
  await first;
  await updater.check();
  assert.deepEqual(updater.state(), { status: 'ready', version });
  assert.equal(calls.length, 2);
  assert.deepEqual((await readdir(cache)).sort(), [name, '论文资料'].sort());
  assert.equal(installs.length, 0);
  assert.equal(updater.quit(true), true);
  assert.equal(updater.quit(true), false);
  assert.deepEqual(installs, [join(cache, name)]);
  assert.equal(await readFile(join(cache, '论文资料'), 'utf8'), '保留');
});

test('异常终止时不安装，重启后重新校验缓存，磁盘上的文件被替换时拒绝运行', async (t) => {
  const { calls, installs, options } = await setup(t);
  const updater = createUpdater(options);
  await updater.check();
  assert.equal(updater.quit(false), false);
  const again = createUpdater(options);
  await again.check();
  assert.equal(calls.length, 3);
  await writeFile(join(options.cache, name), Buffer.alloc(content.length));
  assert.equal(again.quit(true), false);
  assert.equal(installs.length, 0);
  const retry = createUpdater(options);
  await retry.check();
  assert.equal(calls.length, 5);
  assert.deepEqual(await readFile(join(options.cache, name)), content);
});

test('离线、签名损坏、超长响应、下载中断和内容错误都不会启动安装', async (t) => {
  const { options, installs } = await setup(t);
  for (const broken of [
    () => {
      throw new Error('offline');
    },
    () => new Response('maintenance', { status: 503 }),
    () => new Response(Buffer.alloc(16385)),
    () => new Response('{}'),
  ]) {
    const updater = createUpdater({ ...options, request: broken });
    await updater.check();
    assert.equal(updater.state().status, 'error');
    assert.equal(updater.quit(true), false);
  }
  for (const data of [content.subarray(1), Buffer.alloc(content.length), Buffer.alloc(content.length + 1), null]) {
    const updater = createUpdater({
      ...options,
      request: async (url: string) => {
        if (url === feed) return new Response(signed());
        if (!data) throw new Error('interrupted');
        return new Response(data);
      },
    });
    await updater.check();
    assert.equal(updater.state().status, 'error');
    assert.equal(updater.quit(true), false);
    assert.deepEqual(await readdir(options.cache), []);
  }
  assert.deepEqual(installs, []);
});

test('相同和过期版本均只访问清单，切断安装入口', async (t) => {
  const { options, calls } = await setup(t);
  for (const current of ['1.0.1', '2.0.0']) {
    const updater = createUpdater({ ...options, current });
    await updater.check();
    assert.equal(updater.state().status, 'current');
    assert.equal(updater.quit(true), false);
  }
  assert.deepEqual(calls, [feed, feed]);
});

test('即使手动把工作区移入安装目录也不会当作可替换的应用文件', async (t) => {
  const { root } = await setup(t);
  const nested = join(root, 'Resources', 'template');
  await mkdir(join(nested, '.zufe'), { recursive: true });
  assert.equal(hasWorkspace(root), false);
  await mkdir(join(nested, '论文.ZUFE'));
  assert.equal(hasWorkspace(root), true);
});

test('不会为网络等待延迟退出，正在复制应用时等待磁盘映像卸载', async (t) => {
  const { options, installs } = await setup(t);
  const started = Promise.withResolvers<void>();
  const finished = Promise.withResolvers<void>();
  const updater = createUpdater({
    ...options,
    prepare: async (...args: Parameters<typeof options.prepare>) => {
      started.resolve();
      await finished.promise;
      return options.prepare(...args);
    },
  });
  const pending = updater.check();
  assert.equal(updater.staging(), undefined);
  await started.promise;
  assert.equal(updater.staging(), pending);
  assert.deepEqual(installs, []);
  finished.resolve();
  await pending;
  assert.equal(updater.staging(), undefined);
  assert.equal(updater.quit(true), true);
  assert.equal(installs.length, 1);
});

test('上一次暂存目录没有本应用的归属记录时不会清除', async (t) => {
  const { root, options } = await setup(t);
  const directory = join(options.cache, '.stage-Ab1234', 'ZUFE Thesis Desktop.app');
  await mkdir(directory, { recursive: true });
  const data = join(directory, 'notes.txt');
  await writeFile(data, '保留');
  const updater = createUpdater({ ...options, root });
  await updater.check();
  assert.equal(await readFile(data, 'utf8'), '保留');
});
