import { layoutFigure } from './typst-table';
import { mathError, nativeMath, unfinishedMath } from './equations';
import { captionAt, fenceAt, labeled } from './code-blocks';
import { nativeReferences, parse, part } from './typst';
import { imageAt, proseLines, sizedImage } from './images';
import { markdownTable, typstAlignment } from './tables';
import type { Chapter, Issue, Target } from './protocol';

export type ObjectKind = Exclude<Target['kind'], 'bib'>;
const prefixes = {
  figure: 'fig',
  table: 'tbl',
  equation: 'eq',
  section: 'sec',
  code: 'lst',
  algorithm: 'alg',
} as const;

export function newKey(kind: ObjectKind): string {
  const token = crypto.randomUUID().slice(0, 12);
  return prefixes[kind] + '-' + (kind === 'equation' || kind === 'table' ? kind[0] : '') + token;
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
  notes?: [string, string][];
}
export interface Reference {
  key: string;
  chapterId: string;
  line: number;
}
const tokens = new RegExp(
  [
    /\\(?<escaped>[\\`*_[\]#$@~|!^])/,
    /(?<code>`[^`\n]+`)/,
    /(?<email>(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,})/,
    /(?<address>https?:\/\/[^\s，。；！\]）]+)/,
    /(?<badDisplay>\${2,})/,
    /\$(?<tex>(?:\\.|[^$\\\n])+)\$/,
    /\*\*(?<strong>.+?)\*\*/,
    /\*(?<emph>[^*]+)\*/,
    /_(?<italic>[^_]+)_/,
    /~~(?<strike>.+?)~~/,
    /\[(?<citations>@[\p{L}\p{N}_.:-]+(?:\s*;\s*@[\p{L}\p{N}_.:-]+)*)\]/u,
    /\[\^(?<namedNote>[\p{L}\p{N}_.:-]+)\]/u,
    /\^\[(?<note>[^[\]]+)\]/,
    /\^(?<sup>(?:\\ |[^\s^])+?)\^/,
    /(?<!~)~(?<sub>(?:\\ |[^\s~])+?)~(?!~)/,
    /\[(?<styled>[^[\]\n]+)\]\{\.(?<style>songti|kaishu|fangsong|heiti|lishu|noindent)\}/,
    /\[(?<label>[^[\]]+)\]\((?<url>https?:\/\/[^)\s]+)\)/,
    /@(?<ref>[\p{L}\p{N}_:-]+(?:\.[\p{L}\p{N}_:-]+)*)/u,
  ]
    .map((part) => part.source)
    .join('|'),
  'gu',
);

// Let the tutorial distinguish real emphasis, formulas and citations from
// lookalikes inside literal code, escaped characters and URLs.
export const inlineTokens = (input: string) => input.matchAll(tokens);

