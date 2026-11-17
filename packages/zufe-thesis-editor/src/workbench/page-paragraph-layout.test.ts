import { describe, expect, it } from 'vitest';
import { positionParagraph, type ParagraphToken } from './page-paragraph-layout';

// Captured from native Typst 0.15.1+zufe.1 using the bundled ZUFE template's
// src/styles/paragraph.typ. Body: 160 mm measure, 25 mm left margin, 12 pt
// SimSun; the digit uses Times New Roman with a native advance of 6 pt.
// These are compiler glyph positions, not values produced by the local line
// breaker. Keep this small fixture independent of acceptance/cache files.
const nativeParagraph = {
  text: '第1段。本文使用学校模板验证编辑器，文字内容用于检查光标、段落换行和实时编译的一致性。本文使用学校模板验证编辑器，文字内容用于检查光标、段落换行和实时编译的一致性。本文使用学校模板验证编辑器，文字内容用于检查光标、段落换行和实时编译的一致性。',
  rows: [
    {
      text: '第1段。本文使用学校模板验证编辑器，文字内容用于检查光标、段落换行和实时',
      x: [94.866, 109.753, 118.64, 130.64, 141.956, 153.956, 165.956, 177.956, 189.956, 201.956, 213.956, 225.956, 237.956, 249.956, 261.956, 273.956, 285.956, 297.956, 309.14, 321.14, 333.14, 345.14, 357.14, 369.14, 381.14, 393.14, 405.14, 417.14, 429.14, 440.42, 452.42, 464.42, 476.42, 488.42, 500.42, 512.42],
    },
    {
      text: '编译的一致性。本文使用学校模板验证编辑器，文字内容用于检查光标、段落换行和实',
      x: [70.866, 82.866, 94.866, 106.866, 118.866, 130.866, 142.866, 154.11, 166.11, 178.11, 190.11, 202.11, 214.11, 226.11, 238.11, 250.11, 262.11, 274.11, 286.11, 298.11, 310.11, 321.21, 333.21, 345.21, 357.21, 369.21, 381.21, 393.21, 405.21, 417.21, 429.21, 441.21, 452.418, 464.418, 476.418, 488.418, 500.418, 512.418],
    },
    {
      text: '时编译的一致性。本文使用学校模板验证编辑器，文字内容用于检查光标、段落换行和',
      x: [70.866, 82.866, 94.866, 106.866, 118.866, 130.866, 142.866, 154.866, 166.11, 178.11, 190.11, 202.11, 214.11, 226.11, 238.11, 250.11, 262.11, 274.11, 286.11, 298.11, 310.11, 322.11, 333.21, 345.21, 357.21, 369.21, 381.21, 393.21, 405.21, 417.21, 429.21, 441.21, 453.21, 464.418, 476.418, 488.418, 500.418, 512.418],
    },
    {
      text: '实时编译的一致性。',
      x: [70.866, 82.866, 94.866, 106.866, 118.866, 130.866, 142.866, 154.866, 166.866],
    },
  ],
};

describe('local paragraph placement matches the native school template', () => {
  it('preserves all four native line breaks and sub-millipoint glyph positions', () => {
    const tokens: ParagraphToken[] = [...nativeParagraph.text].map(value => {
      const latin = value === '1';
      return { value, width: latin ? 6 : 12, size: 12, family: latin ? 'Times New Roman' : 'SimSun', bold: false, latin };
    });
    const layout = positionParagraph(tokens, 160 * 72 / 25.4, 12, 25 * 72 / 25.4)!;

    expect(layout.rows).toBe(nativeParagraph.rows.length);
    expect(layout.placed).toHaveLength(tokens.length);
    expect(nativeParagraph.rows.map(row => row.text).join('')).toBe(nativeParagraph.text);
    for (const [index, expected] of nativeParagraph.rows.entries()) {
      const actual = layout.placed.filter(token => token.row === index);
      expect(actual.map(token => layout.tokens[token.index].value).join('')).toBe(expected.text);
      expect(actual).toHaveLength(expected.x.length);
      for (const [column, token] of actual.entries()) {
        expect(Math.abs(token.x - expected.x[column]), `row ${index + 1}, column ${column + 1}`).toBeLessThan(0.001);
      }
    }
  });
});
