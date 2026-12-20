import { link, mkdir, readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { gzip, gunzip } from 'node:zlib';
import { structuredPatch, formatPatch } from 'diff';
import type { Files, GitReview, GitSnapshot, Snapshot } from '../common/protocol';
import { parse, part, stringValue } from '../common/typst';
import { readPaper, renameImage, writePaper } from '../common/document';
import { atomicWrite, compose, describe, digest, inspect, managed, revision, type Entries } from './files';

const pack = promisify(gzip);
const unpack = promisify(gunzip);
const index = 'index.typ';
const limit = 16 * 1024 * 1024;
export const isSource = (path: string) =>
  managed(path) && /^(?:article\/.*\.typ|references\.bib|index\.typ)$/.test(path);

function includes(raw: string) {
  return parse(raw)
    .getChildren('ModuleInclude')
    .flatMap((node) => {
      const name = node.getChild('Str');
      if (!name || node.lastChild?.name !== 'Str') return [];
      const path = stringValue(part(raw, name)).replace(/^\.\//, '');
      return path.startsWith('article/') ? [{ path, from: node.from - 1, to: node.to }] : [];
    });
}

// Restore membership for one chapter using its nearest surviving neighbours.
// A whole index replacement would lose unrelated edits to the title and order.
function sync(files: Files, original: Files, path: string) {
  const current = files[index];
  const old = original[index];
  const now = includes(current);
  const then = includes(old);
  const position = then.findIndex((item) => item.path === path);
  const item = now.find((row) => row.path === path);
  if (item && position < 0) {
    const wholeLine = item.from === 0 || current[item.from - 1] === '\n';
    const eol = wholeLine ? current.slice(item.to).match(/^[ \t]*\r?\n/)?.[0] : '';
    files[index] = current.slice(0, item.from) + current.slice(item.to + (eol?.length ?? 0));
  } else if (!item && position >= 0) {
    const anchor = (name: string) => now.find((row) => row.path === name);
    const next = then
      .slice(position + 1)
      .map((row) => anchor(row.path))
      .find(Boolean);
    const previous = then
      .slice(0, position)
      .reverse()
      .map((row) => anchor(row.path))
      .find(Boolean);
    const statement = old.slice(then[position].from, then[position].to);
    const newline = current.includes('\r\n') ? '\r\n' : '\n';
    const at = next?.from ?? previous?.to ?? current.length;
    const insert = next || current[at - 1] === '\n' ? statement + newline : newline + statement;
    files[index] = current.slice(0, at) + insert + current.slice(at);
  }
}

function recoverDeleted(base: Files, previous: Files, current: Files) {
  for (const path of Object.keys(previous)) {
    if (!path.startsWith('article/') || path in current) continue;
    // Undoing deletion must recover the text as last saved, including edits
    // made since HEAD. A second undo can still return those edits to HEAD.
    base[path] = previous[path];
    sync(base, previous, path);
  }
}

// Keep private, bounded, content-keyed source checkpoints for projects without
// a first commit and chapters created and deleted between commits. Never store
// fonts, images, user configuration or application data inside the project.
export class Checkpoints {
  private readonly folder: string;
  constructor(
    data: string,
    private readonly root: string,
  ) {
    this.folder = join(data, 'undo');
  }
  private key(head: string, files: Files) {
    // Auto-saving unrelated cover fields must not invalidate a chapter deletion.
    const keys = Object.keys(files)
      .sort()
      .map((path) => [path, path === index ? includes(files[path]).map((i) => i.path) : files[path]]);
    return join(this.folder, digest(JSON.stringify([this.root, head, keys])) + '.gz');
  }
  async read(head: string, files: Files): Promise<Files | undefined> {
    try {
      if (!(await inspect(this.folder))?.isDirectory()) return;
      const path = this.key(head, files);
      const entry = await inspect(path);
      if (!entry?.isFile() || entry.size > limit) return;
      const data = JSON.parse(
        (await unpack(await readFile(path), { maxOutputLength: limit })).toString('utf8'),
      ) as Files;
      if (
        typeof data[index] === 'string' &&
        Object.entries(data).every(([key, value]) => isSource(key) && typeof value === 'string')
      )
        return data;
    } catch {
      // A missing or damaged recovery record never replaces a real manuscript.
    }
  }
  async remember(head: string, before: Entries, after: Entries) {
    const disk = describe(before).files;
    const next = describe(after).files;
    const target = this.key(head, next);
    const prior = this.key(head, disk);
    if (target === prior) return;
    const deleted = Object.keys(disk).some((path) => path.startsWith('article/') && !(path in next));
    if (head && !deleted && !(await inspect(prior))) return;
    const previous = await this.read(head, disk);
    const base = { ...(previous ?? disk) };
    recoverDeleted(base, disk, next);
    // A complete undo returns to the baseline. Do not turn it into a new edit.
    if (this.key(head, base) === target) return;
    const text = JSON.stringify(base);
    if (Buffer.byteLength(text) > limit) return;
    await mkdir(this.folder, { recursive: true, mode: 0o700 });
    if (!(await inspect(this.folder))?.isDirectory()) return;
    // Consecutive saves often have the same starting point. Share the bytes
    // across those states, falling back on filesystems without hard links.
    const shared =
      previous &&
      text === JSON.stringify(previous) &&
      (await link(prior, target).then(
        () => true,
        () => false,
      ));
    if (!shared) await atomicWrite(target, await pack(text));
    const entries = await Promise.all(
      (await readdir(this.folder))
        .filter((name) => /^[a-f0-9]{64}\.gz$/.test(name))
        .map(async (name) => ({ name, info: await inspect(join(this.folder, name)) })),
    );
    let size = 0,
      count = 0;
    const rank = (entry: (typeof entries)[number]) =>
      join(this.folder, entry.name) === target ? Infinity : (entry.info?.mtimeMs ?? 0);
    for (const { name, info } of entries.sort((a, b) => rank(b) - rank(a))) {
      if (!info?.isFile()) continue;
      size += info.size;
      if (size > 2 * limit || ++count > 128) await rm(join(this.folder, name), { force: true });
    }
  }
}

export interface Basis {
  head: string;
  staged: string[];
  stamp: string;
  files: Files;
  auxiliary: string;
  canCommit: boolean;
}

function patch(path: string, before: string, after: string, context: number) {
  return structuredPatch('a/' + path, 'b/' + path, before, after, '', '', { context, timeout: 1000 });
}

function textDiff(path: string, before?: string, after?: string) {
  const metadata =
    before === undefined ? 'new file mode 100644\n' : after === undefined ? 'deleted file mode 100644\n' : '';
  const delta = patch(path, before ?? '', after ?? '', 3);
  return (
    'diff --git a/' +
    path +
    ' b/' +
    path +
    '\n' +
    metadata +
    (delta ? formatPatch(delta) : 'Binary files differ\n')
  );
}

function restoreHunk(path: string, old: string, current: string, id: number) {
  // The displayed diff groups nearby edits under shared context. A zero-context
  // patch has one entry per contiguous block of changed lines in that display.
  const chunk = patch(path, old, current, 0)?.hunks[id];
  if (!Number.isSafeInteger(id) || !chunk) throw new Error('这处修改已变化，请重新查看。');
  const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const result = lines(current);
  const replacement = lines(old).slice(chunk.oldStart - 1, chunk.oldStart - 1 + chunk.oldLines);
  return [
    ...result.slice(0, chunk.newStart - 1),
    ...replacement,
    ...result.slice(chunk.newStart - 1 + chunk.newLines),
  ].join('');
}

// The last removed chapter may contain unsaved edits, or have never existed
// on disk at all. Rebuild just that file using the normal document serializer.
function recoverDraft(base: Files, snapshot: GitSnapshot) {
  if (!snapshot.deleted) return;
  const { chapter, index: position } = snapshot.deleted;
  const path = chapter.path;
  if (
    !isSource(path) ||
    !path.startsWith('article/') ||
    path in snapshot.files ||
    !['body', 'appendix'].includes(chapter.kind) ||
    !Number.isSafeInteger(position) ||
    position < 0
  )
    return;
  const files = { ...snapshot.files };
  if (path in base) {
    files[path] = base[path];
    sync(files, base, path);
  }
  const paper = readPaper(files, snapshot.assets);
  paper.chapters = paper.chapters.filter((c) => c.path !== path);
  paper.chapters.splice(position, 0, chapter);
  const output = writePaper(paper);
  if (!output.files[path] || output.issues.some((issue) => issue.severity === 'error')) return;
  base[path] = output.files[path];
  sync(base, output.files, path);
}

const stale = '论文或版本记录已变化，请关闭后重新查看。';
export function review(snapshot: GitSnapshot, disk: Entries, draft: Entries, basis: Basis, checkpoint?: Files) {
  const saved = describe(disk).files;
  const current = snapshot.files;
  const base = { ...(basis.head ? basis.files : (checkpoint ?? saved)) };
  if (!base[index]) throw new Error('当前版本没有完整的论文入口。');
  if (checkpoint) recoverDeleted(base, checkpoint, current);
  recoverDeleted(base, saved, current);
  recoverDraft(base, snapshot);
  const changes = [...new Set([...Object.keys(base), ...Object.keys(current)])].filter(
    (path) => base[path] !== current[path],
  );
  const locked = new Set(basis.staged);
  const undoable = changes.filter(
    (path) =>
      !locked.has(path) &&
      !(
        path.startsWith('article/') &&
        locked.has(index) &&
        (base[path] === undefined || current[path] === undefined)
      ),
  );
  const delta = changes.map((path) => textDiff(path, base[path], current[path])).join('');
  const diffs = [delta, basis.auxiliary];
  for (const asset of snapshot.assets) {
    if (disk.has(asset.path) || !draft.has(asset.path)) continue;
    diffs.push(
      'diff --git a/' + asset.path + ' b/' + asset.path + '\nnew file mode 100644\nBinary files differ\n',
    );
    if (!locked.has(asset.path) && (!asset.originalPath || !locked.has(asset.originalPath)))
      undoable.push(asset.path);
  }
  const token = digest(
    JSON.stringify([
      basis.stamp,
      snapshot.revision,
      revision(draft),
      base,
      snapshot.assets.map((asset) => [asset.path, asset.originalPath]),
    ]),
  );
  const result: GitReview = {
    token,
    diff: diffs.join(''),
    head: basis.head,
    staged: basis.staged,
    undoable,
    canCommit: basis.canCommit,
  };
  function undo(expected: string, path: string, hunk?: number): Snapshot {
    if (expected !== token) throw new Error(stale);
    if (!undoable.includes(path)) throw new Error('不能撤销已暂存的文件或不受管理的内容。');
    const files = { ...current };
    const assets = [...snapshot.assets];
    if (!isSource(path)) {
      const at = assets.findIndex((item) => item.path === path);
      const asset = assets[at];
      if (!asset || hunk != null) throw new Error(stale);
      const old = asset.originalPath;
      if (!old) {
        if (Object.values(files).some((text) => text.includes(path)))
          throw new Error('请先撤销正文中对这张图片的引用。');
        assets.splice(at, 1);
      } else {
        const source = describe(disk).assets.find((entry) => entry.path === old);
        if (!source) throw new Error(stale);
        const edited = writePaper(renameImage(readPaper(files, assets), path, old));
        const failure = edited.issues.find((issue) => issue.severity === 'error');
        if (failure) throw new Error(failure.message);
        Object.assign(files, edited.files);
        assets[at] = source;
      }
    } else if (hunk != null) {
      if (base[path] === undefined || current[path] === undefined) throw new Error(stale);
      files[path] = restoreHunk(path, base[path], current[path], hunk);
    } else {
      if (base[path] === undefined) delete files[path];
      else files[path] = base[path];
      if (path.startsWith('article/') && (base[path] === undefined || current[path] === undefined))
        sync(files, base, path);
    }
    if (path === index) {
      for (const row of includes(files[index])) {
        if (!(row.path in files) && row.path in base) files[row.path] = base[row.path];
      }
    }
    for (const key of locked)
      if (files[key] !== current[key]) throw new Error('相关文件已暂存，请先在其他 Git 工具中处理。');
    // Reparse before returning an editable snapshot. No Git checkout or disk
    // write ever occurs in this operation.
    readPaper(files, assets);
    compose(disk, { files, assets });
    return { root: snapshot.root, revision: snapshot.revision, files, assets };
  }
  return { result, undo };
}
