import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Draft, Project } from '../common/protocol';
import { imageWidth } from '../common/images';
import { checkedTable } from '../common/tables';
import { inspect } from './files';

const kinds = new Set(['body', 'abstract-cn', 'abstract-en', 'conclusion', 'appendix', 'acknowledgements']);
const unique = (values: string[]) => new Set(values).size === values.length;

// Older recovery files may omit the resource catalogs or include a cached
// Typst parse. Never require either to recover an unfinished manuscript.
function parse(text: string): Draft | undefined {
  const draft: Draft = JSON.parse(text);
  const paper = draft?.paper;
  const string = (value: unknown) => typeof value === 'string';
  const optional = (value: unknown) => value === undefined || string(value);
  const use = (item: { line: number; key?: string }) =>
    item && Number.isSafeInteger(item.line) && item.line > 0 && optional(item.key);
  if (!paper || !string(paper.bib) || !paper.info || Array.isArray(paper.info) || typeof paper.info !== 'object')
    return;
  if (
    !Object.values(paper.info).every((v) =>
      Array.isArray(v) ? v.every(string) : ['string', 'boolean', 'number'].includes(typeof v),
    )
  )
    return;
  if (
    !Array.isArray(draft.assets) ||
    !draft.assets.every(
      (a) => a && string(a.path) && string(a.name) && [a.data, a.originalPath, a.reference].every(optional),
    )
  )
    return;
  if (
    !Array.isArray(paper.chapters) ||
    !paper.chapters.every(
      (c) =>
        c &&
        [c.path, c.id, c.text, c.kind, c.title].every(string) &&
        !!c.id &&
        !!c.path &&
        kinds.has(c.kind) &&
        (c.readonly === undefined || typeof c.readonly === 'boolean') &&
        (c.detached === undefined || typeof c.detached === 'boolean') &&
        (c.figures === undefined ||
          (Array.isArray(c.figures) &&
            c.figures.every(
              (v) =>
                use(v) &&
                string(v.title) &&
                string(v.assetPath) &&
                (v.width === undefined || (typeof v.width === 'number' && imageWidth(v.width) === v.width)),
            ))) &&
        (c.tableUses === undefined ||
          (Array.isArray(c.tableUses) &&
            c.tableUses.every((v) => use(v) && string(v.tableKey) && string(v.title) && optional(v.original)))) &&
        (c.blockUses === undefined ||
          (Array.isArray(c.blockUses) &&
            c.blockUses.every(
              (v) => use(v) && string(v.blockKey) && optional(v.caption) && optional(v.original),
            ))),
    )
  )
    return;
  if (!unique(paper.chapters.map((c) => c.id))) return;
  if (
    paper.blocks !== undefined &&
    (!Array.isArray(paper.blocks) ||
      !paper.blocks.every(
        (b) =>
          b &&
          [b.key, b.name, b.source].every(string) &&
          (b.kind === 'code' || b.kind === 'equation') &&
          optional(b.language),
      ))
  )
    return;
  if (paper.blocks && !unique(paper.blocks.map((b) => b.key))) return;
  if (paper.tables !== undefined) {
    if (!Array.isArray(paper.tables)) return;
    try {
      // Use the same row, alignment and merge checks as the real editor.
      for (const table of paper.tables) checkedTable(table, table?.key);
    } catch {
      return;
    }
    if (!unique(paper.tables.map((t) => t.key))) return;
  }
  if (paper.imagePaths !== undefined && (!Array.isArray(paper.imagePaths) || !paper.imagePaths.every(string)))
    return;
  const refs = paper.imageReferences;
  if (
    refs !== undefined &&
    (!refs || typeof refs !== 'object' || Array.isArray(refs) || !Object.values(refs).every(string))
  )
    return;
  return draft;
}

// Windows can report ENOENT for a child of a regular file. Check the folder
// itself before treating a missing draft or a forced removal as a success.
async function hasDraftDirectory(path: string): Promise<boolean> {
  try {
    if ((await stat(dirname(path))).isDirectory()) return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw error;
  }
  throw Object.assign(new Error('草稿文件夹被同名文件占用。'), { code: 'ENOTDIR' });
}

export async function removeDraft(path: string) {
  if (await hasDraftDirectory(path)) await rm(path, { force: true });
}

// A truncated backup must neither prevent opening the saved project nor
// be overwritten on the next keystroke. Keep suspect bytes privately.
export async function recover(project: Project, path: string, fresh: boolean) {
  if (!(await hasDraftDirectory(path))) return;
  const file = await inspect(path);
  if (!file) return;
  if (!file.isFile()) {
    project.recoveryWarning = '无法读取本机草稿。请检查草稿文件夹，编辑后请手动保存。';
    return;
  }
  if (!fresh) {
    const bytes = await readFile(path);
    try {
      const draft = parse(new TextDecoder('utf8', { fatal: true }).decode(bytes));
      if (draft) {
        project.draft = draft;
        return;
      }
    } catch (error) {
      if (
        !(error instanceof SyntaxError) &&
        (error as NodeJS.ErrnoException)?.code !== 'ERR_ENCODING_INVALID_ENCODED_DATA'
      )
        throw error;
    }
    project.recoveryWarning = '上次的草稿无法读取，已保留副本。现在打开的是已保存的论文。';
  }
  // Reusing a folder with the same title on the same day can produce the
  // same initial revision. A new paper must never import the previous draft.
  await rename(path, path + '.' + randomUUID() + '.bak');
}
