import type { Asset, Target, ThesisTable, ThesisBlock } from '../common/protocol';
import type { ManuscriptNames } from '../common/names';
type Resources = {
  targets: Target[];
  assets: Asset[];
  tables: ThesisTable[];
  blocks: ThesisBlock[];
  names: ManuscriptNames;
  chapterId?: string;
};
export type Choice = Target & { insert?: boolean };
export const types = {
  figure: ['图片', 'file-media', '#4ec9b0'],
  section: ['章节', 'file-text', '#6aaff6'],
  table: ['表格', 'table', '#cca0e9'],
  equation: ['公式', 'symbol-operator', '#d7ba7d'],
  code: ['代码', 'code', '#9cdcfe'],
  algorithm: ['算法', 'list-ordered', '#c586c0'],
  bib: ['文献', 'book', 'var(--zt-citation)'],
};

export function queryAt(line: string, offset: number) {
  const token = /@([^@{}\s]*)$/u.exec(line.slice(0, offset));
  if (!token || /[，。？！；、,!?;）】\]]$/u.test(token[1])) return;
  const prefix = line.slice(0, token.index);
  const context = prefix.replace(/\\./g, '');
  if (
    /\\$/.test(context) ||
    /https?:\/\/[^\s，。；！\]）]*$/i.test(context) ||
    (context.match(/`/g)?.length ?? 0) % 2 ||
    (context.match(/\$/g)?.length ?? 0) % 2
  )
    return;
  return {
    offset: token.index,
    text: token[1],
    block: prefix.endsWith('{'),
    blank: !prefix.trim() && !line.slice(offset).trim(),
  };
}

function library({ assets, tables, blocks, targets }: Resources): Target[] {
  const entries: Target[] = [];
  for (const a of assets)
    if (a.reference) entries.push({ kind: 'figure', key: 'fig-' + a.reference, title: a.name, assetPath: a.path });
  for (const table of [...tables, ...targets.flatMap((t) => (t.table ? [t.table] : []))])
    entries.push({ kind: 'table', key: table.key, title: table.name, table });
  for (const block of blocks)
    entries.push({
      kind: block.kind,
      key: block.key,
      title: block.kind === 'equation' ? block.source : block.name,
      block,
    });
  return [...new Map(entries.map((t) => [t.key, t])).values()];
}
const normalize = (text: string) => text.normalize('NFKC').toLowerCase();
export function referenceChoices(data: Resources, text: string, blank: boolean, block = false) {
  const { targets, names } = data;
  const catalog = library(data);
  const query = normalize(text);
  const matches = (item: Target) =>
    [names.displayName(item.key), item.title, types[item.kind][0], item.chapterLabel].some(
      (v) => v && normalize(v).includes(query),
    );
  const insertions = catalog
    .filter((t) => matches(t) || targets.some((x) => x.key === t.key && matches(x)))
    .map((t) => ({ ...t, insert: true }));
  const refs = block ? [] : targets.filter(matches);
  // Braces explicitly request a block. A bare name is always a numeric
  // reference, even alone on a line. Offer insertions as distinct actions.
  const items: Choice[] = (blank && !text) || block ? [...insertions, ...refs] : [...refs, ...insertions];
  return items.map((item) => ({ ...item, displayName: names.displayName(item.key) }));
}
export function referenceText(name: string, block: boolean, before: string, after: string) {
  if (block) return (before.trim() ? '\n\n' : '') + '{@' + name + '}' + (after.trim() ? '\n\n' : '');
  const gap = before && !/[\s\[]$/.test(before) ? ' ' : '';
  return gap + '@' + name + (/^[\w.:-]/.test(after) ? ' ' : '');
}
export function referenceAt(line: string, offset: number, data: Resources, lineNumber?: number) {
  if (!line.includes('@')) return;
  const hit = data.names
    .mentions(line)
    .find((m) => offset >= m.from - Number(m.block) && offset < m.to + Number(m.block));
  if (!hit) return;
  const { key } = hit;
  const item =
    (hit.block
      ? data.targets.find(
          (t) =>
            t.line === lineNumber &&
            t.chapterId === data.chapterId &&
            (t.key === key ||
              t.table?.key === key ||
              t.block?.key === key ||
              (t.assetPath && data.assets.some((a) => a.path === t.assetPath && 'fig-' + a.reference === key))),
        )
      : undefined) ??
    data.targets.find((t) => t.key === key) ??
    library(data).find((t) => t.key === key);
  if (!item) return;
  const asset = item.assetPath ? data.assets.find((a) => a.path === item.assetPath) : undefined;
  return {
    item: { ...item, displayName: data.names.displayName(key) },
    asset,
    table: item.table,
    offset: hit.from,
  };
}
