import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { readBlocks } from '../common/blocks';
import { readCatalog, tableCatalogPath } from '../common/tables';
import type { Asset, Files, Snapshot } from '../common/protocol';

// Only these paths belong to an editable thesis. In particular, never copy a
// project's .git, private fonts, old Desktop data, build results or user config.
const source = /^(?:index\.typ|references\.bib|article\/.+\.typ|assets\/zufe-(?:tables|blocks)\.json)$/;
export const isSource = (path: string) => safe(path) && source.test(path);
const image = /^assets\/.+\.(?:png|jpe?g|svg|webp)$/i;
const resource = /^assets\/.+\.(?:typ|csv|json|yaml|yml|pdf|txt|xml|toml|gif)$/i;
const school =
  /^\.zufe\/(?:lib\.typ|compile\.py|SOURCES\.md|(?:assets|src)\/.+\.(?:typ|png|jpg|svg|csl|json|sublime-syntax|tmTheme))$/;
const notice = /^(?:LICENSE(?:-MIT)?|typst\.toml)$/;
const workspaceFile = '.zufe/workspace.json';
const workspaceFormat = 'zufe-workspace-v1';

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
    path === workspaceFile ||
    path === '.gitignore' ||
    (safe(path) &&
      (source.test(path) || image.test(path) || resource.test(path) || school.test(path) || notice.test(path)))
  );
}

// The disk format is independent of the application and bundled template versions.
// Include it in the revision so another app cannot upgrade a paper under an open editor.
export function newWorkspace(template: Entries, files: Files): Entries {
  const entries = compose(template, { files, assets: [] });
  entries.set(workspaceFile, Buffer.from(JSON.stringify({ format: workspaceFormat }) + '\n'));
  return entries;
}

function checkFormat(data?: Buffer): void {
  let format: unknown;
  try {
    format = JSON.parse(data?.toString() ?? '')?.format;
  } catch {
    throw new Error('工作区标识缺失或损坏，请选择完整的 .zufe 论文文件夹。');
  }
  if (format !== workspaceFormat)
    throw new Error('当前版本无法读取此工作区格式。请在“设置 → 关于”中检查更新。论文文件未更改。');
}

export function checkWorkspace(entries: Entries): void {
  checkFormat(entries.get(workspaceFile));
}

