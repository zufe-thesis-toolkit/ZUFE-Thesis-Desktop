import { diffArrays } from 'diff';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Chapter, Paper, Target } from '../common/protocol';
import { bibEntries } from '../common/bibliography';
import { chapterLabel, chapterName, sections } from '../common/numbering';
import { hideHeadingLabels, type ManuscriptNames } from '../common/names';
import { formulas } from '../common/inline-math';
import { bibFile } from './groups';
import { destination, numberedTitle, type Location } from './sync';
import { structuredPage, type Run } from './pdf-text';

export type Manuscript = { paper: Paper; names: ManuscriptNames; targets: Target[] };
export type SourceRange = { id: string; start: number; end: number };
export type PdfPoint = { num: number; run: number; offset: number };
export type PdfRange = { start: PdfPoint; end: PdfPoint; ratio: number; figure?: boolean };
type SourceToken = { value: string; start: number; end: number };
type PdfToken = PdfRange & { value: string; continued?: boolean; more?: PdfToken[] };
type Binding = { source: SourceToken; printed: PdfToken };
type Part = { chapter: Chapter; from: Location; until?: Location };

export const editorText = (chapter: Chapter, names: ManuscriptNames) =>
  hideHeadingLabels(names.display(chapter.text));

// Coordinates always refer to the original UTF-16 string. Normalization
// happens only on comparison tokens, including ligatures and full-width text.
function letters(text: string, emit: (value: string, from: number, to: number) => void, base = 0) {
  let at = base;
  for (const char of text) {
    const to = at + char.length;
    if (!/[\s\u00ad\u200b\ufeff]/u.test(char))
      for (const value of char.normalize('NFKC').replace(/[“”]/g, '"').replace(/[‘’]/g, "'")) emit(value, at, to);
    at = to;
  }
}

