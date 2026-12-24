import type { Chapter } from './protocol';

// Match the whitespace run once, even if pasted text contains thousands of spaces.
export const labeled = /(?<!\s)\s*\{#([\p{L}\p{N}_.:-]+)\}\s*$/u;

export interface CodeBlock {
  line: number;
  endLine: number;
  language: string;
  text: string;
  title?: string;
  key?: string;
}

export function captionAt(lines: string[], start: number) {
  const index = lines[start]?.trim() === '' ? start + 1 : start;
  const match = /^:\s+(.+)$/.exec(lines[index] ?? '');
  if (!match) return;
  return { title: match[1].replace(labeled, '').trim(), key: labeled.exec(match[1])?.[1], index };
}

export function fenceAt(lines: string[], start: number) {
  const open = /^(`{3,})\s*(.*)$/.exec(lines[start]);
  if (!open) return;
  const language = open[2].trim();
  let end = start + 1;
  while (end < lines.length && lines[end].trimEnd() !== open[1]) end++;
  const native = language === '{=typst}';
  const caption = native ? undefined : captionAt(lines, end + 1);
  return {
    fence: open[1],
    language,
    native,
    line: start + 1,
    endLine: (caption?.index ?? end) + 1,
    text: lines.slice(start + 1, end).join('\n'),
    title: caption?.title,
    key: caption?.key,
  };
}

export function codeBlocks(chapter: Chapter): CodeBlock[] {
  const lines = chapter.text.replace(/\r\n/g, '\n').split('\n');
  const blocks: CodeBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    const found = fenceAt(lines, i);
    if (!found) continue;
    if (!found.native && found.endLine <= lines.length) {
      const { line, endLine, language, text, title, key } = found;
      blocks.push({ line, endLine, language, text, title, key });
    }
    i = found.endLine - 1;
  }
  return blocks;
}
