import { fenceAt, labeled } from './code-blocks';
import type { Asset, Chapter, Paper } from './protocol';

type Figure = NonNullable<Chapter['figures']>[number];
export type Gallery = readonly (string | Pick<Asset, 'path' | 'reference' | 'originalPath'>)[];
type References = Record<string, string>;

const stem = (path: string) =>
  path
    .split('/')
    .at(-1)!
    .replace(/\.[^.]+$/, '');
const valid = (name?: string): name is string => typeof name === 'string' && /^[a-z]+$/i.test(name);

function letters(n: number) {
  let suffix = '';
  while (n > 0) {
    n--;
    suffix = String.fromCharCode(97 + (n % 26)) + suffix;
    n = Math.floor(n / 26);
  }
  return suffix;
}

/** Explicit names and imported Typst labels take priority over generated names.
 * Claim all natural names before allocating suffixes, including for unused files. */
export function assignReferences(assets: Asset[], hints: References = {}): Asset[] {
  const assigned = new Map<string, string>();
  const used = new Set<string>();
  function claim(path: string, name?: string) {
    if (!valid(name) || assigned.has(path) || used.has(name.toLowerCase())) return;
    assigned.set(path, name);
    used.add(name.toLowerCase());
  }
  for (const { path, reference } of assets) claim(path, reference);
  for (const { path } of assets) {
    const hint = hints[path];
    if (typeof hint === 'string') claim(path, hint.replace(/^<?fig-([a-z]+)>?$/i, '$1'));
  }
  const bases = assets.map(
    ({ path }) =>
      stem(path)
        .replace(/[^a-z]/gi, '')
        .toLowerCase() || 'image',
  );
  assets.forEach(({ path }, i) => claim(path, bases[i]));
  const next = new Map<string, number>();
  assets.forEach(({ path }, i) => {
    const base = bases[i];
    let n = next.get(base) ?? 1;
    while (!assigned.has(path)) claim(path, base + letters(n++));
    next.set(base, n);
  });
  return assets.map((item) => ({ ...item, reference: assigned.get(item.path)! }));
}

export function referenceMap(assets: Gallery, hints?: References): References {
  const items = assets.map((a) =>
    typeof a === 'string'
      ? { path: a, name: stem(a) }
      : { path: a.path, name: stem(a.path), reference: a.reference },
  );
  return Object.fromEntries(assignReferences(items, hints).map(({ path, reference }) => [path, reference!]));
}

export function imageReference(path: string, assets: Gallery = []): string {
  return '{@fig-' + referenceMap([...assets, path])[path] + '}';
}

/** Exclude literal code and math before looking for whole-line image references. */
export function proseLines(lines: string[], visit: (line: string, index: number) => void) {
  for (let i = 0; i < lines.length; i++) {
    const code = fenceAt(lines, i);
    if (code) {
      i = code.endLine - 1;
      if (code.title !== undefined) visit(lines[i], i);
      continue;
    }
    if (lines[i].trimStart().startsWith('$$')) {
      if (!lines[i].trimStart().slice(2).includes('$$')) {
        while (++i < lines.length && !lines[i].includes('$$')) {
          /* display math */
        }
      }
      continue;
    }
    visit(lines[i], i);
  }
}

export const widthMessage = '请输入 1 到 100 之间的整数，100% 表示原始宽度。';

export function imageWidth(value: string | number): number | undefined {
  const match = /^(\d{1,3})\s*%?$/.exec(String(value).normalize('NFKC').trim());
  if (!match) return;
  const percent = Number(match[1]);
  if (percent >= 1 && percent <= 100) return percent;
}

