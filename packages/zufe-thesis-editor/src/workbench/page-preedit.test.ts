// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { paintPreedit } from './page-preedit';

afterEach(() => document.body.replaceChildren());
describe('native-baseline IME preedit', () => {
  it('positions candidate glyphs on the compiled baseline at each zoom instead of an HTML line box', () => {
    const container = document.createElement('div'); document.body.append(container);
    container.style.lineHeight = '1'; container.style.borderBottom = '1px solid black';
    for (const scale of [.75, 1, 1.5]) {
      paintPreedit(container, 'ni', { fontSize: 12, height: 12, baselineOffset: 10.3125 }, 'KaiTi', scale);
      const text = container.querySelector('svg text')!;
      expect(Number(text.getAttribute('y')) / scale).toBe(10.3125);
      expect(Number(text.getAttribute('font-size')) / scale).toBe(12);
      expect(text.textContent).toBe('ni');
      expect(container.style.lineHeight).toBe('0');
      expect(container.querySelector('svg line')).not.toBeNull();
    }
  });

  it('updates only unfinished text and removes its visibility immediately on commit or cancel', () => {
    const container = document.createElement('div'); document.body.append(container);
    const point = { fontSize: 12, height: 10.91, baselineOffset: 8.75, fontWeight: 700, fontStyle: 'italic' };
    paintPreedit(container, 'zhong', point, 'Times New Roman', 1);
    const svg = container.firstElementChild;
    paintPreedit(container, 'zhong', point, 'Times New Roman', 1);
    expect(container.firstElementChild).toBe(svg);
    paintPreedit(container, '中', point, 'Times New Roman', 1);
    expect(container.querySelector('text')?.textContent).toBe('中');
    expect(container.querySelector('text')?.getAttribute('font-weight')).toBe('700');
    expect(container.querySelector('text')?.getAttribute('font-style')).toBe('italic');
    paintPreedit(container, '', point, 'Times New Roman', 1);
    expect(container.hidden).toBe(true);
  });
});
