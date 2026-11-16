import { describe, expect, it } from 'vitest';
import { lineEdgePosition, verticalGlyphPosition, type PagePosition } from './page-geometry';

const latin: PagePosition = { page: 1, from: 10, to: 15, x: 70, y: 102.7, width: 30, height: 10.9, baselineX: 70, baselineY: 112, advanceX: 30, fontSize: 12, font: 0 };
const chinese: PagePosition = { ...latin, from: 15, to: 16, x: 100, y: 100, width: 12, height: 12, baselineX: 100, advanceX: 12, font: 1 };
const secondLine: PagePosition = { ...chinese, from: 16, to: 17, x: 70, y: 122.032, baselineX: 70, baselineY: 134.032 };

describe('navigation uses the shared baseline of mixed fonts', () => {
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
