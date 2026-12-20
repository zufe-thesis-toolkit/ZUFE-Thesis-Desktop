import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { absolute, digest, inspect } from './files';
import { prepareTimes } from './times';

interface FontSource {
  file: string;
  urls: readonly string[];
  size: number;
  sha256: string;
}

// Pinned to ZUFE-Thesis-Typst's .docker/fonts/sources.json. Only the selected
// family is fetched. In particular, never send a manuscript URL to a proxy.
const chinese = new Map([
  [
    'SimSun',
    {
      file: 'simsun.ttf',
      urls: ['https://fs.microsoft.com/fs/4.42/rawguids/42382297726'],
      size: 18058324,
      sha256: '7a3d5f07a4f19150dd666d4680566a4e97d993595d4c6fb470106ba5dddf3de8',
    },
  ],
  [
    'SimHei',
    {
      file: 'simhei.ttf',
      urls: ['https://fs.microsoft.com/fs/windows/fonts/1752973205'],
      size: 9753284,
      sha256: '239732dc801fcb5af27adc7725cca6b3010e16bad3114fa532aad117ea566548',
    },
  ],
  [
    'KaiTi',
    {
      file: 'simkai.ttf',
      urls: ['https://fs.microsoft.com/fs/windows/fonts/1413167895'],
      size: 11787224,
      sha256: '0b918d19b68f268d4e3ef50ff0039aa612059933104fe53fdbcb2790ed118ccb',
    },
  ],
  [
    'FangSong',
    {
      file: 'simfang.ttf',
      urls: ['https://fs.microsoft.com/fs/windows/fonts/4292453589'],
      size: 10578048,
      sha256: '5066d605bdafcba7e62a4c2bf5ef57d74b2d3a392efa0562080e617be42c3cd9',
    },
  ],
  [
    'LiSu',
    {
      file: 'simli.ttf',
      urls: [
        'https://raw.githubusercontent.com/wuhongyi/fonts/e8383f638f73a30263ad48511b13f10fb468bdc1/simli.ttf',
      ],
      size: 9223160,
      sha256: 'e5a3a1e2e2cb6fee66d1e7f821b5c04f3ad7792f1e5b3cac545c2e52173e908d',
    },
  ],
]);

// Unmodified OpenType files and each package's original GUST Font License.
// Latin Modern 2.005 © B. Jackowski & J.M. Nowacki https://ctan.org/pkg/lm
// Latin Modern Math 1.959 © B. Jackowski, P. Strzelczyk & P. Pianowski https://ctan.org/pkg/lm-math
// Mirrors from https://ctan.org/mirrors. No URLs or file names are accepted from a manuscript.
const mirrors = ['https://mirrors.tuna.tsinghua.edu.cn/CTAN/', 'https://mirrors.ustc.edu.cn/CTAN/'];
function ctan(path: string, size: number, sha256: string): FontSource {
  return {
    file: basename(path),
    urls: mirrors.map((mirror) => mirror + 'fonts/' + path),
    size,
    sha256,
  };
}

const lmLicense = ctan(
  'lm/doc/fonts/lm/GUST-FONT-LICENSE.TXT',
  1377,
  '49ea6cb9257bbee0a3979c48a774cd221550ac1c20c95549efe45fc99cc18050',
);
const latin = new Map([
  [
    'Latin Modern Mono 9',
    [
      lmLicense,
      ctan(
        'lm/fonts/opentype/public/lm/lmmono9-regular.otf',
        63076,
        'cdd53c7dc01a1d25f21eaf7cae44bfb8a9665e4cbd60e5f8da14287aca819bb9',
      ),
    ],
  ],
  [
    'Latin Modern Mono 12',
    [
      lmLicense,
      ctan(
        'lm/fonts/opentype/public/lm/lmmono12-regular.otf',
        63012,
        'b826e490fa671f254840abe88afea0975b606f57fb4a8b93f53787c26d8ac319',
      ),
    ],
  ],
  [
    'Latin Modern Sans',
    [
      lmLicense,
      ctan(
        'lm/fonts/opentype/public/lm/lmsans10-regular.otf',
        95128,
        'd431b786b9b603662718e79cfe9b441f47a8b0b3e854dde89d5acb3ed7cfd682',
      ),
    ],
  ],
  [
    'Latin Modern Math',
    [
      ctan(
        'lm-math/doc/GUST-FONT-LICENSE.txt',
        1456,
        '2bd69affc3da00715116f713f57eab9707e96daf3562ad0215987b15b9c16f73',
      ),
      ctan(
        'lm-math/opentype/latinmodern-math.otf',
        733736,
        '6075562b771f8b82f0c179e363389684f2dd09de30038269e2628e504bd7be0f',
      ),
    ],
  ],
]);

const times: FontSource = {
  file: 'times32.exe',
  urls: ['https://downloads.sourceforge.net/corefonts/times32.exe'],
  size: 661728,
  sha256: 'db56595ec6ef5d3de5c24994f001f03b2a13e37cee27bc25c58f6f43e8f807ab',
};

function sources(name: string): FontSource[] | undefined {
  if (name === 'Times New Roman') return [times];
  const cjk = chinese.get(name);
  return cjk ? [cjk] : latin.get(name);
}

export function supportsDownload(name: string): boolean {
  return !!sources(name);
}

export function downloadFolder(data: string, name: string): string {
  if (!supportsDownload(name)) throw new Error('请选择列表中可获取的字体。');
  return join(absolute(data), 'downloaded', name);
}

