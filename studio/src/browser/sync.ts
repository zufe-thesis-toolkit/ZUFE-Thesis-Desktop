import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Chapter, Paper } from '../common/protocol';
import { sectionPath } from '../common/numbering';
import type { PreviewProps } from './props';

type Jump = NonNullable<PreviewProps['jump']>;
export type Location = { num: number; ratio: number; fallback?: boolean };
type Outline = NonNullable<Awaited<ReturnType<PDFDocumentProxy['getOutline']>>>;
const outlines = new WeakMap<PDFDocumentProxy, Promise<Outline>>();
const textCache = new WeakMap<
  PDFDocumentProxy,
  Map<number, Promise<{ text: string; positions: { end: number; ratio: number }[] }>>
>();
const compact = (s: string) => s.replace(/\s/g, '');
const numberedTitle = (s: string) => compact(s.replace(/^\s*第\s*(\d+)\s*章\s*/, '$1 '));
const normalize = (s: string) => compact(s.replace(/^\s*(?:第\s*)?\d+(?:\.\d+)*(?:\s+|章)/, ''));

export function manuscriptJump(paper: Paper, chapter: Chapter, line: number, editing = false, column = 1): Jump {
  const trail = sectionPath(paper, chapter, line);
  const last = trail.at(-1)!;
  const jump: Jump = { title: last.title, trail: trail.map((h) => ({ title: h.title, label: h.label })) };
  if (editing) {
    jump.line = line;
    const lines = chapter.text.split('\n');
    const row = lines[line - 1] ?? '';
    const parts = [
      row.slice(0, column - 1).slice(-42),
      row.slice(column - 1, column + 40),
      row,
      lines
        .slice(Math.max(0, line - 5), line - 1)
        .reverse()
        .find((text) => text.trim()) ?? '',
    ];
    // Short fingerprints locate a paragraph even on pages far below its
    // heading. A new line, block, or equation can fall back to the bookmark.
    jump.anchors = [
      ...new Set(
        parts.flatMap((s) =>
          s
            .replace(/\{?@[\w.:-]+\}?|\$[^$]*\$/g, ' ')
            .split(/[*_`#{}~^\\|]/)
            .map(compact)
            .filter((t) => t.length >= 5)
            .map((t) => t.slice(-22)),
        ),
      ),
    ];
  }
  return jump;
}

async function outline(pdf: PDFDocumentProxy) {
  let task = outlines.get(pdf);
  if (!task) {
    task = pdf.getOutline().then((items) => {
      const result: Outline = [];
      function visit(children: Outline) {
        for (const item of children) {
          result.push(item);
          visit(item.items);
        }
      }
      visit(items ?? []);
      return result;
    });
    outlines.set(pdf, task);
  }
  return task;
}
async function destination(pdf: PDFDocumentProxy, item: Outline[number]): Promise<Location | undefined> {
  const dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest;
  if (dest?.[0] == null) return;
  const num = 1 + (typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0]));
  const y = dest[1]?.name === 'XYZ' ? dest[3] : dest[1]?.name === 'FitH' ? dest[2] : undefined;
  return { num, ratio: typeof y === 'number' ? Math.max(0, 1 - y / (await pdf.getPage(num)).view[3]) : 0 };
}
async function textOnPage(pdf: PDFDocumentProxy, num: number) {
  let pages = textCache.get(pdf);
  if (!pages) {
    pages = new Map();
    textCache.set(pdf, pages);
  }
  let task = pages.get(num);
  if (!task) {
    task = pdf.getPage(num).then(async (page) => {
      const positions: { end: number; ratio: number }[] = [];
      let text = '';
      for (const item of (await page.getTextContent()).items) {
        if (!('str' in item)) continue;
        text += compact(item.str);
        positions.push({ end: text.length, ratio: 1 - item.transform[5] / page.view[3] });
      }
      return { text, positions };
    });
    pages.set(num, task);
  }
  return task;
}
export async function manuscriptLocation(
  pdf: PDFDocumentProxy,
  jump: Jump,
  active: () => boolean,
  previous?: Location,
) {
  const items = await outline(pdf);
  let at = -1;
  for (const section of jump.trail ?? []) {
    const numbered = items.findIndex(
      (item, i) => i > at && numberedTitle(item.title) === numberedTitle(section.label),
    );
    const name = normalize(section.title);
    const match =
      numbered >= 0 ? numbered : items.findIndex((item, i) => i > at && normalize(item.title) === name);
    if (match >= 0) at = match;
  }
  if (at < 0) return;
  const initial = await destination(pdf, items[at]);
  if (!initial || !jump.anchors) return initial;
  const next = items[at + 1] && (await destination(pdf, items[at + 1]));
  const limit = next?.num ?? pdf.numPages;
  // An empty line or half-typed formula has no PDF text. Prefer the last
  // nearby match only while it still belongs to the same section.
  const nearby =
    previous &&
    previous.num >= initial.num &&
    previous.num <= limit &&
    (previous.num !== initial.num || previous.ratio >= initial.ratio - 0.04) &&
    (previous.num !== next?.num || !next.ratio || previous.ratio <= next.ratio + 0.02)
      ? previous
      : undefined;
  const fallback = { ...(nearby ?? initial), fallback: true };
  if (!jump.anchors.length) return fallback;
  let best: Location | undefined;
  let rank = jump.anchors.length;
  // In a long section, the last matched page is usually enough. Search the
  // other pages only if the best anchor did not match there after reflow.
  const order = nearby ? [nearby.num] : [];
  for (let num = initial.num; num <= limit; num++) if (num !== nearby?.num) order.push(num);
  for (const num of order) {
    if (!active()) return;
    const page = await textOnPage(pdf, num);
    // An identical sentence may also occur above this section on the same page.
    const start = num === initial.num ? page.positions.findIndex((p) => p.ratio >= initial.ratio - 0.04) : 0;
    if (start < 0) continue;
    const from = start ? page.positions[start - 1].end : 0;
    for (let i = 0; i < rank; i++) {
      const offset = page.text.indexOf(jump.anchors[i], from);
      if (offset < 0) continue;
      const ratio = page.positions.find((p) => p.end > offset)?.ratio ?? 0;
      if (num === initial.num && ratio < initial.ratio - 0.04) continue;
      if (next && num === next.num && next.ratio && ratio > next.ratio + 0.02) continue;
      best = { num, ratio };
      rank = i;
      if (!rank) return best;
    }
  }
  return best ?? fallback;
}

// Explicit navigation aligns a heading. Edits only need to reveal the line:
// moving a visible line to the center on each keystroke fights manual scrolling.
export function followOffset(
  viewport: { scrollTop: number; clientHeight: number },
  sheet: { offsetTop: number; offsetHeight: number },
  target: Location,
  editing: boolean,
): number | undefined {
  const { scrollTop, clientHeight: height } = viewport;
  const point = sheet.offsetTop + target.ratio * sheet.offsetHeight;
  if (editing) {
    const inset = Math.min(18, height * 0.08);
    if (point >= scrollTop + inset && point <= scrollTop + height - inset) return;
  }
  const offset = Math.max(sheet.offsetTop - 16, point - height * 0.45);
  return Math.abs(scrollTop - offset) < 1 ? undefined : Math.max(0, offset);
}