function sourceTokens(source: Manuscript, chapter: Chapter) {
  const text = editorText(chapter, source.names);
  const spans: SourceToken[] = formulas(text).map(({ start, end, display }) => ({
    start,
    end,
    value: display ? ':equation' : ':inline',
  }));
  const placements = new Map(
    source.targets.filter((t) => t.chapterId === chapter.id && t.kind !== 'section').map((t) => [t.line, t.kind]),
  );
  let at = 0;
  for (const [i, line] of text.split('\n').entries()) {
    for (const hit of source.names.mentions(line)) {
      const kind = hit.block && placements.get(i + 1);
      spans.push({
        start: at + hit.from - Number(hit.block),
        end: at + hit.to + Number(hit.block),
        value: kind ? ':' + kind : ':reference',
      });
    }
    at += line.length + 1;
  }
  const tokens: SourceToken[] = [];
  const plain = (value: string, start: number, end: number) => {
    if (!/[*~^#\x60\\]/.test(value)) tokens.push({ value, start, end });
  };
  at = 0;
  for (const span of spans.sort((a, b) => a.start - b.start)) {
    if (span.start < at) continue;
    letters(text.slice(at, span.start), plain, at);
    tokens.push(span);
    at = span.end;
  }
  letters(text.slice(at), plain, at);
  return tokens;
}

function point(num: number, run: Run, offset: number): PdfPoint {
  return { num, run: run.index, offset };
}

function pageTokens({ groups, runs }: Awaited<ReturnType<typeof structuredPage>>, num: number, part: Part) {
  const tokens: PdfToken[] = [];
  const inside = (run: Run) =>
    !run.artifact &&
    !!run.str.trim() &&
    (num !== part.from.num || run.ratio >= part.from.ratio - 0.006) &&
    (num !== part.until?.num || run.ratio < part.until.ratio - 0.006) &&
    !(run.ratio > 0.92 && /^[0-9ivxlcdm]+$/i.test(run.str.trim()));
  const abstract = part.chapter.kind.startsWith('abstract-');
  let heading: PdfRange | undefined;
  for (const run of runs) {
    if (!inside(run)) continue;
    const group = run.id && groups.get(run.id);
    if (group) {
      const kind = group.kind;
      if (kind !== 'paragraph' && kind !== 'heading') {
        if (run !== group.runs.find(inside)) continue;
        const last = group.runs.findLast(inside)!;
        const range = { start: point(num, run, 0), end: point(num, last, last.str.length), ratio: run.ratio };
        if (kind === 'title') heading = range;
        else if (kind === 'reference' && /[\p{L}]{2,}/u.test(group.runs.map((r) => r.str).join(''))) {
          // A hyperlink with a readable title is editable text.
          for (const child of group.runs) if (inside(child)) append(child);
        } else tokens.push({ ...range, value: ':' + kind, continued: group.continued });
        continue;
      }
      if (abstract && run === group.runs[0]) {
        const value = group.runs
          .map((r) => r.str)
          .join('')
          .replace(/\s/g, '');
        if (/^(关键词|keywords)[:：]/i.test(value)) return { tokens, done: true, heading };
      }
    }
    append(run);
  }
  function append(run: Run) {
    letters(run.str, (value, start, end) =>
      tokens.push({
        value,
        start: point(num, run, start),
        end: point(num, run, end),
        ratio: run.ratio,
      }),
    );
  }
  return { tokens, heading, done: false };
}

// Match in reading order, not by searching for the first occurrence of the
// selected words. Cap edit distance for custom templates with unrelated text.
export function align(source: SourceToken[], printed: PdfToken[]): Binding[] {
  const left = source.map((x) => x.value);
  const right = printed.map((x) => x.value);
  const result: Binding[] = [];
  if (!left.length || !right.length) return result;
  const changes = diffArrays(left, right, { maxEditLength: 320, timeout: 24 });
  let a = 0,
    b = 0;
  if (changes) {
    for (const change of changes) {
      if (change.added) b += change.count;
      else if (change.removed) a += change.count;
      else for (let j = 0; j < change.count; j++) result.push({ source: source[a++], printed: printed[b++] });
    }
    return result;
  }
  // For a large divergence retain ordered exact runs, anchored with context.
  // This is linear even for a long appendix of repeated numbers.
  const anchors = new Map<string, number>();
  const size = 10;
  for (let i = 0; i <= right.length - size; i++) {
    const key = right.slice(i, i + size).join('\0');
    anchors.set(key, anchors.has(key) ? -1 : i);
  }
  while (a <= left.length - size) {
    const match = anchors.get(left.slice(a, a + size).join('\0'));
    if (match === undefined || match < b) {
      a++;
      continue;
    }
    b = match;
    while (a < left.length && left[a] === right[b]) result.push({ source: source[a++], printed: printed[b++] });
  }
  return result;
}

const compare = (a: PdfPoint, b: PdfPoint) => a.num - b.num || a.run - b.run || a.offset - b.offset;
const lineText = (runs: Run[], run: Run) =>
  runs
    .filter((other) => Math.abs(other.ratio - run.ratio) < 0.006)
    .map((r) => r.str)
    .join('')
    .replace(/\s/g, '');
const titleKey = (title: string) => numberedTitle(title).normalize('NFKC').toLowerCase();

async function parts(pdf: PDFDocumentProxy, paper: Paper) {
  const outline = (await pdf.getOutline()) ?? [];
  const starts = await Promise.all(outline.map((item) => destination(pdf, item)));
  const used = new Set<string>();
  const result: Part[] = [];
  for (const [index, item] of outline.entries()) {
    const from = starts[index];
    if (!from) continue;
    const title = titleKey(item.title);
    const candidates = paper.chapters.filter((c) => !used.has(c.id) && !c.detached);
    const chapter =
      candidates.find((c) => titleKey(chapterLabel(paper, c)) === title) ??
      candidates.find((c) => titleKey(chapterName(c)) === title);
    if (!chapter) continue;
    used.add(chapter.id);
    result.push({ chapter, from, until: starts[index + 1] });
  }
  return result;
}

async function bind(pdf: PDFDocumentProxy, manuscript: Manuscript, part: Part) {
  const source = sourceTokens(manuscript, part.chapter);
  const printed: PdfToken[] = [];
  let heading: PdfRange | undefined;
  const end = part.until?.num ?? pdf.numPages;
  for (let n = part.from.num; n <= end; n++) {
    if (n === end && part.until && part.until.ratio < 0.18 && n > part.from.num) break;
    const text = pageTokens(await structuredPage(pdf, n), n, part);
    heading ??= text.heading;
    for (const token of text.tokens) {
      const previous = printed.at(-1);
      const tail = previous?.more?.at(-1) ?? previous;
      if (token.continued && previous?.value === token.value && tail?.end.num === n - 1) {
        (previous.more ??= []).push(token);
      } else printed.push(token);
    }
    if (text.done) break;
  }
  const pairs = align(source, printed);
  // One library token can occupy several pages. Match it once, then bind
  // every continuation so clicks below the first page still find the token.
  if (!printed.some((t) => t.more)) return { pairs, heading };
  return {
    pairs: pairs.flatMap((pair) =>
      pair.printed.more ? [pair, ...pair.printed.more.map((printed) => ({ source: pair.source, printed }))] : pair,
    ),
    heading,
  };
}

// Bibliographies reorder fields and works. Bind by a unique printed title
// instead of treating a citation number as a BibTeX line number. Read only
// the reference pages and only when one of the two views needs a binding.
async function bindBibliography(pdf: PDFDocumentProxy, bib: string) {
  const normalized = (text: string) => titleKey(text).replace(/[^\p{L}\p{N}]/gu, '');
  const entries = bibEntries(bib)
    .map((entry) => ({ ...entry, title: normalized(entry.workTitle ?? '') }))
    .filter((entry) => entry.title);
  const result: { entry: (typeof entries)[number]; printed: PdfRange }[] = [];
  if (!entries.length) return result;
  const outline = (await pdf.getOutline()) ?? [];
  const index = outline.findIndex((item) => ['参考文献', 'references'].includes(titleKey(item.title)));
  if (index < 0) return result;
  const first = await destination(pdf, outline[index]);
  if (!first) return result;
  const next = outline[index + 1] && (await destination(pdf, outline[index + 1]));
  for (let n = first.num; n <= (next?.num ?? pdf.numPages); n++) {
    const { groups } = await structuredPage(pdf, n);
    for (const group of new Set(groups.values())) {
      if (group.kind !== 'entry' || !group.runs.length) continue;
      const text = normalized(group.runs.map((run) => run.str).join(''));
      const matches = entries.filter((entry) => text.includes(entry.title));
      if (matches.length !== 1) continue;
      // PDF.js represents a line break by a run without a text node.
      const start = group.runs.find((r) => r.str.trim());
      const last = group.runs.findLast((r) => r.str.trim());
      if (!start || !last) continue;
      result.push({
        entry: matches[0],
        printed: {
          start: point(n, start, 0),
          end: point(n, last, last.str.length),
          ratio: start.ratio,
        },
      });
    }
  }
  return result;
}

export class SelectionMap {
  private chapters?: ReturnType<typeof parts>;
  private references?: ReturnType<typeof bindBibliography>;
  private bound = new Map<string, ReturnType<typeof bind>>();

  constructor(
    private pdf: PDFDocumentProxy,
    private source: Manuscript,
  ) {}

  private index() {
    return (this.chapters ??= parts(this.pdf, this.source.paper));
  }

  private bibliography() {
    return (this.references ??= bindBibliography(this.pdf, this.source.paper.bib));
  }

  private bindings(part: Part) {
    let task = this.bound.get(part.chapter.id);
    if (!task) {
      task = bind(this.pdf, this.source, part);
      this.bound.set(part.chapter.id, task);
    }
    return task;
  }

  async toPdf(range: SourceRange): Promise<PdfRange[]> {
    if (range.start === range.end) return [];
    if (range.id === bibFile) {
      return (await this.bibliography())
        .filter(({ entry }) => entry.start < range.end && entry.end > range.start)
        .map(({ printed }) => printed);
    }
    const part = (await this.index()).find((item) => item.chapter.id === range.id);
    if (!part) return [];
    const { pairs } = await this.bindings(part);
    const selected: PdfRange[] = [];
    for (const { source, printed } of pairs) {
      if (source.start >= range.end) break;
      if (source.end <= range.start) continue;
      const last = selected.at(-1);
      if (
        last &&
        !last.figure &&
        printed.value !== ':figure' &&
        last.end.num === printed.start.num &&
        printed.start.run - last.end.run <= 3 &&
        printed.start.run >= last.end.run &&
        Math.abs(printed.ratio - last.ratio) < 0.016
      ) {
        last.end = printed.end;
      } else
        selected.push({
          start: printed.start,
          end: printed.end,
          ratio: printed.ratio,
          figure: printed.value === ':figure',
        });
    }
    return selected;
  }

  private toc(line: string): SourceRange | undefined {
    const link = titleKey(line.split(/\.{3,}|…+/)[0]);
    if (!link) return;
    if (link === '参考文献') return { id: bibFile, start: 0, end: 0 };
    for (const chapter of this.source.paper.chapters) {
      if (chapter.detached) continue;
      for (const section of sections(this.source.paper, chapter)) {
        if (titleKey(section.label) !== link) continue;
        const offset = lineStart(editorText(chapter, this.source.names), section.line);
        return { id: chapter.id, start: offset, end: offset };
      }
    }
  }

  async toSource(start: PdfPoint, end?: PdfPoint): Promise<SourceRange | { field: string } | undefined> {
    const { runs, groups } = await structuredPage(this.pdf, start.num);
    const run = runs[start.run];
    if (!run) return;
    const list = await this.index();
    const group = run.id && groups.get(run.id);
    const front = list.find((p) => p.chapter.kind === 'body')?.from.num;
    if (front && start.num < front && (run.artifact || (group && group.kind === 'reference'))) {
      const link = this.toc(lineText(runs, run));
      if (link) return link;
    }
    if (run.artifact) return;
    if (group && group.kind === 'entry') {
      const match = (await this.bibliography()).find(
        ({ printed }) => compare(start, printed.start) >= 0 && compare(start, printed.end) <= 0,
      );
      if (!match) return;
      const { keyAt, key } = match.entry;
      return { id: bibFile, start: keyAt, end: end ? keyAt + key.length : keyAt };
    }
    const part = list.find(
      ({ from, until }) =>
        (from.num < start.num || (from.num === start.num && run.ratio >= from.ratio - 0.006)) &&
        (!until || start.num < until.num || (start.num === until.num && run.ratio < until.ratio - 0.006)),
    );
    if (!part || part.chapter.kind.startsWith('abstract-')) {
      const field = propertyField(runs, run, this.source.paper, start.num, list[0]?.from.num);
      if (field) return { field };
    }
    if (!part) return;
    const { pairs, heading } = await this.bindings(part);
    const id = part.chapter.id;
    if (heading && !end && compare(start, heading.start) >= 0 && compare(start, heading.end) <= 0)
      return { id, start: 0, end: 0 };
    const first = pairs.find(
      ({ printed }) =>
        compare(printed.end, start) > 0 &&
        (end ? compare(printed.start, end) < 0 : compare(printed.start, start) <= 0),
    );
    if (!end) {
      if (first) return { id, start: first.source.start, end: first.source.start };
      const preceding = pairs.findLast(
        ({ printed }) =>
          printed.end.num === start.num && printed.end.run === start.run && printed.end.offset <= start.offset,
      );
      if (preceding) return { id, start: preceding.source.end, end: preceding.source.end };
      // Typst adds heading numbers, bullet glyphs and inter-word gaps that
      // have no source character. Stay on the same physical line.
      const next = pairs.find(
        ({ printed }) =>
          printed.start.num === start.num &&
          printed.start.run >= start.run &&
          Math.abs(printed.ratio - run.ratio) < 0.006,
      );
      if (next) return { id, start: next.source.start, end: next.source.start };
      if (part.chapter.kind.startsWith('abstract-') && /^(摘要|Abstract)[:：]/i.test(lineText(runs, run)))
        return { id, start: 0, end: 0 };
      return;
    }
    if (!first) return;
    const last = pairs.findLast(({ printed }) => compare(printed.start, end) < 0);
    if (last) return { id, start: first.source.start, end: last.source.end };
  }
}

function lineStart(text: string, line: number) {
  let pos = 0;
  for (let i = 1; i < line; i++) {
    const next = text.indexOf('\n', pos);
    if (next < 0) return pos;
    pos = next + 1;
  }
  return pos;
}

function propertyField(runs: Run[], run: Run, paper: Paper, page: number, first?: number) {
  const line = lineText(runs, run);
  if (/^关键词[:：]/.test(line)) return 'keywords-cn';
  if (/^keywords[:：]/i.test(line)) return 'keywords-en';
  if (page > (first ?? 1)) return;
  if (page === 1 && /年\d+月/.test(line)) return paper.info['date-cn'] ? 'date-cn' : 'date';
  for (const [label, field] of [
    ['姓名', 'author'],
    ['学号', 'student-id'],
    ['所在学院', 'department'],
    ['专业', 'major'],
    ['班级', 'class'],
    ['指导教师', 'supervisor'],
    ['题目', 'title'],
  ])
    if (page === 1 && line.includes(label)) return field;
  for (const key of [
    'title',
    'title-en',
    'subtitle',
    'subtitle-en',
    'author',
    'supervisor',
    'department',
    'major',
    'student-id',
    'class',
  ]) {
    const value = String(paper.info[key] ?? '').replace(/\s/g, '');
    if (value && (value === line || (key.startsWith('subtitle') && line.endsWith(value)))) return key;
  }
}