// Fold the intermediate Markdown into a single placement. Keep the label last
// for lossless reuse of existing native labels. Accept Quarto's combined form.
export function imageAt(row: string): Omit<Figure, 'line'> | undefined {
  if (!row.includes('![')) return;
  const match = /^!\[(.*)\]\((assets\/.+)\)(?:\s*\{(?:#([\p{L}\p{N}_.:-]+)\s+)?width\s*=\s*([^{}]*)\})?$/u.exec(
    row.replace(labeled, '').trim(),
  );
  if (!match) return;
  const key = labeled.exec(row)?.[1];
  if (match[3] && key) return;
  const width = match[4] === undefined ? undefined : imageWidth(match[4]);
  if (match[4] !== undefined && !width) return;
  return { title: match[1], assetPath: match[2], key: key ?? match[3], ...(width && { width }) };
}

export function imageSyntax({ assetPath, title, key, width }: Omit<Figure, 'line'>) {
  return (
    '![' + title + '](' + assetPath + ')' + (width ? '{width=' + width + '%}' : '') + (key ? '{#' + key + '}' : '')
  );
}

// A percentage on image(width:) alone refers to the page column. Measure the
// native size first, including the height limit in .zufe/src/styles/body.typ.
// Keep the caption outside scaling and restore plain native syntax at 100%.
export function sizedImage(path: string, percent: number, diagram: boolean) {
  if (diagram) return 'scale(' + percent + '%, reflow: true, include ' + path + ')';
  return (
    'layout(area => { let src = ' +
    path +
    '; let s = measure(image(src), width: area.width); ' +
    'image(src, width: ' +
    percent +
    '% * s.width * calc.min(1, (237mm - 6 * 22.032pt) / s.height)) })'
  );
}

export function gallery(paper: Paper): References {
  if (paper.imageReferences) return { ...paper.imageReferences };
  const hints: References = {};
  const paths = new Set(paper.imagePaths);
  for (const chapter of paper.chapters) {
    for (const { assetPath, key } of chapter.figures ?? []) {
      paths.add(assetPath);
      if (key?.startsWith('fig-')) hints[assetPath] ??= key;
    }
  }
  return referenceMap([...paths], hints);
}

/** Only replace genuine inline references. A complete image declaration is
 * already expanded here. Its caption may cite an image, its path cannot. */
export function replaceReferences(lines: string[], before: string, after: string) {
  const tokens =
    /\\.|(`+).*?\1|\$(?:\\.|[^$\\\n])+\$|https?:\/\/[^\s，。；！\]）]+|\]\(assets\/.+\)|[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}|@([\p{L}\p{N}_:-]+(?:\.[\p{L}\p{N}_:-]+)*)/gu;
  proseLines(lines, (row, i) => {
    lines[i] = row.replace(tokens, (token, _code, ref) => {
      if (!ref?.startsWith(before)) return token;
      const tail = ref.slice(before.length);
      if (/^[\w.-]|^:[\w:-]/.test(tail)) return token;
      return '@' + after + tail;
    });
  });
}

/** A native figure is one editable alias. Its complete Markdown is reconstructed
 * for serialization only, so the original per-block byte reuse still works. */
export function projectImages(chapter: Chapter, refs: References): Chapter {
  if (chapter.readonly || !chapter.text.includes('![')) return chapter;
  const lines = chapter.text.split('\n');
  const figures: Figure[] = [];
  proseLines(lines, (row, i) => {
    const image = imageAt(row);
    if (!image) return;
    figures.push({ ...image, line: i + 1 });
    lines[i] = '{@fig-' + (refs[image.assetPath] ?? referenceMap([image.assetPath])[image.assetPath]) + '}';
  });
  return figures.length ? { ...chapter, text: lines.join('\n'), figures } : chapter;
}

export function expandImages(chapter: Chapter, refs: References, occupied?: Set<string>, legacy = false) {
  const { figures, ...base } = chapter;
  if (chapter.readonly || !chapter.text.includes('@')) return base;
  const lines = chapter.text.split('\n');
  const byAlias = new Map(Object.entries(refs).map(([path, reference]) => ['{@fig-' + reference + '}', path]));
  // Earlier recovery drafts used a filename, with extension or folder only
  // when required to disambiguate it. Never interpret these as new shorthand.
  if (legacy) {
    const candidates = new Map<string, string | null>();
    for (const path of Object.keys(refs)) {
      for (const name of [stem(path), path.split('/').at(-1)!, path]) {
        const key = '@' + name;
        candidates.set(key, candidates.has(key) ? null : path);
      }
    }
    for (const [name, path] of candidates) if (path) byAlias.set(name, path);
  }
  const occurrences = new Map<number, string>();
  proseLines(lines, (row, i) => {
    const path = byAlias.get(row.trim());
    if (path) occurrences.set(i, path);
  });
  // A paragraph inserted above repeated images can move an image onto the
  // previous line of its neighbour. Preserve order when counts are unchanged.
  const difference = new Map<string, number>();
  for (const path of occurrences.values()) difference.set(path, (difference.get(path) ?? 0) + 1);
  for (const { assetPath } of figures ?? []) difference.set(assetPath, (difference.get(assetPath) ?? 0) - 1);
  const available = [...(figures ?? [])];
  for (const exact of [true, false]) {
    for (const [i, assetPath] of occurrences) {
      if (exact && !difference.get(assetPath)) continue;
      const index = available.findIndex((f) => f.assetPath === assetPath && (!exact || f.line === i + 1));
      if (index < 0) continue;
      lines[i] = imageSyntax(available.splice(index, 1)[0]);
      occurrences.delete(i);
    }
  }
  for (const [i, assetPath] of occurrences) {
    const title = stem(assetPath);
    const preferred = 'fig-' + refs[assetPath];
    let key = preferred;
    for (let i = 2; occupied?.has(key); i++) key = preferred + '-' + i;
    occupied?.add(key);
    lines[i] = imageSyntax({ assetPath, title, key });
  }
  return { ...base, text: lines.join('\n') };
}
