import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { OPS, Util, TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import { figureBoxes } from './pdf-figures';
import { pageText } from './pdf-text';
import type { PdfPoint, PdfRange } from './selection-map';
import type { ResultBand } from './lesson-preview';

const highlightKey = 'zufe-pdf-selection';

function highlight(runs: HTMLElement[], num: number, ranges: PdfRange[]) {
  const selected = new Highlight();
  for (const { start, end } of ranges) {
    if (start.num !== num) continue;
    const first = runs[start.run]?.firstChild;
    const last = runs[end.run]?.firstChild;
    if (!first?.isConnected || !last?.isConnected) continue;
    const range = new Range();
    range.setStart(first, start.offset);
    range.setEnd(last, end.offset);
    selected.add(range);
  }
  if (!selected.size) return;
  const shared = CSS.highlights.get(highlightKey) ?? new Highlight();
  for (const range of selected) shared.add(range);
  CSS.highlights.set(highlightKey, shared);
  return () => {
    for (const range of selected) shared.delete(range);
    if (!shared.size) CSS.highlights.delete(highlightKey);
  };
}

type Frame = { pdf: PDFDocumentProxy; width: number; num: number };
type Props = Frame & { interactive: boolean; selection: PdfRange[]; band?: ResultBand };

export function Sheet({ pdf, num, width, interactive, selection, band }: Props) {
  const node = useRef<HTMLDivElement>(null);
  const paintHost = useRef<HTMLDivElement>(null);
  const textHost = useRef<HTMLDivElement>(null);
  const figures = useRef<HTMLDivElement>(null);
  const [visible, show] = useState(false);
  const [frame, setFrame] = useState<Frame>();
  const [failed, setFailed] = useState<Frame>();
  const [layer, setLayer] = useState<TextLayer>();
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => show(entry.isIntersecting), { rootMargin: '120px' });
    observer.observe(node.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const host = paintHost.current!;
    if (!visible) {
      // Retire the expensive canvas immediately. Removing text from a live
      // browser selection would silently move its anchor on each scroll.
      host.replaceChildren();
      const text = textHost.current!;
      const doc = text.ownerDocument;
      const release = () => {
        const selection = doc.getSelection();
        if (selection && !selection.isCollapsed && selection.containsNode(text, true)) return;
        doc.removeEventListener('selectionchange', release);
        setFrame(undefined);
      };
      doc.addEventListener('selectionchange', release);
      release();
      return () => doc.removeEventListener('selectionchange', release);
    }
    let cancelled = false;
    let task: RenderTask | undefined;
    async function paint() {
      const page = await pdf.getPage(num);
      if (cancelled) return;
      const density = Math.min(window.devicePixelRatio || 1, 2.5, 3000 / width);
      const viewport = page.getViewport({ scale: (width * density) / page.getViewport({ scale: 1 }).width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      task = page.render({ canvas, viewport });
      await task.promise;
      if (!cancelled) {
        host.replaceChildren(canvas);
        setFrame({ pdf, width, num });
      }
    }
    void paint().catch(() => {
      if (!cancelled) {
        setFrame(undefined);
        setFailed({ pdf, width, num });
        host.textContent = '本页显示失败';
      }
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, num, width, visible]);

  // Never let a stale text layer intercept input while the last successful
  // canvas is being retained. PDF painting does not wait for text extraction.
  const enabled = interactive && frame?.pdf === pdf && frame.width === width && frame.num === num;
  useLayoutEffect(() => {
    if (!band) return;
    if (!enabled) {
      if (failed?.pdf === pdf && failed.width === width) band.focus.result('unavailable');
      return;
    }
    const frameId = requestAnimationFrame(() => band.focus.result('shown'));
    return () => cancelAnimationFrame(frameId);
  }, [band, enabled, failed, pdf, width]);
  useLayoutEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let active: TextLayer | undefined;
    const host = textHost.current!;
    async function render() {
      const { page, content, runs } = await pageText(pdf, num);
      if (cancelled) return;
      const scale = width / page.getViewport({ scale: 1 }).width;
      const container = document.createElement('div');
      container.className = 'zp-text';
      container.style.setProperty('--total-scale-factor', String(scale));
      active = new TextLayer({ textContentSource: content, container, viewport: page.getViewport({ scale }) });
      await active.render();
      if (cancelled) return;
      active.textDivs.forEach((span, index) => {
        span.dataset.run = String(index);
        if (runs[index]?.artifact) span.dataset.artifact = 'true';
      });
      host.replaceChildren(container);
      setLayer(active);
    }
    void render().catch(() => {
      // A malformed text run must not hide a valid PDF canvas.
      if (!cancelled) host.replaceChildren();
    });
    return () => {
      cancelled = true;
      active?.cancel();
      setLayer(undefined);
      host.replaceChildren();
    };
  }, [enabled, pdf, width, num]);
  useLayoutEffect(() => {
    if (enabled && layer && selection.length) return highlight(layer.textDivs, num, selection);
  }, [selection, layer, num, enabled]);

  useEffect(() => {
    if (!enabled || !selection.some((range) => range.figure && range.start.num === num)) return;
    let active = true;
    const host = figures.current!;
    void figureBoxes(pdf, num, { OPS, Util })
      .then((boxes) => {
        if (!active) return;
        for (const { run, left, top, right, bottom } of boxes) {
          if (!selection.some((r) => r.start.num === num && r.start.run <= run && r.end.run >= run)) continue;
          const outline = document.createElement('div');
          outline.className = 'zp-figure-selection';
          Object.assign(outline.style, {
            left: left * 100 + '%',
            top: top * 100 + '%',
            width: (right - left) * 100 + '%',
            height: (bottom - top) * 100 + '%',
          });
          host.append(outline);
        }
      })
      .catch(() => {
        /* The text layer still highlights the caption. */
      });
    return () => {
      active = false;
      host.replaceChildren();
    };
  }, [selection, enabled, num, pdf]);

  return (
    <div ref={node} className="zp-sheet" data-page={num} aria-label={'第 ' + num + ' 页'} style={{ width }}>
      <div className="zp-canvas" ref={paintHost} />
      {enabled && band && (
        <div
          className="zp-lesson-result"
          aria-hidden="true"
          style={{ top: band.top * 100 + '%', height: (band.bottom - band.top) * 100 + '%' }}
        />
      )}
      <div ref={figures} aria-hidden="true" />
      <div ref={textHost} className="zp-text-host" />
    </div>
  );
}

function point(node: Node, offset: number): PdfPoint | undefined {
  const span = node.nodeType === Node.TEXT_NODE ? node.parentElement : (node as Element);
  if (!span?.matches('.zp-text span[data-run]')) return;
  const sheet = span.closest<HTMLElement>('.zp-sheet');
  if (!sheet) return;
  return {
    num: Number(sheet.dataset.page),
    run: Number(span.getAttribute('data-run')),
    offset: span === node && offset > 0 ? span.textContent.length : offset,
  };
}

// Read the DOM range rather than its string value so two identical phrases
// (including single Chinese characters) remain distinguishable.
export async function pdfHit(pdf: PDFDocumentProxy, host: HTMLElement, x: number, y: number) {
  const selection = host.ownerDocument.getSelection();
  if (selection?.rangeCount && !selection.isCollapsed) {
    const range = selection.getRangeAt(0);
    if (!host.contains(range.commonAncestorContainer)) return;
    const start = point(range.startContainer, range.startOffset);
    const end = point(range.endContainer, range.endOffset);
    if (start && end) return { start, end };
  }
  const el = document.elementFromPoint(x, y);
  if (!el || !host.contains(el)) return;
  const layer = el.closest('.zp-text');
  if (!layer) return;
  const caret = document.caretPositionFromPoint(x, y);
  if (caret && layer.contains(caret.offsetNode)) {
    const start = point(caret.offsetNode, caret.offset);
    if (start && el.hasAttribute('data-run')) return { start };
  }
  // Chinese text may be drawn one glyph per span. Accept a click in a
  // small gap between them, but never turn a page margin into a jump.
  let distance = 14;
  let start: PdfPoint | undefined;
  for (const span of layer.querySelectorAll<HTMLElement>('span[data-run]')) {
    if (!span.textContent.trim()) continue;
    const box = span.getBoundingClientRect();
    const dx = Math.max(0, box.left - x, x - box.right);
    const dy = Math.max(0, box.top - y, y - box.bottom);
    const d = Math.hypot(dx, dy * 2);
    if (d >= distance) continue;
    distance = d;
    start = point(span, x > (box.left + box.right) / 2 ? 1 : 0);
  }
  if (start) return { start };
  const sheet = layer.closest<HTMLElement>('.zp-sheet');
  if (!sheet) return;
  const num = Number(sheet.dataset.page);
  const rect = sheet.getBoundingClientRect();
  const dx = (x - rect.left) / rect.width;
  const dy = (y - rect.top) / rect.height;
  const figure = (await figureBoxes(pdf, num, { OPS, Util })).find(
    (b) => dx >= b.left && dx <= b.right && dy >= b.top && dy <= b.bottom,
  );
  if (figure) return { start: { num, run: figure.run, offset: 0 } };
}
