import { digest } from './files';

// The GitHub API is the sole authority for public versions and asset digests.
// No mirror sees a repository name until that exact asset is public.
const repository = 'zufe-thesis-toolkit/ZUFE-Thesis-Typst';
const api = 'https://api.github.com/repos/' + repository + '/releases/latest';
const mirror = 'https://ghfast.top/';
const archive = 'zufe-thesis-typst.zip';
const sums = 'SHA256SUMS.txt';
export const archiveLimit = 16 * 1024 * 1024;
export const stable = /^(?:0|[1-9]\d{0,6})\.(?:0|[1-9]\d{0,6})\.(?:0|[1-9]\d{0,6})$/;

export function newer(candidate: string, current: string) {
  const a = candidate.split('.').map(Number);
  const b = current.split('.').map(Number);
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) > 0;
}

interface Asset {
  url: string;
  size: number;
  sha?: string;
}

const unavailable = '暂时无法获取公开模板版本。请稍后重试，当前模板可继续使用。';
const invalid = '模板发布信息不完整，已保留当前版本。';

async function read(url: string, limit: number, request: typeof fetch): Promise<Buffer> {
  const signal = AbortSignal.timeout(url.startsWith(mirror) ? 10_000 : 20_000);
  for (let redirects = 0; redirects <= 3; redirects++) {
    const response = await request(url, { signal, credentials: 'omit', redirect: 'manual' });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel();
      const location = response.headers.get('location');
      if (!location || url === api) throw new Error(unavailable);
      const next = new URL(location, url);
      if (
        ![
          'https://github.com',
          'https://release-assets.githubusercontent.com',
          'https://objects.githubusercontent.com',
        ].includes(next.origin) ||
        next.username ||
        next.password
      )
        throw new Error(unavailable);
      url = next.href;
      continue;
    }
    if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
      await response.body?.cancel();
      throw new Error(unavailable);
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new Error(invalid);
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks);
  }
  throw new Error(unavailable);
}

export async function latestRelease(request: typeof fetch) {
  let release: {
    draft: boolean;
    prerelease: boolean;
    tag_name: string;
    assets: { name: string; size: number; state: string; digest?: string; browser_download_url: string }[];
  };
  try {
    const body = await read(api, 1024 * 1024, request);
    release = JSON.parse(body.toString());
  } catch {
    throw new Error(unavailable);
  }
  const tag = release?.tag_name;
  if (
    typeof tag !== 'string' ||
    !tag.startsWith('v') ||
    !stable.test(tag.slice(1)) ||
    release.draft !== false ||
    release.prerelease !== false ||
    !Array.isArray(release.assets)
  ) {
    throw new Error(invalid);
  }
  function asset(name: string, limit: number): Asset {
    const matches = release.assets.filter((entry) => entry?.name === name);
    const url = 'https://github.com/' + repository + '/releases/download/' + tag + '/' + name;
    const item = matches[0];
    if (
      matches.length !== 1 ||
      item.state !== 'uploaded' ||
      item.browser_download_url !== url ||
      !Number.isSafeInteger(item.size) ||
      item.size <= 0 ||
      item.size > limit ||
      (item.digest != null && !/^sha256:[a-f0-9]{64}$/.test(item.digest))
    )
      throw new Error(invalid);
    return { url, size: item.size, sha: item.digest?.slice(7) };
  }
  return { version: tag.slice(1), zip: asset(archive, archiveLimit), manifest: asset(sums, 64 * 1024) };
}

// A missing GitHub digest is only acceptable for the checksum manifest,
// and then the manifest must come directly from GitHub, never a mirror.
async function download(item: Asset, request: typeof fetch): Promise<Buffer> {
  for (const url of item.sha ? [mirror + item.url, item.url] : [item.url]) {
    try {
      const data = await read(url, item.size, request);
      if (data.length === item.size && (!item.sha || digest(data) === item.sha)) return data;
    } catch {
      // A blocked mirror or invalid response can still fall back to GitHub.
    }
  }
  throw new Error('模板下载或校验失败，已保留当前版本。请检查网络后重试。');
}

export async function releaseArchive(release: Awaited<ReturnType<typeof latestRelease>>, request: typeof fetch) {
  const list = await download(release.manifest, request);
  const matches = [...list.toString().matchAll(/^([a-f0-9]{64}) [ *]zufe-thesis-typst\.zip\r?$/gm)];
  const sha = matches[0]?.[1];
  if (matches.length !== 1 || (release.zip.sha && release.zip.sha !== sha)) throw new Error(invalid);
  return download({ ...release.zip, sha }, request);
}
