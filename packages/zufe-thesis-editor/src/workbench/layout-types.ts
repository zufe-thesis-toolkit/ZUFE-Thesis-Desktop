/** All geometry is taken from the compiled Typst frame, in page-local points. */
export interface GlyphSource {
  file: string;
  /** UTF-8 source byte offsets, exclusive end. */
  start: number;
  end: number;
  kind: 'text' | 'token';

}

export interface LayoutGlyph {
  field?: { id: string; from: number; to: number } | null;
  text: string;
  blockId: string | null;
  font: number;
  fontSize: number;
  /** Transformed advance cell bounded by the font's native ascent/descent. */
  x: number; y: number; width: number; height: number;
  baselineX: number; baselineY: number;
  advanceX: number; advanceY: number;
  source: GlyphSource | null;
}

export interface GlyphLayout {
  milliseconds?: number;
  readMilliseconds?: number;
  workerMilliseconds?: number;
  version: 1;
  units: 'pt';
  pages: { number: number; width: number; height: number; glyphs: LayoutGlyph[] }[];
  fonts: { id: number; family: string; style: string; weight: number; stretch: number; index: number }[];
  anchors: Record<string, unknown>[];
}
