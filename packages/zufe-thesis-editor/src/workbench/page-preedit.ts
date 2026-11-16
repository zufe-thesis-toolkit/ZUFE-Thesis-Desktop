interface PreeditMetrics {
  height: number;
  fontSize: number;
  baselineOffset?: number;
  fontWeight?: number;
  fontStyle?: string;
}
const SVG_NS = 'http://www.w3.org/2000/svg';
const painted = new WeakMap<HTMLElement, { signature: string; svg: SVGSVGElement }>();

/** IME candidates use the same native baseline as committed Typst glyphs.
 * A browser HTML line box must not add its own ascent or vertical centering. */
export function paintPreedit(element: HTMLElement, value: string, point: PreeditMetrics, family: string, scale: number): void {
  element.hidden = !value;
  if (!value) return;
  const size = point.fontSize * scale, height = Math.max(1, point.height * scale);
  const baseline = (point.baselineOffset ?? Math.min(point.height, point.fontSize * .8)) * scale;
  const signature = JSON.stringify([value, size, height, baseline, family, point.fontWeight, point.fontStyle]);
  const previous = painted.get(element);
  if (previous?.signature === signature && previous.svg.parentElement === element) return;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('height', String(height)); svg.setAttribute('aria-hidden', 'true');
  svg.style.cssText = 'display:block;overflow:visible;';
  const text = document.createElementNS(SVG_NS, 'text');
  text.setAttribute('x', '0'); text.setAttribute('y', String(baseline));
  text.setAttribute('dominant-baseline', 'alphabetic'); text.setAttribute('fill', 'currentColor');
  text.setAttribute('font-size', String(size)); text.setAttribute('font-weight', String(point.fontWeight ?? 400));
  text.setAttribute('font-style', point.fontStyle === 'italic' ? 'italic' : 'normal');
  text.style.fontFamily = family; text.style.whiteSpace = 'pre'; text.textContent = value;
  svg.append(text); element.replaceChildren(svg);
  element.style.fontSize = `${size}px`; element.style.fontFamily = family;
  element.style.lineHeight = '0'; element.style.borderBottom = '0'; element.style.background = '#fff';
  element.style.height = `${height}px`;
  // Native SVG measurement supplies width only; the baseline never depends on
  // browser line-box geometry. The estimate is for non-layout test environments.
  let measured = 0;
  try { measured = text.getComputedTextLength(); } catch { /* No SVG layout in DOM-only tests. */ }
  const width = Math.max(1, Number.isFinite(measured) && measured > 0 ? measured : Array.from(value).length * size * .6);
  svg.setAttribute('width', String(width)); element.style.width = `${width}px`;
  const underline = document.createElementNS(SVG_NS, 'line');
  underline.setAttribute('x1', '0'); underline.setAttribute('x2', String(width));
  underline.setAttribute('y1', String(height - .5)); underline.setAttribute('y2', String(height - .5));
  underline.setAttribute('stroke', 'currentColor'); underline.setAttribute('stroke-width', '1');
  svg.append(underline); painted.set(element, { signature, svg });
}
