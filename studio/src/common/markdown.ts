import { tex2typst } from 'tex2typst';
import type { Chapter, Issue, Target } from './protocol';

export type ObjectKind = Exclude<Target['kind'], 'bib'>;
const prefixes = { figure: 'fig', table: 'tbl', equation: 'eq', section: 'sec' } as const;

export function newKey(kind: ObjectKind): string {
  return prefixes[kind] + '-' + crypto.randomUUID().slice(0, 12);
}

// Native projects may have several files with Chinese names of the same length.
export function chapterSlug(path: string): string {
  return encodeURIComponent(path.slice('article/'.length, -4))
    .replaceAll('%', '_')
    .replace(/[^\w.-]/g, '-');
}

export function escapeText(text: string): string {
  return text.replace(/[\\#$@<>[\]*_`~]|\/(?=[/*])|^[ \t]*[=+\-/](?=\s|$)/gm, (token) =>
    token.replace(/\S$/, '\\$&'),
  );
}

export function literal(value: string | number | boolean | string[]): string {
  if (Array.isArray(value)) return '(' + value.map(literal).join(', ') + (value.length === 1 ? ',' : '') + ')';
  return JSON.stringify(value).replace(/\\(\\|b|f|u([a-f\d]{4}))/gi, (s, tag, code) =>
    tag === '\\' ? s : '\\u{' + (code || (tag === 'b' ? '8' : 'c')) + '}',
  );
}

export interface OriginalBlock {
  markdown: string;
  native: string;
  locked?: { kind: ObjectKind; key: string; title: string }[];
}
export interface Reference {
  key: string;
  chapterId: string;
  line: number;
}
const labeled = /\s*\{#([\p{L}\p{N}_.:-]+)\}\s*$/u;
const tokens = new RegExp(
  [
    /\\(?<escaped>[\\`*_[\]#$@~|!])/,
    /(?<code>`[^`\n]+`)/,
    /\$(?<tex>(?:\\.|[^$\\\n])+)\$/,
    /\*\*(?<strong>.+?)\*\*/,
    /\*(?<emph>[^*]+)\*/,
    /_(?<italic>[^_]+)_/,
    /~~(?<strike>.+?)~~/,
    /\^\[(?<note>[^\]]+)\]/,
    /\[(?<label>[^\]]+)\]\((?<url>https?:\/\/[^)\s]+)\)/,
    /(?<![a-zA-Z\d.%+_])@(?<ref>[\p{L}\p{N}_:-]+(?:\.[\p{L}\p{N}_:-]+)*)/u,
  ]
    .map((part) => part.source)
    .join('|'),
  'gu',
);

export function explicitKeys(markdown: string): string[] {
  return Array.from(markdown.matchAll(/\{#([\p{L}\p{N}_.:-]+)\}/gu), (m) => m[1]);
}

function splitCells(row: string): string[] {
  return row
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim());
}

// A provisional label must not silently point to a different block when another
// is inserted above it before the first save. On disk the label is explicit.
function provisionalLabel(path: string, kind: ObjectKind, identity: string, used: Set<string>): string {
  let fingerprint = 2166136261;
  for (const char of path + '\n' + identity) {
    fingerprint = Math.imul(fingerprint ^ char.codePointAt(0)!, 16777619);
  }
  const stem = prefixes[kind] + '-' + (fingerprint >>> 0).toString(36);
  let key = stem;
  for (let n = 2; used.has(key); n++) key = stem + '-' + n;
  used.add(key);
  return key;
}

/** Convert only edited blocks. The original bytes include e.g. formatting of equations and table arguments. */
export function fromMarkdown(chapter: Chapter, originals: OriginalBlock[] = [], unicodeKeys: string[] = []) {
  const issues: Issue[] = [];
  const targets: Target[] = [];
  const references: Reference[] = [];
  const { id: chapterId, path, text } = chapter;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: string[] = [];
  const editorLines: number[] = [];
  const unused = new Map<string, string[]>();
  const protectedBlocks = new Map<string, OriginalBlock>();
  const reserved = new Set(explicitKeys(text));
  const pendingLabels: { index: number; key: string }[] = [];
  for (const block of originals) {
    if (block.locked) {
      protectedBlocks.set(block.markdown, block);
      for (const { key } of block.locked) reserved.add(key);
      continue;
    }
    if (!unused.has(block.markdown)) unused.set(block.markdown, []);
    unused.get(block.markdown)!.push(block.native);
  }
  let hasTable = false;
  let line = 1;
  let implicitKey: string | undefined;
  const issue = (message: string) => issues.push({ message, severity: 'error', chapterId, line, path });
  function target(kind: ObjectKind, title: string, key?: string, identity = title): string {
    if (!key) {
      key = provisionalLabel(path, kind, identity, reserved);
      implicitKey = key;
    }
    targets.push({ kind, title, key, chapterId, line });
    return ' <' + key + '>';
  }
  function math(tex: string, display = false): string {
    try {
      if (!tex.trim()) throw new Error();
      const output = tex2typst(tex.trim(), { nonStrict: false });
      if (!output.trim() || /(?<!\\)[#$]/.test(output)) throw new Error();
      return display ? '$ ' + output + ' $' : '$' + output + '$';
    } catch {
      issue('公式暂时无法转换，请检查 LaTeX 命令、上下标和括号。');
      return '';
    }
  }
  function inline(input: string, depth = 0): string {
    if (depth > 10) return escapeText(input);
    let result = '',
      position = 0;
    function plain(value: string) {
      if (value.includes('$')) issue('行内公式需要一对 $，书写美元符号请使用 \\$。');
      return escapeText(value);
    }
    const nested = (s: string) => inline(s, depth + 1);
    for (const m of input.matchAll(tokens)) {
      result += plain(input.slice(position, m.index));
      position = m.index + m[0].length;
      const token = m.groups!;
      if (token.escaped) result += escapeText(token.escaped);
      else if (token.code) result += token.code;
      else if (token.tex) result += math(token.tex);
      else if (token.strong) result += '*' + nested(token.strong) + '*';
      else if (token.emph || token.italic) result += '_' + nested(token.emph || token.italic) + '_';
      else if (token.strike) result += '#strike[' + nested(token.strike) + ']';
      else if (token.note) result += '#footnote[' + nested(token.note) + ']';
      else if (token.label) result += '#link(' + literal(token.url) + ')[' + nested(token.label) + ']';
      else if (token.ref) {
        const key =
          unicodeKeys.find((name) => token.ref.startsWith(name)) ??
          token.ref.match(/^[\w:-]+(?:\.[\w:-]+)*/)?.[0] ??
          token.ref;
        const tail = token.ref.slice(key.length);
        references.push({ key, chapterId, line });
        // Typst includes adjacent Chinese characters in a bare reference key.
        result +=
          tail || /[.:]/.test(input[position] ?? '') ? '#ref(<' + key + '>)' + escapeText(tail) : '@' + key;
      }
    }
    return result + plain(input.slice(position));
  }

  for (let i = 0; i < lines.length; i++) {
    line = i + 1;
    implicitKey = undefined;
    const row = lines[i];
    const key = labeled.exec(row)?.[1];
    const body = row.replace(labeled, '');
    const heading = /^ {0,3}(#+)[ \t]+(.*)/.exec(body);
    const image = /^!\[(.*)\]\((assets\/[^\n]+)\)$/.exec(body.trim());
    const list = /^(\s*)([-*+]|\d+\.)\s+(.+)/.exec(row);
    let rendered = '';
    const preserved = protectedBlocks.get(row);
    if (preserved) {
      blocks.push(preserved.native);
      for (const _ of preserved.native.split('\n')) editorLines.push(line);
      protectedBlocks.delete(row);
      for (const t of preserved.locked!) targets.push({ ...t, chapterId, line });
      continue;
    }
    if (row.includes('【只读原文 ')) {
      issue('请保留只读原文标记，并让它单独占一行。按撤销可恢复。');
    } else if (/^```/.test(row)) {
      while (++i < lines.length && !/^```\s*$/.test(lines[i])) {
        /* literal code */
      }
      if (i === lines.length) issue('代码块缺少结尾的三个反引号。');
      rendered = lines.slice(line - 1, i + 1).join('\n');
    } else if (heading) {
      if (heading[1].length === 1) issue('一级标题由章节管理器设置。正文中的小节请以 ## 开头。');
      else if (heading[1].length > 6) issue('小节标题最多可用六个 #。');
      const title = heading[2].trim();
      if (!title) issue('请填写小节标题。');
      rendered = '='.repeat(heading[1].length) + ' ' + inline(title) + target('section', title, key);
    } else if (row.trimStart().startsWith('$$')) {
      let formula = row.trimStart().slice(2);
      while (!formula.includes('$$') && i + 1 < lines.length) formula += '\n' + lines[++i];
      const match = /^([\s\S]*?)\$\$\s*(?:\{#([\p{L}\p{N}_.:-]+)\})?\s*$/u.exec(formula);
      if (!match) issue('独立公式需要以 $$ 结束，且独占一个段落。');
      else rendered = math(match[1], true) + target('equation', match[1].trim(), match[2]);
    } else if (image) {
      const [, title, file] = image;
      if (file.split('/').some((part) => !part || part === '.' || part === '..') || /[\\\x00-\x1f]/.test(file)) {
        issue('图片必须来自本论文的图库。');
      }
      const relative = '../'.repeat(path.split('/').length - 1) + file;
      rendered =
        '#figure(image(' +
        literal(relative) +
        '), caption: [' +
        inline(title) +
        '])' +
        target('figure', title, key, file);
    } else if (row.includes('|') && /^\s*\|?\s*:?-+:?\s*\|/.test(lines[i + 1] ?? '')) {
      hasTable = true;
      const rows = [splitCells(row)];
      const rules = splitCells(lines[++i]);
      while (lines[i + 1]?.includes('|') && !/^:\s/.test(lines[i + 1])) rows.push(splitCells(lines[++i]));
      const caption = /^:\s*(.*)$/.exec(lines[i + 1] ?? '')?.[1];
      if (caption !== undefined) i++;
      const title = caption?.replace(labeled, '').trim() ?? '';
      if (rows.some((cells) => cells.length !== rules.length) || rules.some((rule) => !/^:?-+:?$/.test(rule))) {
        issue('表格的每一行应有相同的列数，第二行请使用 | --- | 分隔。');
      }
      const alignments = rules.map((rule) =>
        rule.endsWith(':') ? (rule.startsWith(':') ? 'center' : 'right') : 'left',
      );
      const align = alignments.every((v) => v === 'left') ? '' : ', align: (' + alignments.join(', ') + ',)';
      rendered =
        '#figure(\n  thesis-table(columns: ' +
        rules.length +
        align +
        ',\n' +
        rows.map((cells) => '    ' + cells.map((cell) => '[' + inline(cell) + ']').join(', ') + ',').join('\n') +
        '\n  ),\n  caption: [' +
        inline(title) +
        '],\n)' +
        target('table', title, caption?.match(labeled)?.[1], title || JSON.stringify(rows));
    } else if (list) {
      rendered = list[1] + (list[2].endsWith('.') ? list[2] : '-') + ' ' + inline(list[3]);
    } else if (/^>\s/.test(row)) {
      rendered = '#quote(block: true)[' + inline(row.slice(2)) + ']';
    } else {
      if (/!\[.*?\]\(/.test(row) && !row.startsWith('`')) issue('图片请单独放在一行，路径以 assets/ 开头。');
      rendered = inline(row);
    }
    const original = unused.get(lines.slice(line - 1, i + 1).join('\n'))?.shift();
    if (original && implicitKey) pendingLabels.push({ index: blocks.length, key: implicitKey });
    const native = original ?? rendered;
    blocks.push(native);
    const table = rendered.startsWith('#figure(\n  thesis-table(');
    const formula = row.trim() === '$$';
    for (const [offset] of native.split('\n').entries()) {
      const delta = table ? (offset < 3 ? 0 : offset - 1) : formula ? 1 : offset;
      editorLines.push(Math.min(i + 1, line + delta));
    }
  }
  for (const marker of protectedBlocks.keys()) {
    line = Math.max(1, originals.findIndex((item) => item.markdown === marker) + 1);
    issue('无法修改或删除' + marker + '。请按撤销，或单独恢复这一行。');
  }
  // Existing native headings without labels stay byte-identical until cited.
  function serialize(used: Set<string>) {
    let addedLabel = false;
    for (const { index, key } of pendingLabels) {
      if (!used.has(key)) continue;
      blocks[index] += ' <' + key + '>';
      addedLabel = true;
    }
    return { native: blocks.join('\n'), addedLabel };
  }
  return { serialize, targets, references, issues, hasTable, editorLines };
}