// The original Core Fonts URL redirects to a signed SourceForge mirror link.
// Inspect each hop before sending the next request, including credentials and port.
function timesMirror(location: string, base: string): string | undefined {
  if (!URL.canParse(location, base)) return;
  const url = new URL(location, base);
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return;
  if (!/^(?:downloads|[a-z0-9-]+\.dl)\.sourceforge\.net$/.test(url.hostname)) return;
  if (!/^\/(?:project\/)?corefonts\/(?:the%20fonts\/final\/)?times32\.exe$/.test(url.pathname)) return;
  return url.href;
}

class RejectedDownload extends Error {}

async function responseFor(url: string, source: FontSource, request: typeof fetch): Promise<Response> {
  const signal = AbortSignal.timeout(source.size > 1_000_000 ? 90_000 : 30_000);
  for (let redirects = 0; ; redirects++) {
    const response = await request(url, {
      redirect: source === times ? 'manual' : 'error',
      credentials: 'omit',
      signal,
    });
    if (response.ok && response.body && !response.redirected) return response;
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (source === times && redirects < 4 && location && [301, 302, 303, 307, 308].includes(response.status)) {
      const next = timesMirror(location, url);
      if (next) {
        url = next;
        continue;
      }
    }
    if (response.status >= 500 || response.status === 408 || response.status === 429) throw new Error();
    throw new RejectedDownload();
  }
}

async function download(name: string, source: FontSource, request: typeof fetch): Promise<Buffer> {
  const { urls, size, sha256 } = source;
  // Only transport failures or a short read may retry or change mirrors.
  for (const url of urls.length > 1 ? urls : [urls[0], urls[0]]) {
    try {
      const response = await responseFor(url, source, request);
      const reader = response.body!.getReader();
      const bytes = Buffer.alloc(size);
      let used = 0;
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        if (used + value.length > size) {
          await reader.cancel().catch(() => {});
          throw new RejectedDownload();
        }
        bytes.set(value, used);
        used += value.length;
      }
      if (used < size) continue;
      if (digest(bytes) !== sha256) throw new RejectedDownload();
      return bytes;
    } catch (error) {
      if (error instanceof RejectedDownload) break;
    }
  }
  throw new Error('无法获取或校验 ' + name + ' 字体，请检查网络后重试，也可导入本地字体。');
}

async function checkDirectory(directory: string): Promise<void> {
  if (!(await inspect(directory))?.isDirectory()) throw new Error('应用字体文件夹不可用。');
}

async function cached(path: string, source: FontSource): Promise<Buffer | undefined> {
  const existing = await inspect(path);
  if (!existing) return;
  if (!existing.isFile()) throw new Error('应用字体缓存文件不可用。');
  if (existing.size !== source.size) return;
  const bytes = await readFile(path);
  if (digest(bytes) === source.sha256) return bytes;
}

// A dedicated font path must not surface stale files from another family.
async function complete(folder: string, files: FontSource[]): Promise<boolean> {
  const expected = files.map((source) => source.file);
  if (files[0] === times) {
    const cache = join(folder, 'typefaces');
    if (!(await inspect(cache))?.isDirectory()) return false;
    // The archive itself was verified above. Recheck and, if necessary,
    // recover all four individual faces from it without using the network.
    await prepareTimes(join(folder, times.file), folder);
    if ((await readdir(cache)).length !== 1) return false;
    expected.push('typefaces');
  }
  const entries = await readdir(folder);
  return entries.length === expected.length && entries.every((entry) => expected.includes(entry));
}

// Check the local copy again before showing it as a selectable source. This
// is deliberately offline: a damaged download must not trigger a network
// request or prevent the use of another installed version.
export async function verifiedDownload(data: string, name: string): Promise<string | undefined> {
  const folder = downloadFolder(data, name);
  const files = sources(name)!;
  try {
    if (!(await inspect(folder))?.isDirectory()) return;
    for (const file of files) if (!(await cached(join(folder, file.file), file))) return;
    if (await complete(folder, files)) return folder;
  } catch {
    return;
  }
}

export async function downloadFont(dataDir: string, name: string, request: typeof fetch = fetch): Promise<void> {
  const folder = downloadFolder(dataDir, name);
  const files = sources(name)!;
  const root = absolute(dataDir);
  const downloads = join(root, 'downloaded');
  for (const directory of [root, downloads]) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await checkDirectory(directory);
  }
  const existing = await inspect(folder);
  if (existing && !existing.isDirectory()) throw new Error('应用字体文件夹不可用。');
  const valid = await Promise.all(files.map((source) => cached(join(folder, source.file), source)));
  if (valid.every(Boolean) && (await complete(folder, files))) return;
  const contents = await Promise.all(files.map((file, i) => valid[i] ?? download(name, file, request)));
  await checkDirectory(root);
  await checkDirectory(downloads);
  // Publish a complete family only after its bytes, license and (for Times)
  // extracted faces pass verification. Never put a staging folder on --font-path.
  const stage = await mkdtemp(join(downloads, '.install-'));
  const backup = stage + '-previous';
  try {
    for (const [i, source] of files.entries()) {
      await writeFile(join(stage, source.file), contents[i], { flag: 'wx', mode: 0o600, flush: true });
    }
    if (files[0] === times) await prepareTimes(join(stage, times.file), stage);
    const current = await inspect(folder);
    if (existing ? !current?.isDirectory() || current.ino !== existing.ino : !!current) {
      throw new Error('应用字体缓存已变化，请重试。');
    }
    if (existing) await rename(folder, backup);
    try {
      await rename(stage, folder);
    } catch (error) {
      if (existing) await rename(backup, folder);
      throw error;
    }
    if (existing) await rm(backup, { recursive: true, force: true });
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
