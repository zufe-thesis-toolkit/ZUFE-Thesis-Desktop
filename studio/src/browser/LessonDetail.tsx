import { useLayoutEffect, useRef } from 'react';
import { ZoomIn } from 'lucide-react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { pageText } from './pdf-text';
import type { ResultBand } from './lesson-preview';

// Fit only the ink on the highlighted lines. Rendering the PDF crop at
// device resolution keeps the type legible even on a 35% page preview.
// This secondary view never changes the zoom setting or the actual PDF.
export function LessonDetail({ pdf, band, width }: { pdf: PDFDocumentProxy; band: ResultBand; width: number }) {
  const root = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const panel = root.current!;
    const crop = host.current!;
    let cancelled = false;
    let task: RenderTask | undefined;
    panel.hidden = true;
    async function render() {
      const { page, runs, content } = await pageText(pdf, band.num);
      if (cancelled) return;
      const unit = page.getViewport({ scale: 1 });
      let x = unit.width,
        y = unit.height,
        right = 0,
        bottom = 0;
      for (const run of runs) {
        if (run.artifact || !run.str.trim() || run.ratio < (band.detailTop ?? band.top) || run.ratio > band.bottom)
          continue;
        const item = content.items[run.index];
        const [left, baseline] = unit.convertToViewportPoint(item.transform[4], item.transform[5]);
        x = Math.min(x, left);
        y = Math.min(y, baseline - item.height);
        right = Math.max(right, left + item.width);
        bottom = Math.max(bottom, baseline + item.height * 0.3);
      }
      if (!(right > x && bottom > y)) return;
      x = Math.max(0, x - 6);
      y = Math.max(0, y - 3);
      const w = right - x + 6,
        h = bottom - y + 3;
      const scale = Math.min(1.7, (width - 32) / w, 116 / h);
      if (scale <= 0 || scale * unit.width <= width * 1.06) return;
      const resolution = scale * Math.min(2.5, window.devicePixelRatio || 1);
      const viewport = page.getViewport({ scale: resolution, offsetX: -x * resolution, offsetY: -y * resolution });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(w * resolution);
      canvas.height = Math.ceil(h * resolution);
      canvas.style.width = Math.ceil(w * scale) + 'px';
      task = page.render({ canvas, viewport });
      await task.promise;
      if (!cancelled) {
        crop.replaceChildren(canvas);
        panel.hidden = false;
      }
    }
    void render().catch(() => {
      /* The main PDF remains available if the optional detail cannot be painted. */
    });
    return () => {
      cancelled = true;
      task?.cancel();
      crop.replaceChildren();
    };
  }, [pdf, band, width]);
  return (
    <div className="zp-lesson-detail" role="figure" aria-label="本次排版的局部放大" ref={root} hidden>
      <span>
        <ZoomIn size={14} /> 排版细节 · 第 {band.num} 页
      </span>
      <div ref={host} />
    </div>
  );
}
