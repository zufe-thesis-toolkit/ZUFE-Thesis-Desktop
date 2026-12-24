import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import { pageText, structuredPage, type PdfGroup } from './pdf-text';

type Tools = Pick<typeof import('pdfjs-dist'), 'OPS' | 'Util'>;
export type FigureBox = { run: number; left: number; top: number; right: number; bottom: number };
const cache = new WeakMap<PDFPageProxy, Promise<FigureBox[]>>();

// A bitmap has no text runs. Use only drawing operators marked as part of a
// thesis figure and tie their painted box to the same group as the caption.
// This is lazy: ordinary typing and scrolling never request an operator list.
async function measure(
  { page, content }: Awaited<ReturnType<typeof pageText>>,
  groups: Map<string, PdfGroup>,
  { OPS, Util }: Tools,
) {
  const ids = new Map<number, PdfGroup>();
  for (const [id, group] of groups) {
    if (group.kind !== 'figure' || !group.runs.length) continue;
    const suffix = /_mc(\d+)$/.exec(id);
    if (suffix) ids.set(Number(suffix[1]), group);
  }
  if (!ids.size) return [];
  const { fnArray, argsArray } = await page.getOperatorList();
  const viewport = page.getViewport({ scale: 1 });
  let transform = viewport.transform;
  // Native .typ diagrams mark box outlines as artifacts, with selectable
  // labels inside. Include only rectangles enclosing an actual figure label.
  const labels = [...new Set(ids.values())].flatMap((group) =>
    group.runs
      .filter((r) => r.str.trim() && !r.artifact && r.ratio < 0.92)
      .map((run) => {
        const item = content.items[run.index];
        const [x, y] = viewport.convertToViewportPoint(
          item.transform[4] + item.width / 2,
          item.transform[5] + item.height / 2,
        );
        return { x, y, group };
      }),
  );
  const stack: number[][] = [];
  const marked: (PdfGroup | undefined)[] = [];
  const bounds = new Map<PdfGroup, number[]>();
  for (let i = 0; i < fnArray.length; i++) {
    const op = fnArray[i];
    const args = argsArray[i];
    if (op === OPS.beginMarkedContent || op === OPS.beginMarkedContentProps) {
      marked.push(ids.get(args[1]) ?? marked.at(-1));
    } else if (op === OPS.endMarkedContent) marked.pop();
    else if (op === OPS.save) stack.push(transform);
    else if (op === OPS.transform) transform = Util.transform(transform, args);
    else if (op === OPS.paintFormXObjectBegin) {
      stack.push(transform);
      if (args[0]) transform = Util.transform(transform, args[0]);
    } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) {
      transform = stack.pop() ?? viewport.transform;
    } else {
      let group = marked.at(-1);
      if (!group && op !== OPS.constructPath) continue;
      // Typst draws SVGs with a clipped path, and raster images as a
      // transformed unit square. Both transformations include the page flip.
      const rect =
        op === OPS.constructPath
          ? args[2]
          : op === OPS.paintImageXObject || op === OPS.paintInlineImageXObject || op === OPS.paintImageMaskXObject
            ? [0, 0, 1, 1]
            : undefined;
      if (!rect || rect.length !== 4) continue;
      if (!group) {
        const box = [Infinity, Infinity, -Infinity, -Infinity];
        Util.axialAlignedBoundingBox(rect, transform, box);
        const [x1, y1, x2, y2] = box;
        if (x2 - x1 > viewport.width * 0.9 || y2 - y1 > viewport.height * 0.7 || x2 - x1 < 2 || y2 - y1 < 2)
          continue;
        group = labels.find((label) => label.x > x1 && label.x < x2 && label.y > y1 && label.y < y2)?.group;
        if (!group) continue;
      }
      const box = bounds.get(group) ?? [Infinity, Infinity, -Infinity, -Infinity];
      Util.axialAlignedBoundingBox(rect, transform, box);
      bounds.set(group, box);
    }
  }
  const result: FigureBox[] = [];
  for (const [group, [x, y, right, bottom]] of bounds) {
    const run = group.runs.find((r) => r.str.trim() && !r.artifact);
    if (!run || !(right > x && bottom > y) || x < 0 || y < 0 || right > viewport.width || bottom > viewport.height)
      continue;
    result.push({
      run: run.index,
      left: x / viewport.width,
      top: y / viewport.height,
      right: right / viewport.width,
      bottom: bottom / viewport.height,
    });
  }
  return result;
}

export async function figureBoxes(pdf: PDFDocumentProxy, num: number, tools: Tools) {
  const text = await pageText(pdf, num);
  const { page } = text;
  let result = cache.get(page);
  if (!result) {
    result = structuredPage(pdf, num).then(({ groups }) => measure(text, groups, tools));
    cache.set(page, result);
    void result.catch(() => cache.delete(page));
  }
  return result;
}
