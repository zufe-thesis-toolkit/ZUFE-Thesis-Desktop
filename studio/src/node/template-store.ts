import { mkdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { fromBufferPromise } from 'yauzl';
import type { TemplateStatus } from '../common/protocol';
import { atomicWrite, digest, inspect, managed, scan, type Entries } from './files';
import { archiveLimit, latestRelease, newer, releaseArchive, stable } from './template-release';

const incompatible = '模板包不完整或与当前应用不兼容，已保留原版本。';
const versionLine = /^version\s*=\s*"([^"]+)"\s*$/m;
const required = [
  '.zufe/lib.typ',
  '.zufe/SOURCES.md',
  '.zufe/src/document.typ',
  '.zufe/src/config.typ',
  '.zufe/src/structure.typ',
  '.zufe/src/styles/fonts.typ',
  '.zufe/assets/school/schoolLogo.png',
];

// Read from memory without extracting arbitrary repository files. The release
// includes an example paper, Docker files and scripts, none of which are run.
export async function templateEntries(data: Buffer, version: string, base: Entries): Promise<Entries> {
  const files: Entries = new Map();
  const names = new Set<string>();
  let expanded = 0;
  const zip = await fromBufferPromise(data, { strictFileNames: true, validateEntrySizes: true });
  try {
    if (zip.entryCount > 1024) throw new Error(incompatible);
    for await (const entry of zip.eachEntry()) {
      const path = entry.fileName;
      const key = path.normalize('NFC').toLowerCase();
      const type = (entry.externalFileAttributes >>> 16) & 0o170000;
      const directory = path.endsWith('/');
      expanded += entry.uncompressedSize;
      if (
        names.has(key) ||
        path.length > 240 ||
        /[\\\x00-\x1f:]/.test(path) ||
        /(^|\/)\.{1,2}(\/|$)/.test(path) ||
        path.includes('//') ||
        entry.isEncrypted() ||
        (type && type !== (directory ? 0o040000 : 0o100000)) ||
        expanded > 64 * 1024 * 1024 ||
        entry.uncompressedSize > archiveLimit
      )
        throw new Error(incompatible);
      names.add(key);
      if (directory || !path.startsWith('.zufe/') || path === '.zufe/compile.py') continue;
      if (!managed(path)) throw new Error(incompatible);
      const stream = await zip.openReadStreamPromise(entry);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk);
      const bytes = Buffer.concat(chunks);
      if (bytes.length !== entry.uncompressedSize || crc32(bytes) !== entry.crc32) throw new Error(incompatible);
      files.set(path, bytes);
    }
  } finally {
    zip.close();
  }
  if (required.some((path) => !files.get(path)?.length)) throw new Error(incompatible);
  // The writing ZIP embeds both licenses in SOURCES.md. Preserve the desktop
  // project's metadata and ignore rules, without inheriting example content.
  for (const path of ['LICENSE', 'LICENSE-MIT', '.gitignore']) {
    const value = base.get(path);
    if (value) files.set(path, value);
  }
  const manifest = base.get('typst.toml')?.toString();
  if (!manifest || !versionLine.test(manifest) || !stable.test(version)) throw new Error(incompatible);
  files.set('typst.toml', Buffer.from(manifest.replace(versionLine, 'version = "' + version + '"')));
  return files;
}

interface Current {
  status: TemplateStatus;
  entries: Entries;
  base: Entries;
}

export class TemplateStore {
  readonly directory: string;
  private readonly pointer: string;

  constructor(
    private readonly template: string,
    data: string,
    private readonly verify: (candidate: Entries) => Promise<void>,
    private readonly request: typeof fetch = fetch,
  ) {
    this.directory = join(data, 'templates');
    this.pointer = join(this.directory, 'current.json');
  }

  private async current(): Promise<Current> {
    const base = await scan(this.template, true);
    if (required.some((path) => !base.get(path)?.length)) throw new Error('内置论文模板不完整，请重新安装应用。');
    const bundled = versionLine.exec(base.get('typst.toml')?.toString() ?? '')?.[1];
    if (!bundled || !stable.test(bundled)) throw new Error('无法读取内置模板版本，请重新安装应用。');
    const initial: Current = { entries: base, base, status: { current: bundled, bundled } };
    const folder = await inspect(this.directory);
    if (!folder) return initial;
    try {
      if (!folder.isDirectory()) throw new Error();
      const state = await inspect(this.pointer);
      if (!state) return initial;
      if (!state.isFile() || state.size > 1024) throw new Error();
      const { version, sha } = JSON.parse(await readFile(this.pointer, 'utf8'));
      if (
        typeof version !== 'string' ||
        !stable.test(version) ||
        typeof sha !== 'string' ||
        !/^[a-f0-9]{64}$/.test(sha)
      )
        throw new Error();
      if (!newer(version, bundled)) return initial;
      const path = join(this.directory, sha + '.zip');
      const file = await inspect(path);
      if (!file?.isFile() || file.size > archiveLimit) throw new Error();
      const bytes = await readFile(path);
      if (digest(bytes) !== sha) throw new Error();
      return { base, entries: await templateEntries(bytes, version, base), status: { current: version, bundled } };
    } catch {
      return { ...initial, status: { ...initial.status, fallback: true } };
    }
  }

  async status() {
    return (await this.current()).status;
  }

  async entries(expectedVersion?: string) {
    const { entries, status } = await this.current();
    if (expectedVersion && status.current !== expectedVersion)
      throw new Error('论文模板已更改。请确认当前版本后重新选择保存位置。');
    return entries;
  }

  async check(): Promise<TemplateStatus> {
    const { version } = await latestRelease(this.request);
    const status = await this.status();
    return newer(version, status.current) ? { ...status, latest: version } : status;
  }

  async update(version: string): Promise<TemplateStatus> {
    const { base, status } = await this.current();
    if (typeof version !== 'string' || !stable.test(version) || !newer(version, status.current))
      throw new Error('请选择较新的正式模板版本。');
    const release = await latestRelease(this.request);
    if (release.version !== version) throw new Error('最新模板版本已变化，请重新检查。');
    const data = await releaseArchive(release, this.request);
    try {
      await this.verify(await templateEntries(data, version, base));
    } catch {
      throw new Error(incompatible);
    }
    // Publish the pointer last. A failure up to this point or an interrupted
    // write leaves the previous verified archive and existing projects intact.
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    if (!(await inspect(this.directory))?.isDirectory()) throw new Error('无法保存模板，请检查存储位置。');
    const sha = digest(data);
    await atomicWrite(join(this.directory, sha + '.zip'), data);
    await atomicWrite(this.pointer, JSON.stringify({ version, sha }));
    return { current: version, bundled: status.bundled };
  }

  async reset(): Promise<TemplateStatus> {
    if ((await inspect(this.directory))?.isDirectory()) await rm(this.pointer, { force: true });
    return this.status();
  }
}
