import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { test, type TestContext } from 'node:test';
import { downloadFolder, downloadFont, supportsDownload } from '../studio/src/node/font-download';

async function temporary(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'zufe-font-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

const expected = {
  SimSun: 'https://fs.microsoft.com/fs/4.42/rawguids/42382297726',
  SimHei: 'https://fs.microsoft.com/fs/windows/fonts/1752973205',
  KaiTi: 'https://fs.microsoft.com/fs/windows/fonts/1413167895',
  FangSong: 'https://fs.microsoft.com/fs/windows/fonts/4292453589',
  LiSu: 'https://raw.githubusercontent.com/wuhongyi/fonts/e8383f638f73a30263ad48511b13f10fb468bdc1/simli.ttf',
};
const latin = ['Latin Modern Mono 9', 'Latin Modern Mono 12', 'Latin Modern Sans', 'Latin Modern Math'];
const times = 'Times New Roman';
const families = [...Object.keys(expected), ...latin, times];
const offline: typeof fetch = async () => {
  throw new Error('offline');
};

test('the ten named families have isolated folders and never accept URLs or paths', async (t) => {
  const root = await temporary(t);
  const calls: string[] = [];
  const request: typeof fetch = async (url) => {
    calls.push(String(url));
    return new Response(null, { status: 404 });
  };
  for (const name of families) {
    assert.ok(supportsDownload(name));
    assert.equal(downloadFolder(root, name), join(root, 'downloaded', name));
  }
  for (const name of [
    '',
    'Times',
    'Latin Modern',
    'SimSun ',
    'constructor',
    '__proto__',
    'https://example.org/font.ttf',
    '/tmp/my.ttf',
    '../fonts/SimSun',
    'file:///tmp/font.ttf',
  ]) {
    assert.equal(supportsDownload(name), false);
    assert.throws(() => downloadFolder(root, name), /可获取/);
    await assert.rejects(downloadFont(root, name, request), /可获取/);
  }
  assert.deepEqual(calls, []);
  assert.deepEqual(await readdir(root), []);
});

test('each Chinese family only uses its pinned HTTPS source with no forwarding', async (t) => {
  const root = await temporary(t);
  for (const [name, url] of Object.entries(expected)) {
    const calls: { target: string; config?: RequestInit }[] = [];
    await assert.rejects(
      downloadFont(root, name, async (target, config) => {
        calls.push({ target: String(target), config });
        return new Response(null, { status: 302, headers: { location: 'https://example.org/' } });
      }),
      /校验/,
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].target, url);
    assert.equal(calls[0].config?.credentials, 'omit');
    assert.equal(calls[0].config?.redirect, 'error');
    assert.ok(calls[0].config?.signal instanceof AbortSignal);
  }
  assert.deepEqual(await readdir(join(root, 'downloaded')), []);
});

test('only short transfers retry, changed or oversized streams fail immediately and leave the old cache untouched', async (t) => {
  const root = await temporary(t);
  const dir = downloadFolder(root, 'LiSu');
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'simli.ttf');
  await writeFile(file, 'previous');
  for (const size of [200, 9223160, 9223161]) {
    let cancelled = false;
    let calls = 0;
    const request: typeof fetch = async () => {
      calls++;
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(size));
            if (size <= 9223160) controller.close();
          },
          cancel() {
            cancelled = true;
          },
        }),
      );
    };
    await assert.rejects(downloadFont(root, 'LiSu', request), /校验/);
    assert.equal(calls, size < 9223160 ? 2 : 1);
    assert.equal(cancelled, size > 9223160);
    assert.deepEqual(await readdir(dir), ['simli.ttf']);
    assert.equal(await readFile(file, 'utf8'), 'previous');
  }
});

test('linked downloads and per-family folders cannot write outside the app or start a download', async (t) => {
  for (const relative of ['downloaded', 'downloaded/SimSun']) {
    const root = await temporary(t);
    const outside = join(root, 'other');
    await mkdir(outside);
    if (relative.includes('/')) await mkdir(join(root, 'downloaded'));
    await symlink(outside, join(root, relative), 'junction');
    let count = 0;
    await assert.rejects(
      downloadFont(root, 'SimSun', async () => {
        count++;
        return new Response(null, { status: 404 });
      }),
      /字体文件夹/,
    );
    assert.equal(count, 0);
    assert.deepEqual(await readdir(outside), []);
  }
});