// The picker reads only the small format marker. Full validation still
// takes place at open time, including after a folder was moved or replaced.
export async function isWorkspaceFolder(root: string): Promise<boolean> {
  try {
    if (!(await inspect(root))?.isDirectory() || !(await inspect(join(root, '.zufe')))?.isDirectory())
      return false;
    for (const name of [workspaceFile, 'index.typ', '.zufe/lib.typ']) {
      const file = await inspect(join(root, name));
      if (!file?.isFile() || !file.size || (name === workspaceFile && file.size > 4096)) return false;
    }
    checkFormat(await readFile(join(root, workspaceFile)));
    return true;
  } catch {
    return false;
  }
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
  if (!(await inspect(root))?.isDirectory()) throw new Error('找不到论文文件夹，请选择完整的 .zufe 文件夹。');
  if (!template && (await inspect(join(root, '.thesis'))))
    throw new Error('这里是旧版论文，请选择原生 Typst 论文文件夹。');
  if (!template) {
    const layout = await inspect(join(root, '.zufe'));
    if (layout?.isSymbolicLink()) throw new Error('论文文件夹内不能使用链接，请复制实际文件。');
    if (
      !layout?.isDirectory() ||
      !(await inspect(join(root, 'index.typ')))?.isFile() ||
      !(await inspect(join(root, '.zufe/lib.typ')))?.isFile()
    )
      throw new Error('论文工作区不完整，请选择包含 index.typ 和 .zufe 子文件夹的论文文件夹。');
  }
  async function visit(dir: string): Promise<void> {
    for (const item of await readdir(join(root, dir), { withFileTypes: true })) {
      const path = dir ? dir + '/' + item.name : item.name;
      if (path !== '.gitignore' && !safe(path)) continue;
      if (
        /^(?:(?:article|assets)(?:\/.*)?|\.zufe(?:\/(?:src|assets)(?:\/.*)?)?)$/.test(path) &&
        (item.isDirectory() || item.isSymbolicLink())
      ) {
        if (item.isSymbolicLink()) throw new Error('论文文件夹内不能使用链接，请复制实际文件。');
        if (!template || (path !== 'article' && path !== 'assets')) await visit(path);
      } else if (managed(path) && !(template && source.test(path))) {
        if (!item.isFile()) throw new Error('请使用普通文件：' + path);
        entries.set(path, await readFile(join(root, path)));
      }
    }
  }
  await visit('');
  if (template) {
    const required = [
      '.zufe/lib.typ',
      '.zufe/SOURCES.md',
      '.zufe/src/document.typ',
      '.zufe/src/config.typ',
      '.zufe/src/structure.typ',
      '.zufe/src/styles/fonts.typ',
      '.zufe/src/styles/gb7714-2015-numeric.csl',
      '.zufe/assets/school/schoolLogo.png',
    ];
    const manifest = entries.get('typst.toml')?.toString() ?? '';
    if (
      required.some((path) => !entries.get(path)?.length) ||
      !/^version\s*=\s*"\d+\.\d+\.\d+"\s*$/m.test(manifest)
    )
      throw new Error('内置排版文件不完整，请重新安装应用。');
  } else if (!entries.get('.zufe/lib.typ')?.length || !entries.get('index.typ')?.length) {
    throw new Error('论文工作区不完整，请检查 index.typ 和 .zufe/lib.typ。');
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

// Keep user-selected IDs with the paper, including assets that have never
// appeared in a chapter. Never overwrite an unrelated JSON data source.
const referenceFile = 'assets/zufe-image-references.json';
function imageIds(entries: Entries): Map<string, string> | undefined {
  const bytes = entries.get(referenceFile);
  if (!bytes) return new Map();
  try {
    const data = JSON.parse(bytes.toString('utf8'));
    if (
      data?.format !== 'zufe-image-references-v1' ||
      !data.references ||
      Array.isArray(data.references) ||
      typeof data.references !== 'object'
    )
      return;
    const ids = new Map<string, string>();
    for (const [path, id] of Object.entries(data.references)) {
      if (!(isImage(path) || isDiagram(path)) || typeof id !== 'string' || !/^[a-zA-Z]+$/.test(id)) return;
      ids.set(path, id);
    }
    return ids;
  } catch {
    return;
  }
}

export function describe(entries: Entries): { files: Files; assets: Asset[]; revision: string } {
  checkNames(entries);
  const files: Files = {};
  const ids = imageIds(entries);
  const assets: Asset[] = [];
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  for (const [path, bytes] of entries) {
    if (source.test(path)) files[path] = decoder.decode(bytes);
    if (image.test(path) || isDiagram(path))
      assets.push({
        path,
        ...(ids?.has(path) ? { reference: ids.get(path) } : {}),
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
  // A pre-library draft may omit this path entirely. Never replace an
  // unrelated project asset just because it happens to use our filename.
  for (const [path, read] of [
    [tableCatalogPath, readCatalog],
    ['assets/zufe-blocks.json', readBlocks],
  ] as const) {
    const previous = entries.get(path)?.toString('utf8');
    if (previous !== undefined && previous !== files[path] && read({ [path]: previous }).invalid)
      throw new Error('已有同名文件，请先备份并检查 ' + path + '。');
  }
  const result = new Map(entries);
  for (const path of entries.keys()) {
    if (source.test(path) && !Object.hasOwn(files, path)) result.delete(path);
  }
  for (const [path, text] of Object.entries(files)) {
    if (!safe(path) || !source.test(path) || typeof text !== 'string')
      throw new Error('无法写入论文文件：' + path);
    result.set(path, Buffer.from(text));
  }
  const moved = new Set<string>();
  for (const item of assets) {
    const old = item.originalPath;
    if (old && old !== item.path) {
      if (
        item.data !== undefined ||
        moved.has(old) ||
        !entries.has(old) ||
        !(isImage(old) || isDiagram(old)) ||
        !(isImage(item.path) || isDiagram(item.path)) ||
        dirname(old) !== dirname(item.path) ||
        old.slice(old.lastIndexOf('.')) !== item.path.slice(item.path.lastIndexOf('.')) ||
        result.has(item.path) ||
        assets.some((other) => other.path === old)
      )
        throw new Error('图片改名失败，请检查文件名或同名图片。');
      moved.add(old);
      result.set(item.path, entries.get(old)!);
      result.delete(old);
      continue;
    }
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
  const edits = assets.filter(
    (item) => item.referenceEdited || item.originalPath || (item.data && item.reference),
  );
  if (edits.length) {
    const ids = imageIds(entries);
    if (!ids) throw new Error('已有其他文件占用了 ' + referenceFile + '，请先为该文件改名。');
    for (const item of edits) {
      const value = item.reference ?? ids.get(item.originalPath ?? item.path);
      if (item.originalPath) ids.delete(item.originalPath);
      if (!value && !item.referenceEdited) continue;
      if (!value || !/^[a-zA-Z]+$/.test(value)) throw new Error('图片引用名只能使用英文字母。');
      ids.set(item.path, value);
    }
    const used = new Set<string>();
    for (const asset of assets) {
      const key = (asset.reference ?? ids.get(asset.path))?.toLowerCase();
      if (key && used.has(key)) throw new Error('图片引用名重复，请使用不同的英文名称。');
      if (key) used.add(key);
    }
    if (ids.size || entries.has(referenceFile))
      result.set(
        referenceFile,
        Buffer.from(
          JSON.stringify(
            {
              format: 'zufe-image-references-v1',
              references: Object.fromEntries(ids),
            },
            null,
            2,
          ) + '\n',
        ),
      );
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
  // A failed create must leave the chosen folder available for a retry.
  // Create exclusively, publish the entry point last, and only roll back
  // files that are still ours. Never delete a pre-existing folder or contents.
  const made = new Set<string>();
  const written: [string, Buffer][] = [];
  if (!existing) {
    await mkdir(root, { mode: 0o700 });
    made.add(root);
  }
  try {
    for (const path of [...entries.keys()].sort((a, b) => Number(a === 'index.typ') - Number(b === 'index.typ'))) {
      let dir = root;
      for (const part of path.split('/').slice(0, -1)) {
        dir = join(dir, part);
        if (!made.has(dir)) {
          await mkdir(dir, { mode: 0o700 });
          made.add(dir);
        }
      }
      await checkDestination(root, path);
      const data = entries.get(path)!;
      const file = await open(join(root, path), 'wx', 0o600);
      try {
        await file.writeFile(data);
        written.push([path, data]);
      } catch (error) {
        // A full disk or file-size limit can leave a short prefix behind.
        // Only that exact prefix may be removed during rollback.
        const stat = await file.stat().catch(() => undefined);
        if (stat) written.push([path, data.subarray(0, stat.size)]);
        throw error;
      } finally {
        await file.close();
      }
    }
  } catch (error) {
    for (const [path, expected] of written.reverse()) {
      try {
        await checkDestination(root, path, expected);
        await rm(join(root, path));
      } catch {
        // A concurrent change must survive the failed create.
      }
    }
    for (const dir of [...made].reverse()) await rmdir(dir).catch(() => {});
    throw error;
  }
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
