import type { SourceMapEntry } from '../thesis/source-map';
import type { GlyphLayout, LayoutGlyph } from './layout-types';

export interface PageGlyph extends LayoutGlyph { page: number; from: number; to: number; blockId: string; /** Local SVG instance, never serialized. */ paintId?: number }
export interface CaretPoint { page: number; x: number; y: number; height: number; fontSize: number; font: number; fontFamily?: string; baselineOffset?: number; position: number }
export interface PageRect { page: number; x: number; y: number; width: number; height: number }
/** A shaped glyph or a compiler-authored empty-line insertion point. */
export interface PagePosition extends PageRect { from: number; to: number; fontSize: number; font: number; baselineX: number; baselineY?: number; advanceX: number }
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** A source-address join, not a text search: identical words in different cells
 * or chapters have distinct byte addresses and cannot steal each other's caret. */
export function mapPageGlyphs(layout: GlyphLayout | undefined, sources: readonly SourceMapEntry[]): PageGlyph[] {
  if (!layout) return [];
  const files = new Map<string, SourceMapEntry[]>();
  for (const entry of sources) {
    const key = entry.file.replace(/^\/+/, '');
    const list = files.get(key) ?? []; list.push(entry); files.set(key, list);
  }
  for (const list of files.values()) list.sort((a, b) => a.start - b.start);
  const mapped: PageGlyph[] = [];
  const requestedFields = new Set(sources.filter(entry => entry.blockId.startsWith('field:')).map(entry => entry.blockId));
  for (const page of layout.pages) for (const glyph of page.glyphs) {
    if (glyph.field && requestedFields.has(`field:${glyph.field.id}`)) {
      mapped.push({ ...glyph, page: page.number, from: glyph.field.from, to: glyph.field.to, blockId: `field:${glyph.field.id}` });
      continue;
    }
    const source = glyph.source;
    if (!source) continue;
    const list = files.get(source.file.replace(/^\/+/, ''));
    if (!list?.length) continue;
    let low = 0, high = list.length;
    while (low < high) { const middle = (low + high) >>> 1; if (list[middle].end <= source.start) low = middle + 1; else high = middle; }
    const matches: SourceMapEntry[] = [];
    for (let index = low; index < list.length && list[index].start < source.end; index++) if (list[index].end > source.start) matches.push(list[index]);
    if (!matches.length) continue;
    // TOC entries and running headers can reuse a heading's original span.
    // Only glyphs inside that actual editable block are an input target.
    if (!matches[0].blockId.startsWith('field:') && glyph.blockId !== matches[0].blockId) continue;
    const from = Math.min(...matches.map(entry => entry.from)), to = Math.max(...matches.map(entry => entry.to));
    mapped.push({ ...glyph, page: page.number, from, to, blockId: matches[0].blockId });
  }
  return mapped;
}

function distance(value: number, start: number, size: number): number { return Math.max(start - value, 0, value - start - size); }
export function hitGlyph(glyphs: readonly PagePosition[], page: number, x: number, y: number): { position: number; affinity: -1 | 1; glyph: PagePosition } | null {
  const candidates = glyphs.filter(glyph => glyph.page === page);
  if (!candidates.length) return null;
  const vertical = Math.min(...candidates.map(glyph => distance(y, glyph.y, glyph.height)));
  const nearest = candidates.filter(glyph => distance(y, glyph.y, glyph.height) <= vertical + .25);
  // A Latin glyph has a different ascent/descent from the Chinese glyph next
  // to it. Once a physical baseline is hit, consider the entire row; filtering
  // each glyph by its ink box makes clicks above Latin text jump to Chinese.
  const baseline = (glyph: PagePosition) => glyph.baselineY ?? glyph.y + glyph.height * .8;
  const line = candidates.filter(glyph => nearest.some(item => Math.abs(baseline(item) - baseline(glyph)) < .75));
  const glyph = line.reduce((best, item) => distance(x, item.x, item.width) < distance(x, best.x, best.width) ? item : best);
  const rtl = glyph.advanceX < 0;
  const text = (glyph as PagePosition & { text?: string }).text;
  if (text && text.length === glyph.to-glyph.from && text.length > 1) {
    const boundaries = [0,...Array.from(graphemes.segment(text),part => part.index+part.segment.length)];
    const fraction = Math.max(0,Math.min(1,(x-glyph.x)/Math.max(.001,glyph.width)));
    const index = Math.round((rtl ? 1-fraction : fraction)*(boundaries.length-1));
    return { position:glyph.from+boundaries[index],affinity:index ? -1 : 1,glyph };
  }
  const after = rtl ? x < glyph.x + glyph.width / 2 : x >= glyph.x + glyph.width / 2;
  return { position: after ? glyph.to : glyph.from, affinity: after ? -1 : 1, glyph };
}

