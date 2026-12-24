import { randomUUID } from 'node:crypto';
import { readFile, rename } from 'node:fs/promises';
import type { Draft, Project } from '../common/protocol';
import { imageWidth } from '../common/images';
import { checkedCells } from '../common/table-layout';
import { inspect } from './files';

// Older recovery files may omit the resource catalogs or include a cached
// Typst parse. Never require either to recover an unfinished manuscript.
function parse(text: string): Draft | undefined {
  const draft: Draft = JSON.parse(text);
  const paper = draft?.paper;
  const string = (value: unknown) => typeof value === 'string';
  const optional = (value: unknown) => value === undefined || string(value);
  const use = (item: { line: number; key?: string }) => item && Number.isInteger(item.line) && optional(item.key);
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
  if (paper.tables !== undefined) {
    if (!Array.isArray(paper.tables)) return;
    for (const table of paper.tables) {
      if (!table || !string(table.key) || !string(table.name)) return;
      const { rows, alignment } = table;
      if (
        !Array.isArray(rows) ||
        !rows.length ||
        !rows.every((r) => Array.isArray(r) && r.length && r.every(string))
      )
        return;
      if (
        alignment !== undefined &&
        (!Array.isArray(alignment) || !alignment.every((r) => Array.isArray(r) && r.every(string)))
      )
        return;
      try {
        checkedCells(table);
      } catch {
        return;
      }
    }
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

// A truncated backup must neither prevent opening the saved project nor
// be overwritten on the next keystroke. Keep suspect bytes privately.
export async function recover(project: Project, path: string, fresh: boolean) {
  if (!(await inspect(path))?.isFile()) return;
  if (!fresh) {
    const text = await readFile(path, 'utf8');
    try {
      const draft = parse(text);
      if (draft) {
        project.draft = draft;
        return;
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    project.recoveryWarning = '上次的草稿无法读取，已保留副本。现在打开的是已保存的论文。';
  }
  // Reusing a folder with the same title on the same day can produce the
  // same initial revision. A new paper must never import the previous draft.
  await rename(path, path + '.' + randomUUID() + '.bak');
}
