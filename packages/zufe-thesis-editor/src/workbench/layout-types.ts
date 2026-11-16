/** All geometry is taken from the compiled Typst frame, in page-local points. */
export interface GlyphSource {
  file: string;
  /** UTF-8 source byte offsets, exclusive end. */
  start: number;
  end: number;
  startUtf16: number | null;
  endUtf16: number | null;
  kind: 'text' | 'token';
  spanStart: number;
  spanEnd: number;
  within: number;
  syntaxKind: string;
}

export interface LayoutGlyph {
  field?: { id: string; from: number; to: number } | null;
  text: string;
  glyphId: number;
  run: number;
  itemText: string;
  /** Byte range within itemText. */
  itemStart: number;
  itemEnd: number;
  /** UTF-16 range within itemText, not within a document block. */
  clusterStart: number;
  clusterEnd: number;
  blockId: string | null;
  font: number;
  fontSize: number;
  direction: 'ltr' | 'rtl' | 'ttb';
  /** Transformed advance cell bounded by the font's native ascent/descent. */
  x: number; y: number; width: number; height: number;
  baselineX: number; baselineY: number;
  originX: number; originY: number;
  advanceX: number; advanceY: number;
  quad: [number, number][];
  source: GlyphSource | null;
}

export interface GlyphLayout {
  version: 1;
  units: 'pt';
  pages: { number: number; width: number; height: number; glyphs: LayoutGlyph[] }[];
  fonts: { id: number; family: string; style: string; weight: number; stretch: number; index: number }[];
  anchors: Record<string, unknown>[];
}
