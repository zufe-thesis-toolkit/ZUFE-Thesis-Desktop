import type { Asset, Target, ThesisTable } from '../common/protocol';

type Resources = { targets: Target[]; assets: Asset[]; tables: ThesisTable[] };
export type Choice = {
  key: string;
  kind: Target['kind'] | 'image' | 'insert-table';
  title: string;
  chapterLabel?: string;
};
export const types = {
  image: ['插入图片', 'file-media', '#4ec9b0'],
  'insert-table': ['插入表格', 'table', '#cca0e9'],
  figure: ['插图', 'file-media', '#4ec9b0'],
  section: ['章节', 'file-text', '#6aaff6'],
  table: ['表格', 'table', '#cca0e9'],
  equation: ['公式', 'symbol-operator', '#d7ba7d'],
  code: ['代码', 'code', '#9cdcfe'],
  algorithm: ['算法', 'list-ordered', '#c586c0'],
  bib: ['文献', 'book', '#e69068'],
};

// The query may be a Chinese caption or a resource name, not necessarily a
// valid citation key yet. Cursor offsets use Monaco's UTF-16 code units.
export function queryAt(line: string, offset: number) {
  const before = line.slice(0, offset);
  const token = /@([^@\s]*)$/u.exec(before);
  if (!token) return;
  const prefix = before.slice(0, token.index);
  const context = prefix.replace(/\\./g, '');
  if (
    /\\$/.test(context) ||
    /https?:\/\/[^\s，。；！\]）]*$/i.test(context) ||
    (context.match(/`/g)?.length ?? 0) % 2 ||
    (context.match(/\$/g)?.length ?? 0) % 2
  )
    return;
  return { offset: token.index, text: token[1], blank: !prefix.trim() && !line.slice(offset).trim() };
}

const normalize = (text: string) => text.normalize('NFKC').toLowerCase();
export function referenceChoices({ targets, assets, tables }: Resources, text: string, blank: boolean) {
  const library: Choice[] = [
    ...assets.flatMap((asset): Choice[] =>
      asset.reference ? [{ key: 'fig-' + asset.reference, kind: 'image', title: asset.name }] : [],
    ),
    ...[...tables, ...targets.flatMap((t) => (t.table ? [t.table] : []))].map((table): Choice => ({
      key: table.key,
      kind: 'insert-table',
      title: table.name,
    })),
  ];
  const options = blank ? [...library, ...targets] : [...targets, ...library];
  const search = normalize(text);
  // A single key can have both a library name and a caption in the manuscript.
  // Search both, but keep the insertion mode chosen by the surrounding text.
  const byKey = new Map<string, Choice>();
  const matches = new Set<string>();
  for (const item of options) {
    if (!byKey.has(item.key)) byKey.set(item.key, item);
    if (
      !search ||
      [item.key, item.title, types[item.kind][0], item.chapterLabel].some(
        (value) => value && normalize(value).includes(search),
      )
    )
      matches.add(item.key);
  }
  return [...byKey.values()].filter((item) => matches.has(item.key));
}

export function referenceText(key: string, block: boolean, before: string, after: string) {
  if (block) return (before.trim() ? '\n\n' : '') + '@' + key + (after.trim() ? '\n\n' : '');
  const gap = before && !/[\s\[]$/.test(before) ? ' ' : '';
  return gap + '@' + key + (/^[\w.:-]/.test(after) ? ' ' : '');
}

// Keep the same key boundaries as the manuscript parser. In “@sec-one所示”,
// only “@sec-one” is interactive. Never match a prefix of a different ASCII key.
const tokens =
  /\\.|`+[^`\n]*`+|[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}|https?:\/\/[^\s，。；！\]）]+|\$(?:\\.|[^$\\\n])+\$|@([\p{L}\p{N}_:-]+(?:\.[\p{L}\p{N}_:-]+)*)/gu;
export function referenceAt(line: string, offset: number, { targets, assets, tables }: Resources) {
  if (!line.includes('@')) return;
  for (const match of line.matchAll(tokens)) {
    const raw = match[1];
    if (!raw || offset < match.index || offset >= match.index + match[0].length) continue;
    const ascii = raw.match(/^[\w:-]+(?:\.[\w:-]+)*/)?.[0].replace(/:+$/, '');
    const unicode = targets
      .filter((t) => /[^\x00-\x7f]/.test(t.key) && raw.startsWith(t.key))
      .sort((a, b) => b.key.length - a.key.length)[0];
    const key = unicode?.key ?? ascii;
    if (!key || offset > match.index + key.length) return;
    const target = unicode ?? targets.find((t) => t.key === key);
    const asset = assets.find((a) =>
      target?.assetPath ? a.path === target.assetPath : a.reference && 'fig-' + a.reference === key,
    );
    const table = target?.table ?? tables.find((t) => t.key === key);
    const item: Target | undefined =
      target ??
      (asset
        ? { kind: 'figure', key, title: asset.name }
        : table
          ? { kind: 'table', key, title: table.name }
          : undefined);
    if (item) return { item, asset, table, offset: match.index };
  }
}
