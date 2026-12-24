import { labeled } from './code-blocks';
import type { Chapter, Paper, Target } from './protocol';

export interface Heading {
  line: number;
  depth: number;
  title: string;
}

/** The source buffer omits its chapter heading. Keep physical line numbers for
 * editor jumps and skip heading-like text in fenced code and display math. */
export function headingList(text: string): Heading[] {
  const result: Heading[] = [];
  let fence = '';
  for (const [index, line] of text.split('\n').entries()) {
    if (fence) {
      if (fence === '$$' ? line.includes(fence) : line.trimStart().startsWith(fence)) fence = '';
      continue;
    }
    const opening = /^\s*(`{3,}|~{3,}|\$\$)/.exec(line)?.[1];
    if (opening) {
      if (opening !== '$$' || !line.trimStart().slice(2).includes('$$')) fence = opening;
      continue;
    }
    const match = /^ {0,3}(#{2,})[ \t]+(.+)/.exec(line);
    if (!match) continue;
    const title = match[2].replace(labeled, '').trim();
    if (title) result.push({ line: index + 1, depth: match[1].length, title });
  }
  return result;
}

// Numbering is a presentation detail. Never store it in a title or use it to
// identify a chapter: inserting, moving and detaching chapters all change it.
export function chapterNumber(paper: Paper, chapter: Chapter) {
  if (chapter.detached || (chapter.kind !== 'body' && chapter.kind !== 'appendix')) return '';
  let position = 0;
  for (const item of paper.chapters) {
    if (item.detached || item.kind !== chapter.kind) continue;
    position++;
    if (item.id === chapter.id)
      return item.kind === 'appendix' ? String.fromCharCode(64 + position) : String(position);
  }
  return '';
}

export function chapterName(chapter: Chapter) {
  if (chapter.kind === 'abstract-cn') return '摘要';
  if (chapter.kind === 'abstract-en') return 'Abstract';
  return chapter.title || '未命名章节';
}

function withNumber(number: string, name: string) {
  return number ? number + ' ' + name : name;
}

export function chapterLabel(paper: Paper, chapter: Chapter) {
  const number = chapterNumber(paper, chapter);
  return (chapter.kind === 'appendix' && number ? '附录 ' : '') + withNumber(number, chapterName(chapter));
}

export function numberedHeadings(chapter: Chapter, chapterNo: string) {
  // The template numbers only the first three levels. Special parts restart
  // subsection numbering without the leading chapter number.
  const numbered = !!chapterNo || chapter.kind === 'conclusion' || chapter.kind === 'acknowledgements';
  const counters = [0, 0];
  return headingList(chapter.text).map((heading) => {
    let number = '';
    if (numbered && heading.depth <= 3) {
      if (heading.depth === 2) counters[1] = 0;
      counters[heading.depth - 2]++;
      number = [chapterNo, ...counters.slice(0, heading.depth - 1)].filter((n) => n !== '').join('.');
    }
    return { ...heading, number };
  });
}

export function sections(paper: Paper, chapter: Chapter) {
  return [
    { line: 1, depth: 1, title: chapterName(chapter), label: chapterLabel(paper, chapter) },
    ...numberedHeadings(chapter, chapterNumber(paper, chapter)).map((h) => ({
      ...h,
      label: withNumber(h.number, h.title),
    })),
  ];
}

export function sectionPath(paper: Paper, chapter: Chapter, line: number) {
  const trail: ReturnType<typeof sections> = [];
  for (const heading of sections(paper, chapter)) {
    if (heading.depth > 1 && heading.line > line) break;
    while (trail.length && trail.at(-1)!.depth >= heading.depth) trail.pop();
    trail.push(heading);
  }
  return trail;
}

export function referenceLabels(paper: Paper, targets: Target[]): Target[] {
  const byId = new Map(paper.chapters.map((c) => [c.id, sections(paper, c)]));
  return targets.map((target) => {
    const headings = target.chapterId && byId.get(target.chapterId);
    if (!headings) return target;
    // Headings are ordered by source line. A resource belongs to the
    // last heading at or before its line, including a subsection on line 1.
    const line = target.line ?? 1;
    let left = 0,
      right = headings.length;
    while (left + 1 < right) {
      const mid = Math.floor((left + right) / 2);
      if (headings[mid].line <= line) left = mid;
      else right = mid;
    }
    const chapter = headings[0],
      section = headings[left];
    if (target.kind !== 'section') return { ...target, chapterLabel: section.label, sectionLabel: section.label };
    const heading = line === 1 && chapter.title === target.title ? chapter : section;
    const title = heading.line === target.line && heading.title === target.title ? heading.label : target.title;
    return { ...target, chapterLabel: chapter.label, title };
  });
}