const bundledLatin = resolve('runtime/fonts');
const requiresLatin = {
  skip:
    !existsSync(join(bundledLatin, 'lm/doc/fonts/lm/GUST-FONT-LICENSE.TXT')) && 'requires prepared CTAN runtime',
};
async function fromCtan(url: string) {
  const path = new URL(url).pathname.replace(/^\/CTAN\/fonts\//, '');
  return new Response(new Uint8Array(await readFile(join(bundledLatin, path))));
}

test(
  'each Latin Modern family gets an independent license and only the requested face',
  requiresLatin,
  async (t) => {
    const root = await temporary(t);
    const calls: URL[] = [];
    const request: typeof fetch = async (url) => {
      const target = new URL(String(url));
      calls.push(target);
      if (target.hostname === 'mirrors.tuna.tsinghua.edu.cn') throw new Error('mirror offline');
      return fromCtan(String(url));
    };
    const files = ['lmmono9-regular.otf', 'lmmono12-regular.otf', 'lmsans10-regular.otf', 'latinmodern-math.otf'];
    for (const [i, name] of latin.entries()) {
      await downloadFont(root, name, request);
      const folder = downloadFolder(root, name);
      const license = name === 'Latin Modern Math' ? 'GUST-FONT-LICENSE.txt' : 'GUST-FONT-LICENSE.TXT';
      assert.deepEqual((await readdir(folder)).sort(), [license, files[i]]);
      assert.equal(calls.length, 4);
      assert.deepEqual([...new Set(calls.map((url) => url.hostname))].sort(), [
        'mirrors.tuna.tsinghua.edu.cn',
        'mirrors.ustc.edu.cn',
      ]);
      calls.length = 0;
      await downloadFont(root, name, request);
      assert.equal(calls.length, 0);
      await writeFile(join(folder, files[i]), 'bad');
      await downloadFont(root, name, request);
      assert.deepEqual(
        calls.map((url) => basename(url.pathname)),
        [files[i], files[i]],
      );
      calls.length = 0;
      await writeFile(join(folder, 'stale.ttf'), 'stale');
      await downloadFont(root, name, offline);
      assert.deepEqual((await readdir(folder)).sort(), [license, files[i]]);
    }
  },
);

test(
  'a failed integrity check or a changed destination never replaces prior Latin Modern files',
  requiresLatin,
  async (t) => {
    for (const error of ['validation', 'destination']) {
      const root = await temporary(t);
      const folder = downloadFolder(root, 'Latin Modern Mono 9');
      let fontRequests = 0;
      const request: typeof fetch = async (url) => {
        if (String(url).endsWith('.otf')) {
          fontRequests++;
          if (error === 'validation') return new Response(new Uint8Array(63076));
          // Another process created a destination while this transfer was active.
          await mkdir(folder);
          await writeFile(join(folder, 'keep.txt'), 'keep');
        }
        return fromCtan(String(url));
      };
      await assert.rejects(
        downloadFont(root, 'Latin Modern Mono 9', request),
        error === 'validation' ? /校验/ : /缓存已变化/,
      );
      assert.equal(fontRequests, 1);
      if (error === 'validation') assert.equal(existsSync(folder), false);
      else assert.deepEqual(await readdir(folder), ['keep.txt']);
      assert.deepEqual(
        await readdir(join(root, 'downloaded')),
        error === 'validation' ? [] : ['Latin Modern Mono 9'],
      );
    }
  },
);

const archive = resolve('runtime/font-packages/times32.exe');
const source = 'https://downloads.sourceforge.net/corefonts/times32.exe';
const path = '/project/corefonts/the%20fonts/final/times32.exe';
const mirror = 'https://cytranet.dl.sourceforge.net' + path + '?viasf=1';
const redirect = (location: string) => new Response(null, { status: 302, headers: { location } });

test('Times rejects non-HTTPS, credentialed, untrusted or unrelated mirror links, redirect loops and failed hashes', async (t) => {
  const root = await temporary(t);
  for (const location of [
    mirror.replace('https:', 'http:'),
    mirror.replace('https://', 'https://user@'),
    mirror.replace('.net/', '.net:8080/'),
    mirror.replace('.net/', '.net.example.org/'),
    mirror.replace('times32.exe', 'other.exe'),
    'file:///tmp/times32.exe',
    'https://example.org/corefonts/times32.exe',
    source,
    '',
  ]) {
    let count = 0;
    await assert.rejects(
      downloadFont(root, times, async () => {
        count++;
        return location ? redirect(location) : new Response(new Uint8Array(661728));
      }),
      /校验/,
    );
    assert.equal(count, location === source ? 5 : 1);
  }
  assert.deepEqual(await readdir(join(root, 'downloaded')), []);
});

test(
  'Times checks the complete installer, follows SourceForge to four verified faces and repairs them offline',
  {
    skip: !existsSync(archive) && 'requires prepared Times runtime',
  },
  async (t) => {
    const root = await temporary(t);
    const folder = downloadFolder(root, times);
    const calls: { url: string; options?: RequestInit }[] = [];
    const installer = await readFile(archive);
    const request: typeof fetch = async (input, options) => {
      const url = String(input);
      calls.push({ url, options });
      if (calls.length === 1) return new Response(null, { status: 503 });
      if (url === source) return redirect(path);
      if (url === 'https://downloads.sourceforge.net' + path) return redirect(mirror);
      return new Response(new Uint8Array(installer));
    };
    await downloadFont(root, times, request);
    assert.deepEqual(
      calls.map((c) => c.url),
      [source, source, 'https://downloads.sourceforge.net' + path, mirror],
    );
    assert.ok(calls.every(({ options }) => options?.redirect === 'manual' && options.credentials === 'omit'));
    const exe = join(folder, 'times32.exe');
    assert.deepEqual(await readFile(exe), installer);
    const cache = join(folder, 'typefaces');
    const [version] = await readdir(cache);
    const faces = join(cache, version);
    assert.deepEqual((await readdir(faces)).sort(), ['Times.TTF', 'Timesbd.TTF', 'Timesbi.TTF', 'Timesi.TTF']);
    const bold = join(faces, 'Timesbd.TTF');
    const original = await readFile(bold);
    await writeFile(bold, Buffer.alloc(original.length));
    await downloadFont(root, times, offline);
    assert.deepEqual(await readFile(bold), original);
    await writeFile(exe, Buffer.alloc(installer.length));
    await assert.rejects(downloadFont(root, times, offline), /校验/);
    assert.deepEqual(await readFile(bold), original);
    await downloadFont(root, times, request);
    assert.deepEqual(await readFile(exe), installer);
    assert.deepEqual(await readdir(join(root, 'downloaded')), [times]);
  },
);

test(
  'network verification of ten family folders, isolated Typst discovery and offline reuse',
  {
    skip:
      process.env.ZUFE_TEST_FONT_DOWNLOAD !== '1' &&
      'opt in to remote font verification with ZUFE_TEST_FONT_DOWNLOAD=1',
  },
  async (t) => {
    const root = await temporary(t);
    const typst = resolve('runtime/typst', process.platform === 'win32' ? 'typst.exe' : 'typst');
    const list = (...args: string[]) =>
      execFileSync(typst, ['fonts', '--ignore-system-fonts', ...args], { encoding: 'utf8' })
        .trim()
        .split(/\r?\n/);
    const embedded = list();
    for (const name of families) {
      await downloadFont(root, name);
      await downloadFont(root, name, offline);
      const found = list('--font-path', downloadFolder(root, name)).filter((family) => !embedded.includes(family));
      assert.deepEqual(found, [name]);
    }
    assert.deepEqual((await readdir(join(root, 'downloaded'))).sort(), [...families].sort());
    assert.deepEqual(await readdir(root), ['downloaded']);
  },
);
