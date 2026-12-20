import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import type { Asset, Files, Snapshot } from '../common/protocol';

// Only these paths belong to an editable thesis. In particular, never copy a
// project's .git, private fonts, old Desktop data, build results or user config.
const source = /^(?:index\.typ|references\.bib|article\/.+\.typ)$/;
const image = /^assets\/.+\.(?:png|jpe?g|svg|webp)$/i;
const resource = /^assets\/.+\.(?:typ|csv|json|yaml|yml|pdf|txt|xml|toml|gif)$/i;
const school =
  /^\.zufe\/(?:lib\.typ|compile\.py|SOURCES\.md|(?:assets|src)\/.+\.(?:typ|png|jpg|svg|csl|json|sublime-syntax|tmTheme))$/;
const notice = /^(?:LICENSE(?:-MIT)?|typst\.toml)$/;

export type Entries = Map<string, Buffer>;
export const digest = (s: Buffer | string): string => createHash('sha256').update(s).digest('hex');
export const isImage = (path: string): boolean => image.test(path) && safe(path);
export const isDiagram = (path: string): boolean => /^assets\/.+\.typ$/i.test(path) && safe(path);

function safe(path: string): boolean {
  return path
    .split('/')
    .every(
      (part, i) =>
        (part === '.zufe' && i === 0) ||
        (!!part &&
          !part.startsWith('.') &&
          !/[<>:"\\|?*\x00-\x1f]|[. ]$/.test(part) &&
          !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part)),
    );
}

export function managed(path: string): boolean {
  return (
    path === '.gitignore' ||
    (safe(path) &&
      (source.test(path) || image.test(path) || resource.test(path) || school.test(path) || notice.test(path)))
  );
}

export function absolute(path: string): string {
  if (!isAbsolute(path)) throw new Error('请选择完整的本地路径。');
  return resolve(path);
}

