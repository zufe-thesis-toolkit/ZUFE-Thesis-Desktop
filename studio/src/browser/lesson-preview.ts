import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Paper } from '../common/protocol';
import type { CourseStep, TourContext } from './tour-types';
import type { PreviewProps } from './props';
import type { PdfRange, SourceRange } from './selection-map';
import { pageText, structuredPage } from './pdf-text';
import { manuscriptJump } from './sync';

export type ResultState = 'shown' | 'unavailable';
export interface LessonFocus {
  paper: Paper;
  source?: SourceRange;
  jump?: PreviewProps['jump'];
  result: (state: ResultState) => void;
}
export type ResultBand = { num: number; top: number; bottom: number; detailTop?: number; focus: LessonFocus };

// Use editor offsets (visible names), never Typst file offsets. Captions and
// widths live outside the editor text and still need to focus the placement.
export function lessonFocus(
  ctx: TourContext,
  step: CourseStep,
  start: number,
  result: LessonFocus['result'],
): LessonFocus {
  const { active, paper, text, targets } = ctx;
  const goal = step.feedback?.target;
  const base = { paper, result };
  if (goal === 'author' || goal === 'keywords-cn' || goal === 'keywords-en')
    return { ...base, jump: { title: goal === 'author' ? '__cover__' : '__' + goal, field: goal } };
  if (goal === 'chapter') {
    const last = paper.chapters.filter((c) => c.kind === 'body' && !c.detached).at(-1);
    return { ...base, jump: last && manuscriptJump(paper, last, 0) };
  }
  if (!active) return base;
  const end = text.trimEnd().length;
  if (goal === 'block') {
    const line = targets.find(
      (t) => t.chapterId === active.id && t.kind === step.feedback?.kind && (t.assetPath || t.table || t.block),
    )?.line;
    if (line) {
      const lines = text.split('\n');
      const offset = lines.slice(0, line - 1).reduce((sum, s) => sum + s.length + 1, 0);
      return { ...base, source: { id: active.id, start: offset, end: offset + (lines[line - 1]?.length ?? 0) } };
    }
  }
  const from = start < end ? start : text.lastIndexOf('\n', end - 1) + 1;
  return { ...base, source: { id: active.id, start: from, end } };
}

// PDF text runs include math and table groups. The bitmap or SVG of a
// figure may have no text, so include its drawing bounds as well.
export async function lessonBand(
  pdf: PDFDocumentProxy,
  ranges: PdfRange[],
  focus: LessonFocus,
  boxes: (num: number) => Promise<{ run: number; top: number; bottom: number }[]>,
): Promise<ResultBand | undefined> {
  const num = ranges[0]?.start.num;
  if (!num) return;
  const { runs } = await pageText(pdf, num);
  let top = 1,
    bottom = 0,
    detailTop: number | undefined;
  for (const range of ranges) {
    if (range.start.num !== num) continue;
    for (let i = range.start.run; i <= range.end.run; i++) {
      const item = runs[i];
      if (!item || item.artifact || !item.str.trim()) continue;
      top = Math.min(top, item.ratio - 0.025);
      bottom = Math.max(bottom, item.ratio + 0.012);
    }
    if (range.figure) {
      for (const box of await boxes(num)) {
        if (box.run < range.start.run || box.run > range.end.run) continue;
        top = Math.min(top, box.top - 0.012);
        bottom = Math.max(bottom, box.bottom + 0.012);
        detailTop = Math.max(detailTop ?? 0, box.bottom);
      }
    }
  }
  if (bottom > top) return { num, top: Math.max(0, top), bottom: Math.min(1, bottom), detailTop, focus };
}

// A bookmark points to the white space above the heading. Find the
// heading's actual baselines, including titles that wrap onto two lines.
export async function lessonLocation(
  pdf: PDFDocumentProxy,
  focus: LessonFocus,
  num: number,
  ratio: number,
): Promise<ResultBand | undefined> {
  if (!focus.jump) return;
  if (focus.jump.field) {
    if (ratio <= 0) return;
    return { focus, num, top: Math.max(0, ratio - 0.025), bottom: Math.min(1, ratio + 0.012) };
  }
  const { groups, runs } = await structuredPage(pdf, num);
  const title = [...new Set(groups.values())].find(
    (group) => group.kind === 'title' && group.runs.some((r) => r.ratio >= ratio - 0.01),
  );
  const match =
    title?.runs.filter((r) => r.str.trim()) ??
    runs.filter((r) => !r.artifact && r.ratio >= ratio - 0.003 && r.str.trim()).slice(0, 1);
  if (!match.length) return;
  return {
    focus,
    num,
    top: Math.max(0, Math.min(...match.map((r) => r.ratio)) - 0.03),
    bottom: Math.min(1, Math.max(...match.map((r) => r.ratio)) + 0.015),
  };
}
