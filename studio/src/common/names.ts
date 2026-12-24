import { labeled } from './code-blocks';
import { targets as inspectTargets } from './document';
import { gallery, proseLines } from './images';
import { headingList, type Heading } from './numbering';
import type { Paper, Target } from './protocol';

const labels = {
  figure: '图片',
  table: '表格',
  equation: '公式',
  code: '代码',
  algorithm: '算法',
  section: '章节',
  bib: '文献',
};
const clean = (s: string) =>
  s
    .trim()
    .replace(/[{}@\n\r]/g, '')
    .trim();
const normalized = (s: string) => s.normalize('NFKC').toLowerCase();
const stem = (s: string) =>
  s
    .split('/')
    .at(-1)!
    .replace(/\.[^.]+$/, '');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const inlineLiteral =
  /\\.|`+[^`\n]*?`+|\$(?:\\.|[^$\\\n])+\$|\]\(https?:\/\/[^)\s]+\)|https?:\/\/[^\s，。；！\]）]+|\]\(assets\/.+\)|(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/;
export type Mention = { from: number; to: number; key: string; block: boolean };

// Match the longest name first. Do not consume following Chinese prose, or
// rewrite literal examples, email addresses, maths or bibliography keys.
function matcher(map: Map<string, string>) {
  const options = [...map.keys()].sort((a, b) => b.length - a.length).map(escape);
  const pattern = options.length
    ? new RegExp(inlineLiteral.source + '|(@(' + options.join('|') + '))(?![\\w-]|[.:]\\w)', 'gu')
    : undefined;
  function scan(line: string) {
    const found: Mention[] = [];
    if (!pattern || !line.includes('@')) return found;
    for (const m of line.matchAll(pattern)) {
      if (!m[1]) continue;
      const from = m.index,
        to = from + m[0].length;
      found.push({ from, to, key: m[2], block: line[from - 1] === '{' && line[to] === '}' });
    }
    return found;
  }
  function translate(value: string, disambiguate?: (key: string, rest: string) => string | undefined) {
    if (!value.includes('@')) return value;
    const lines = value.split('\n');
    proseLines(lines, (row, i) => {
      let out = '',
        start = 0;
      for (const hit of scan(row)) {
        out += row.slice(start, hit.from) + '@' + (disambiguate?.(hit.key, row.slice(hit.to)) ?? map.get(hit.key));
        start = hit.to;
      }
      if (start) lines[i] = out + row.slice(start);
    });
    return lines.join('\n');
  }
  return { scan, translate };
}

/** Native keys remain the identity in Paper and on disk. Project them into
 * readable names at the editor boundary, never into code or bibliography. */
export function manuscriptNames(paper: Paper, targets: Target[] = inspectTargets(paper)) {
  const byKey = new Map<string, string>(),
    byName = new Map<string, string>(),
    used = new Map<string, string>();
  const nextSuffix = new Map<string, number>();
  const placementKeys = new Set<string>();
  function add(key: string, raw: string, kind: Target['kind']) {
    if (['figure', 'table', 'equation', 'code'].includes(kind)) placementKeys.add(key);
    if (byKey.has(key)) return;
    const name = kind === 'bib' ? key : clean(raw) && raw !== key ? clean(raw) : labels[kind];
    let shown = name;
    const base = normalized(name);
    for (let i = nextSuffix.get(base) ?? 2; used.has(normalized(shown)); i++) {
      shown = name + '（' + i + '）';
      nextSuffix.set(base, i + 1);
    }
    byKey.set(key, shown);
    byName.set(shown, key);
    used.set(normalized(shown), key);
  }
  // Bibliography keys are never aliased, even if a gallery file shares a name.
  for (const t of targets) if (t.kind === 'bib') add(t.key, t.key, t.kind);
  for (const [path, ref] of Object.entries(gallery(paper))) add('fig-' + ref, stem(path), 'figure');
  for (const table of paper.tables ?? []) add(table.key, table.name, 'table');
  for (const b of paper.blocks ?? []) add(b.key, b.name, b.kind);
  for (const t of targets) {
    const name =
      t.block?.name ??
      t.table?.name ??
      (t.assetPath ? stem(t.assetPath) : t.kind === 'equation' ? '公式' : t.title);
    add(t.key, name, t.kind);
  }
  // Only disambiguate a short name when the *following prose* would turn it
  // into another name. Otherwise opening and saving can silently eat a word.
  const alternatives = new Map<string, { alias: string; tails: string[] }>();
  const sorted = [...byName.keys()].sort();
  for (let i = 0; i < sorted.length; i++) {
    const name = sorted[i],
      key = byName.get(name)!;
    if (key === name || !sorted[i + 1]?.startsWith(name)) continue;
    const tails: string[] = [];
    for (let j = i + 1; sorted[j]?.startsWith(name); j++) tails.push(sorted[j].slice(name.length));
    const taken = new Set(tails.map((tail) => /^（\d+）/.exec(tail)?.[0]));
    let n = 1;
    while (taken.has('（' + n + '）')) n++;
    const alias = name + '（' + n + '）';
    byName.set(alias, key);
    alternatives.set(key, { alias, tails });
  }
  const read = matcher(byKey),
    write = matcher(byName);
  const displayName = (key: string) => byKey.get(key) ?? key;
  return {
    displayName,
    isResource: (key: string) => placementKeys.has(key),
    display: (text: string) =>
      read.translate(text, (key, rest) => {
        const alt = alternatives.get(key);
        if (alt?.tails.some((t) => rest.startsWith(t))) return alt.alias;
      }),
    referencedHeadings: (id: string) => {
      const mentioned = new Set<string>();
      for (const c of paper.chapters) {
        for (const hit of read.scan(c.text)) mentioned.add(hit.key);
      }
      const headings = targets.filter((t) => t.kind === 'section' && t.chapterId === id);
      // Pin the identities of all twins when one is cited. Otherwise
      // deleting the cited one may let a sibling reuse its generated key.
      const cited = new Set(headings.filter((h) => mentioned.has(h.key)).map((h) => h.title));
      return headings.filter((h) => cited.has(h.title));
    },
    encode: write.translate,
    // Inserting a display object in prose always gives it its own paragraph,
    // just as dragging one from the library does. Keep literal examples intact.
    encodeManuscript: (value: string) => {
      const text = write.translate(value);
      if (!text.includes('{@')) return text;
      const lines = text.split('\n');
      proseLines(lines, (line, i) => {
        let out = '',
          start = 0;
        for (const m of read.scan(line)) {
          if (!m.block || !placementKeys.has(m.key)) continue;
          if (line.trim() === line.slice(m.from - 1, m.to + 1)) continue;
          const before = line.slice(start, m.from - 1).trimEnd();
          if (before.trim()) out += before + '\n\n';
          out += line.slice(m.from - 1, m.to + 1);
          start = m.to + 1;
          if (line.slice(start).trim()) out += '\n\n';
        }
        if (start) lines[i] = out + line.slice(start).trimStart();
      });
      return lines.join('\n');
    },
    mentions: (line: string) => write.scan(line).map((m) => ({ ...m, key: byName.get(m.key)! })),
    validateName: (name: string, key: string) => {
      if (!name.trim()) return '请填写名称。';
      if (/[{}@\r\n]/.test(name)) return '名称中不能使用 @、花括号或换行。';
      const owner = used.get(normalized(name.trim()));
      return owner && owner !== key ? '这个名称已经用于其他引用，请换一个名称。' : '';
    },
  };
}
export type ManuscriptNames = ReturnType<typeof manuscriptNames>;

// Keep explicit Typst heading labels when an author edits or moves a section.
// They are metadata, not part of the readable heading in the editor.
export function hideHeadingLabels(text: string) {
  if (!text.includes('{#')) return text;
  const lines = text.split('\n');
  for (const h of headingList(text)) lines[h.line - 1] = lines[h.line - 1].replace(labeled, '');
  return lines.join('\n');
}

export type HeadingEdit = { startLineNumber: number; endLineNumber: number; endColumn: number };
export function restoreHeadingLabels(
  before: string,
  after: string,
  referenced: Target[] = [],
  edit?: HeadingEdit,
) {
  if (!before.includes('{#') && !referenced.length) return after;
  const old = before.split('\n'),
    lines = after.split('\n');
  const original = headingList(before),
    next = headingList(after);
  const refs = new Map(referenced.map((t) => [t.line, t]));
  const free = new Map(next.map((h) => [h.line, h]));
  const matched = new Map<number, Heading>();
  function pair(h: Heading, n?: Heading) {
    if (!n || n.depth !== h.depth || matched.has(h.line) || !free.delete(n.line)) return;
    matched.set(h.line, n);
  }
  // A single editor change tells us exactly which lines were untouched.
  // Reserve those first, even for headings with no label. Identical titles
  // on either side of a paste or deletion must not steal each other's IDs.
  if (edit) {
    const shift = lines.length - old.length;
    for (const h of original) {
      const below = h.line > edit.endLineNumber || (h.line === edit.endLineNumber && edit.endColumn === 1);
      const n = below ? free.get(h.line + shift) : h.line < edit.startLineNumber ? free.get(h.line) : undefined;
      if (n?.title === h.title) pair(h, n);
    }
  }
  const sameCount = original.length === next.length;
  if (sameCount) {
    original.forEach((h, i) => {
      if (h.title === next[i].title) pair(h, next[i]);
    });
  }
  // Match moved sections by depth and title in document order. Fall back
  // to the ordinal for a rename only when no section was added or removed.
  const byTitle = new Map<string, Heading[]>();
  const name = (h: Heading) => h.depth + ':' + h.title;
  for (const n of [...free.values()].reverse()) {
    const key = name(n);
    if (!byTitle.has(key)) byTitle.set(key, []);
    byTitle.get(key)!.push(n);
  }
  for (const h of original) if (!matched.has(h.line)) pair(h, byTitle.get(name(h))?.pop());
  if (sameCount) original.forEach((h, i) => pair(h, next[i]));
  for (const h of original) {
    const n = matched.get(h.line);
    if (!n || labeled.test(lines[n.line - 1])) continue;
    const ref = refs.get(h.line);
    const tail =
      labeled.exec(old[h.line - 1])?.[0] ?? (ref?.title === h.title ? ' {#' + ref.key + '}' : undefined);
    if (tail) lines[n.line - 1] += tail;
  }
  return lines.join('\n');
}