export function inlineEquations(chapter: Chapter): { line: number; column: number; tex: string }[] {
  const result: { line: number; column: number; tex: string }[] = [];
  proseLines(chapter.text.split(/\r?\n/), (row, index) => {
    for (const match of row.matchAll(/\\.|(`+).*?\1|\$((?:\\.|[^$\\\n])+)\$/g)) {
      if (match[2]) result.push({ line: index + 1, column: match.index + 1, tex: match[2] });
    }
  });
  return result;
}

export function explicitKeys(markdown: string): string[] {
  return Array.from(markdown.matchAll(/\{#([\p{L}\p{N}_.:-]+)\}/gu), (m) => m[1]);
}

export function notePrefix(id: string) {
  return 'fn-' + chapterSlug(id.replace(/\.typ#(abstract-\w+)$/, '-$1.typ')) + '-';
}

// A provisional label must not silently point to a different block when another
// is inserted above it before the first save. On disk the label is explicit.
export function provisionalLabel(
  path: string,
  kind: ObjectKind,
  identity: string,
  used: Set<string>,
  nextSuffix?: Map<string, number>,
): string {
  let fingerprint = 2166136261;
  for (const char of path + '\n' + identity) {
    fingerprint = Math.imul(fingerprint ^ char.codePointAt(0)!, 16777619);
  }
  const hash = (fingerprint >>> 0).toString(36);
  const stem =
    prefixes[kind] + '-' + (/^\d/.test(hash) && (kind === 'equation' || kind === 'table') ? kind[0] : '') + hash;
  let key = stem;
  // Within a parse, labels are only added. A repeated heading can start
  // after the last collision, still respecting all explicit labels.
  for (let n = nextSuffix?.get(stem) ?? 2; used.has(key); n++) {
    key = stem + '-' + n;
    nextSuffix?.set(stem, n + 1);
  }
  used.add(key);
  return key;
}

/** Convert only edited blocks. The original bytes include e.g. formatting of equations and table arguments. */
export function fromMarkdown(
  chapter: Chapter,
  originals: OriginalBlock[] = [],
  unicodeKeys: string[] = [],
  claimFigure?: (path: string) => string | undefined,
  implicitBlocks?: Map<number, string>,
) {
  const issues: Issue[] = [];
  const targets: Target[] = [];
  const references: Reference[] = [];
  const customReferences: string[] = [];
  const { id: chapterId, path, text } = chapter;
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: string[] = [];
  const editorLines: number[] = [];
  const unused = new Map<string, string[]>();
  const imports = new Set<string>();
  const notes = new Map<string, { text: string; line: number; used: boolean }>();
  const definitions = new Set<number>();
  for (let i = 0; i < lines.length; i++) {
    const code = fenceAt(lines, i);
    if (code) {
      i = code.endLine - 1;
      continue;
    }
    const match = /^\[\^([\p{L}\p{N}_.:-]+)\]:\s+(.+)$/u.exec(lines[i]);
    if (!match) continue;
    const [, key, text] = match;
    if (notes.has(key))
      issues.push({ message: '脚注 ' + key + ' 已有定义。', severity: 'error', chapterId, line: i + 1, path });
    notes.set(key, { text, line: i + 1, used: false });
    definitions.add(i);
    if (i > 0 && !lines[i - 1].trim()) definitions.add(i - 1);
  }
  const reserved = new Set(explicitKeys(text));
  const nextSuffix = new Map<string, number>();
  const pendingLabels: { index: number; key: string }[] = [];
  for (const block of originals) {
    // A second use needs a real Typst label, even when the first use came
    // from an older unlabeled #footnote whose paragraph has not changed.
    if (
      block.notes?.some(
        ([key, original]) => notes.get(key)?.text !== original || text.split('[^' + key + ']', 4).length === 4,
      )
    )
      continue;
    if (block.markdown.includes('[^') && !block.notes) continue;
    if (!unused.has(block.markdown)) unused.set(block.markdown, []);
    unused.get(block.markdown)!.push(block.native);
  }
  let line = 1;
  let implicitKey: string | undefined;
  const issue = (message: string) => issues.push({ message, severity: 'error', chapterId, line, path });
  function target(kind: ObjectKind, title: string, key?: string, identity = title): string {
    if (!key) {
      const preferred =
        kind === 'figure'
          ? claimFigure?.(identity)
          : ['equation', 'table', 'code'].includes(kind)
            ? implicitBlocks?.get(line)
            : undefined;
      key = preferred ?? provisionalLabel(path, kind, identity, reserved, nextSuffix);
      if (preferred) reserved.add(preferred);
      implicitKey = key;
    }
    targets.push({ kind, title, key, chapterId, line, ...(kind === 'figure' && { assetPath: identity }) });
    return ' <' + key + '>';
  }
  function math(tex: string, display = false): string {
    try {
      const output = nativeMath(tex);
      const hint = unfinishedMath(tex);
      if (hint) issues.push({ ...hint, chapterId, line, path });
      return display ? '$ ' + output + ' $' : '$' + output + '$';
    } catch (error) {
      issue(mathError(tex, error));
      return '';
    }
  }
  function inline(input: string, depth = 0): string {
    if (depth > 10) return escapeText(input);
    let result = '',
      position = 0,
      referenceEnd = -1;
    let reportedDisplay = false;
    function plain(value: string) {
      if (value.includes('$')) issue('行内公式需要一对 $，书写美元符号请使用 \\$。');
      return escapeText(value);
    }
    const nested = (s: string) => inline(s, depth + 1);
    for (const m of inlineTokens(input)) {
      result += plain(input.slice(position, m.index));
      position = m.index + m[0].length;
      const token = m.groups!;
      if (token.escaped) result += escapeText(token.escaped);
      else if (token.code) result += token.code;
      else if (token.email || token.address) result += escapeText(m[0]);
      else if (token.badDisplay) {
        if (!reportedDisplay) issue('独立公式需要另起一段。行内公式请用一对 $，例如 $x^2$。');
        reportedDisplay = true;
      } else if (token.tex) result += math(token.tex);
      else if (token.strong) result += '*' + nested(token.strong) + '*';
      else if (token.emph || token.italic) result += '_' + nested(token.emph || token.italic) + '_';
      else if (token.strike) result += '#strike[' + nested(token.strike) + ']';
      else if (token.sup || token.sub) {
        const value = (token.sup || token.sub).replace(/\\ /g, ' ');
        result += (token.sup ? '#super[' : '#sub[') + nested(value) + ']';
      } else if (token.styled) {
        const { style, styled } = token;
        if (style !== 'noindent') imports.add(style);
        result +=
          (style === 'noindent' ? '#par(first-line-indent: 0pt)' : '#' + style) + '[' + nested(styled) + ']';
      } else if (token.namedNote) {
        const key = token.namedNote;
        const label = '<' + notePrefix(chapterId) + key + '>';
        const note = notes.get(key);
        if (!note) issue('找不到脚注 [^' + key + ']，请补充脚注内容。');
        else if (note.used) result += '#footnote(' + label + ')';
        else {
          note.used = true;
          result += '#footnote[' + nested(note.text) + ']' + label;
        }
      } else if (token.note) result += '#footnote[' + nested(token.note) + ']';
      else if (token.citations) {
        if (/;@/.test(token.citations)) issue('引用多篇文献时，请在下一个 @ 前加空格。');
        const keys = token.citations.split(/\s*;\s*/);
        for (const item of keys) references.push({ key: item.slice(1), chapterId, line });
        result += '#[' + keys.join(' ') + ']';
      } else if (token.label) result += '#link(' + literal(token.url) + ')[' + nested(token.label) + ']';
      else if (token.ref) {
        const before = input.slice(0, m.index);
        const key =
          unicodeKeys.find((name) => token.ref.startsWith(name)) ??
          (token.ref.match(/^[\w:-]+(?:\.[\w:-]+)*/)?.[0] ?? token.ref).replace(/:+$/, '');
        if (/[\p{L}\p{N}_@]$/u.test(before) || (m.index === referenceEnd + 1 && /[;；,，、]$/.test(before)))
          issue('引用 @' + key + ' 前需要一个空格。');
        referenceEnd = m.index + 1 + key.length;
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
    const image = imageAt(row);
    const tableBlock = markdownTable(lines, i);
    const list = /^(\s*)([-*+]|\d+\.)\s+(.+)/.exec(row);
    let rendered = '';
    if (definitions.has(i)) continue;
    const code = fenceAt(lines, i);
    if (code) {
      i = code.endLine - 1;
      if (i >= lines.length) issue('代码块缺少结尾。请另起一行输入 ' + code.fence + '。');
      if (code.native) {
        rendered = code.text;
        const tree = parse(rendered);
        customReferences.push(...nativeReferences(rendered, tree));
        for (const node of tree.getChildren('Label')) {
          const key = part(rendered, node).slice(1, -1);
          const kind =
            (Object.keys(prefixes) as ObjectKind[]).find((kind) => key.startsWith(prefixes[kind] + '-')) ??
            'section';
          targets.push({ kind, key, title: key, line, chapterId });
        }
      } else if (code.text.includes(code.fence)) {
        issue('代码中包含连续反引号，请加长开头和结尾的代码围栏。');
      } else if (code.title !== undefined || /[+#.]/.test(code.language)) {
        if (!/^[A-Za-z0-9_+#.-]*$/.test(code.language))
          issue('请在代码块开头指定语言，例如 python、java 或 cpp。');
        imports.add('code-listing');
        const lang = code.language || 'text';
        const rawLang = /^[A-Za-z][A-Za-z0-9_-]*$/.test(lang) ? lang : '';
        const source = [code.fence + rawLang, ...code.text.split('\n'), code.fence + '.text,']
          .map((s) => (s ? '  ' + s : ''))
          .join('\n');
        const caption = code.title === undefined ? '' : ', caption: [' + inline(code.title) + ']';
        rendered = '#code-listing(\n' + source + '\n  lang: ' + literal(lang) + caption + ',\n)';
        if (code.title !== undefined) rendered += target('code', code.title, code.key, code.title || code.text);
      } else {
        if (code.language && !/^[A-Za-z0-9_-]+$/.test(code.language))
          issues.push({
            message: '请检查代码块开头的语言名称，例如 python。题注请写在代码块下方。',
            column: row.indexOf(code.language, code.fence.length) + 1,
            endColumn: row.length + 1,
            severity: 'warning',
            chapterId,
            line,
            path,
          });
        rendered = lines.slice(line - 1, i + 1).join('\n');
      }
    } else if (/^:::\s+algorithm\s*$/.test(row)) {
      imports.add('algorithm');
      const steps: string[] = [];
      const args = new Map<string, string>();
      while (++i < lines.length && !/^:::\s*$/.test(lines[i])) {
        const content = lines[i];
        if (!content.trim()) continue;
        const field = /^(输入|输出)[:：]\s*(.*)$/.exec(content);
        const step = /^( *)(?:\d+\.|-)\s+(.+)$/.exec(content);
        if (field) {
          const key = field[1] === '输入' ? 'requirements' : 'ensures';
          if (args.has(key)) issue('算法的输入和输出各写一次。');
          args.set(key, inline(field[2]));
        } else if (step) {
          const indent = step[1].length;
          steps.push('    [' + (indent ? '#h(' + indent * 0.75 + 'em)' : '') + inline(step[2]) + '],');
        } else issue('算法步骤请写成编号列表，例如 1. 计算均值。');
      }
      if (i === lines.length) issue('算法末尾请用 ::: 单独一行结束。');
      const caption = captionAt(lines, i + 1);
      if (!caption) issue('请在算法下方用「: 题注」填写算法名称。');
      const title = caption?.title ?? '';
      if (caption) i = caption.index;
      rendered =
        [
          '#algorithm(',
          '  caption: [' + inline(title) + '],',
          ...[...args].map(([k, v]) => '  ' + k + ': [' + v + '],'),
          '  steps: (',
          ...steps,
          '  ),',
          ')',
        ].join('\n') + target('algorithm', title, caption?.key);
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
      const { title, assetPath: file, width } = image;
      if (file.split('/').some((part) => !part || part === '.' || part === '..') || /[\\\x00-\x1f]/.test(file)) {
        issue('图片必须来自本论文的图库。');
      }
      const relative = '../'.repeat(path.split('/').length - 1) + file;
      const diagram = /\.typ$/i.test(file);
      const element =
        width && width !== 100
          ? sizedImage(literal(relative), width, diagram) + ', kind: image'
          : diagram
            ? 'include ' + literal(relative) + ', kind: image'
            : 'image(' + literal(relative) + ')';
      rendered =
        '#figure(' + element + ', caption: [' + inline(title) + '])' + target('figure', title, image.key, file);
      if (width) targets[targets.length - 1].width = width;
    } else if (tableBlock) {
      imports.add('thesis-table');
      const { rows, rules, caption, end, valid, alignment, cells } = tableBlock;
      i = end;
      const title = caption?.title ?? '';
      if (!valid || rows.length < 2)
        issue('表格需要一行表头和至少一行数据。每行列数应相同，第二行请使用 | --- | 分隔。');
      const data = { rows, ...(alignment && { alignment }), ...(cells && { cells }) };
      const align = typstAlignment(alignment);
      rendered = cells
        ? '#figure' + layoutFigure(data, inline, title)
        : '#figure(\n  thesis-table(columns: ' +
          rules.length +
          align +
          ',\n' +
          rows.map((cells) => '    ' + cells.map((cell) => '[' + inline(cell) + ']').join(', ') + ',').join('\n') +
          '\n  ),\n  caption: [' +
          inline(title) +
          '],\n)';
      rendered += target('table', title, caption?.key, title || JSON.stringify(rows));
      const entry = targets[targets.length - 1];
      entry.table = { key: entry.key, name: title || '表格 ' + line, ...data };
    } else if (list) {
      rendered = list[1] + (list[2].endsWith('.') ? list[2] : '-') + ' ' + inline(list[3]);
    } else if (/^>\s/.test(row)) {
      rendered = '#quote(block: true)[' + inline(row.slice(2)) + ']';
    } else {
      if (/!\[.*?\]\(/.test(row) && !row.startsWith('`'))
        issue(
          row.includes('width=')
            ? '请在图注中将图片宽度设为 1% 到 100%，例如 75%。'
            : '图片请单独放在一行，路径以 assets/ 开头。',
        );
      rendered = inline(row);
    }
    const original = unused.get(lines.slice(line - 1, i + 1).join('\n'))?.shift();
    if (original && implicitKey) pendingLabels.push({ index: blocks.length, key: implicitKey });
    const native = original ?? rendered;
    blocks.push(native);
    const table = !!tableBlock;
    const formula = row.trim() === '$$';
    for (const [offset] of native.split('\n').entries()) {
      const delta = table ? (offset < 3 ? 0 : offset - 1) : formula ? 1 : offset;
      editorLines.push(Math.min(i + 1, line + delta));
    }
  }
  for (const [key, note] of notes) {
    if (!note.used) {
      line = note.line;
      issue('正文没有使用脚注 [^' + key + ']，请补上引用或删除这条脚注。');
    }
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
  return { serialize, targets, references, customReferences, issues, imports, editorLines };
}
