import { describe, expect, it } from 'vitest';
import { hitGlyph, lineEdgePosition, verticalGlyphPosition, type PagePosition } from './page-geometry';

const latin: PagePosition = { page: 1, from: 10, to: 15, x: 70, y: 102.7, width: 30, height: 10.9, baselineX: 70, baselineY: 112, advanceX: 30, fontSize: 12, font: 0 };
const chinese: PagePosition = { ...latin, from: 15, to: 16, x: 100, y: 100, width: 12, height: 12, baselineX: 100, advanceX: 12, font: 1 };
const secondLine: PagePosition = { ...chinese, from: 16, to: 17, x: 70, y: 122.032, baselineX: 70, baselineY: 134.032 };

describe('navigation uses the shared baseline of mixed fonts', () => {
  it('hits Latin text at every height of its Chinese neighbour without jumping blocks', () => {
    for (const y of [99, 100, 102, 108, 112, 114]) {
      expect(hitGlyph([latin, chinese, secondLine], 1, 71, y)?.position).toBe(10);
      expect(hitGlyph([latin, chinese, secondLine], 1, 99, y)?.position).toBe(15);
    }
    expect(hitGlyph([latin, chinese, secondLine], 1, 71, 128)?.position).toBe(16);
  });
  it('allows a caret inside a Latin ligature while keeping an emoji grapheme intact', () => {
    const ligature = { ...latin, text:'fi',from:10,to:12,width:12,advanceX:12 };
    expect(hitGlyph([ligature],1,76,108)?.position).toBe(11);
    const emoji = { ...ligature,text:'👩‍💻',to:10+'👩‍💻'.length };
    expect(hitGlyph([emoji],1,74,108)?.position).toBe(10);
    expect(hitGlyph([emoji],1,78,108)?.position).toBe(emoji.to);
  });
  it('Home and End span the entire Chinese/Latin line', () => {
    expect(lineEdgePosition([latin, chinese, secondLine], 16, 'start')).toBe(16);
    expect(lineEdgePosition([latin, chinese], 16, 'start')).toBe(10);
    expect(lineEdgePosition([latin, chinese], 10, 'end')).toBe(16);
  });
  it('vertical movement skips font ascent differences within the same line', () => {
    expect(verticalGlyphPosition([latin, chinese, secondLine], 10, 1, 70)).toBe(16);
    expect(verticalGlyphPosition([latin, chinese, secondLine], 17, -1, 70)).toBe(10);
  });
});