export async function inspect(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

export async function imageData(root: string, path: string): Promise<string> {
  if (!isImage(path)) throw new Error('图片路径无效。');
  let current = root;
  for (const part of path.split('/')) {
    if (!(await inspect(current))?.isDirectory()) throw new Error('图片文件夹不可用，请检查图片路径。');
    current = join(current, part);
  }
  if (!(await inspect(current))?.isFile()) throw new Error('没有找到图片。');
  return readFile(current, 'base64');
}

// Recheck each component, including case aliases on macOS and Windows. Never
// follow a parent link if a folder was replaced after the initial scan.
async function checkDestination(root: string, path: string, expected?: Buffer): Promise<void> {
  let current = root;
  for (const part of path.split('/')) {
    const dir = await inspect(current);
    if (!dir) break;
    if (!dir.isDirectory()) throw conflict();
    current = join(current, part);
  }
  const dest = join(root, path);
  const file = await inspect(dest);
  if (expected ? !file?.isFile() || !expected.equals(await readFile(dest)) : file) throw conflict();
}

export async function scan(root: string, template = false): Promise<Entries> {
  const entries: Entries = new Map();
  if (!(await inspect(root))?.isDirectory()) throw new Error('找不到论文文件夹，请重新选择。');
  if (!template && (await inspect(join(root, '.thesis'))))
    throw new Error('这里是旧版论文，请选择原生 Typst 论文文件夹。');
  async function visit(dir: string): Promise<void> {
    for (const item of await readdir(join(root, dir), { withFileTypes: true })) {
      const path = dir ? dir + '/' + item.name : item.name;
      if (path !== '.gitignore' && !safe(path)) continue;
      if (
        /^(?:(?:article|assets)(?:\/.*)?|\.zufe(?:\/(?:src|assets)(?:\/.*)?)?)$/.test(path) &&
        (item.isDirectory() || item.isSymbolicLink())
      ) {
        if (item.isSymbolicLink()) throw new Error('论文文件夹内不能使用链接，请复制实际文件。');
        if (!template || path !== 'article') await visit(path);
      } else if (managed(path) && !(template && source.test(path))) {
        if (!item.isFile()) throw new Error('请使用普通文件：' + path);
        entries.set(path, await readFile(join(root, path)));
      }
    }
  }
  await visit('');
  if (!entries.has('.zufe/lib.typ') || (!template && !entries.has('index.typ'))) {
    throw new Error('请选择包含 index.typ 和 .zufe 模板的浙财论文文件夹。');
  }
  return entries;
}

function checkNames(entries: Entries): void {
  const names = new Set<string>();
  for (const path of entries.keys()) {
    const key = path.normalize('NFC').toLowerCase();
    if (names.has(key)) throw new Error('论文中有同名文件，请检查：' + path);
    names.add(key);
  }
}

export function revision(entries: Entries): string {
  const hash = createHash('sha256');
  for (const path of [...entries.keys()].sort()) {
    const bytes = entries.get(path)!;
    hash
      .update(path)
      .update('\0' + bytes.length + '\0')
      .update(bytes);
  }
  return hash.digest('hex');
}

export function describe(entries: Entries): { files: Files; assets: Asset[]; revision: string } {
  checkNames(entries);
  const files: Files = {};
  const assets: Asset[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  for (const [path, bytes] of entries) {
    if (source.test(path)) files[path] = decoder.decode(bytes);
    if (image.test(path) || isDiagram(path))
      assets.push({
        path,
        name: path
          .split('/')
          .pop()!
          .replace(/\.[^.]+$/, ''),
      });
  }
  return { files, assets, revision: revision(entries) };
}

export function compose(entries: Entries, { files, assets }: Pick<Snapshot, 'files' | 'assets'>): Entries {
  if (!Object.hasOwn(files, 'index.typ')) throw new Error('论文缺少入口文件 index.typ。');
  const result = new Map(entries);
  for (const path of entries.keys()) {
    if (source.test(path) && !Object.hasOwn(files, path)) result.delete(path);
  }
  for (const [path, text] of Object.entries(files)) {
    if (!safe(path) || !source.test(path) || typeof text !== 'string')
      throw new Error('无法写入论文文件：' + path);
    result.set(path, Buffer.from(text));
  }
  for (const item of assets) {
    if (isDiagram(item.path) && !item.data && entries.has(item.path)) continue;
    if (!isImage(item.path)) throw new Error('请使用 PNG、JPEG、SVG 或 WebP 图片。');
    if (item.data === undefined) {
      if (!entries.has(item.path)) throw new Error('找不到图片：' + item.path);
      continue;
    }
    const bytes = Buffer.from(item.data, 'base64');
    if (!bytes.length || bytes.toString('base64') !== item.data) throw new Error('无法读取图片：' + item.path);
    if (result.has(item.path) && !result.get(item.path)!.equals(bytes))
      throw new Error('已有同名图片，请先重命名：' + item.path);
    result.set(item.path, bytes);
  }
  checkNames(result);
  return result;
}

export async function materialize(root: string, entries: Entries): Promise<void> {
  for (const [path, bytes] of entries) {
    const dest = join(root, path);
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, bytes, { flag: 'wx', mode: 0o600 });
  }
}

export async function newFolder(root: string, entries: Entries): Promise<void> {
  const existing = await inspect(root);
  if (existing && (!existing.isDirectory() || (await readdir(root)).some((p) => p !== '.DS_Store'))) {
    throw new Error('请为论文选择一个新文件夹或空文件夹。');
  }
  checkNames(entries);
  if (!existing) await mkdir(root, { mode: 0o700 });
  await materialize(root, entries);
}

export async function atomicWrite(path: string, data: string | Buffer): Promise<void> {
  const temp = join(dirname(path), '.zufe-' + randomUUID());
  try {
    await writeFile(temp, data, { flag: 'wx', mode: 0o600, flush: true });
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}

// Stage changes on the same volume. Every file is replaced atomically and
// a failed later write rolls the preceding changes back in reverse order.
export async function publish(root: string, before: Entries, after: Entries): Promise<void> {
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter(
    (path) => !before.has(path) || !after.has(path) || !before.get(path)!.equals(after.get(path)!),
  );
  if (!changed.length) return;
  const staging = join(root, '.zufe-save-' + randomUUID());
  await mkdir(staging, { mode: 0o700 });
  const written: string[] = [];
  try {
    for (const path of changed) {
      if (after.has(path)) {
        await mkdir(dirname(join(staging, path)), { recursive: true });
        await writeFile(join(staging, path), after.get(path)!, { flag: 'wx', mode: 0o600, flush: true });
      }
    }
    if (revision(await scan(root)) !== revision(before)) throw conflict();
    for (const path of changed) {
      await checkDestination(root, path, before.get(path));
      const dest = join(root, path);
      if (after.has(path)) {
        await mkdir(dirname(dest), { recursive: true });
        await rename(join(staging, path), dest);
      } else {
        await rm(dest);
      }
      written.push(path);
    }
  } catch (error) {
    for (const path of written.reverse()) {
      if (before.has(path)) await atomicWrite(join(root, path), before.get(path)!);
      else await rm(join(root, path), { force: true });
    }
    throw error;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}

export function conflict(): Error {
  return new Error('论文已在其他地方修改。为避免覆盖，请先备份当前内容，再重新打开论文。');
}