export function glyphCaret(glyphs: readonly PagePosition[], position: number, affinity: -1 | 1 = 1): CaretPoint | null {
  const inside = glyphs.find(glyph => glyph.from < position && glyph.to > position);
  const next = glyphs.find(glyph => glyph.from === position);
  let previous: PagePosition | undefined;
  for (let index = glyphs.length - 1; index >= 0; index--) if (glyphs[index].to === position) { previous = glyphs[index]; break; }
  const glyph = inside ?? (affinity === 1 ? next ?? previous : previous ?? next);
  if (!glyph) return null;
  const part = Math.max(0, Math.min(1, (position - glyph.from) / Math.max(1, glyph.to - glyph.from)));
  return { page: glyph.page, x: glyph.baselineX + glyph.advanceX * part, y: glyph.y, height: glyph.height, fontSize: glyph.fontSize, font: glyph.font, baselineOffset: glyph.baselineY === undefined ? undefined : glyph.baselineY - glyph.y, position };
}

export function selectionRects(glyphs: readonly PageGlyph[], from: number, to: number): PageRect[] {
  const selected = glyphs.filter(glyph => glyph.to > from && glyph.from < to).sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x);
  const rects: PageRect[] = [];
  for (const glyph of selected) {
    const previous = rects.at(-1);
    if (previous && previous.page === glyph.page && Math.abs(previous.y - glyph.y) < .75 && Math.abs(previous.height - glyph.height) < .75 && glyph.x <= previous.x + previous.width + 3) previous.width = Math.max(previous.width, glyph.x + glyph.width - previous.x);
    else rects.push({ page: glyph.page, x: glyph.x, y: glyph.y, width: Math.max(.5, glyph.width), height: glyph.height });
  }
  return rects;
}

export function verticalGlyphPosition(glyphs: readonly PagePosition[], position: number, direction: -1 | 1, preferredX?: number, affinity: -1 | 1 = 1): number | null {
  const caret = glyphCaret(glyphs, position, affinity);
  if (!caret) return null;
  const baseline = caret.y + (caret.baselineOffset ?? caret.height * .8);
  const rowBaseline = (glyph: PagePosition) => glyph.baselineY ?? glyph.y + glyph.height * .8;
  const rows = glyphs.filter(glyph => direction < 0
    ? glyph.page < caret.page || (glyph.page === caret.page && rowBaseline(glyph) < baseline - .75)
    : glyph.page > caret.page || (glyph.page === caret.page && rowBaseline(glyph) > baseline + .75));
  if (!rows.length) return null;
  const sorted = rows.sort((a, b) => direction * (a.page - b.page || rowBaseline(a) - rowBaseline(b)));
  const row = sorted[0];
  const hit = hitGlyph(rows.filter(glyph => glyph.page === row.page && Math.abs(rowBaseline(glyph) - rowBaseline(row)) < .75), row.page, preferredX ?? caret.x, row.y + row.height / 2);
  return hit?.position ?? null;
}

export function lineEdgePosition(glyphs: readonly PagePosition[], position: number, edge: 'start' | 'end', affinity: -1 | 1 = 1): number | null {
  const caret = glyphCaret(glyphs, position, affinity);
  if (!caret) return null;
  const baseline = caret.y + (caret.baselineOffset ?? caret.height * .8);
  const row = glyphs.filter(glyph => glyph.page === caret.page && Math.abs((glyph.baselineY ?? glyph.y + glyph.height * .8) - baseline) < .75);
  return row.length ? (edge === 'start' ? Math.min(...row.map(glyph => glyph.from)) : Math.max(...row.map(glyph => glyph.to))) : null;
}
