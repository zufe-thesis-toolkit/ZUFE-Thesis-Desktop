import type { SyntaxNode } from '@lezer/common';
import { typstParser } from 'codemirror-lang-typst/lezer';
import { tex2typst, typst2tex } from 'tex2typst';
import type { OriginalBlock } from './markdown';

export type Node = SyntaxNode;
export type Span = { from: number; to: number };
export type Edit = Span & { text: string };
export const parse = (source: string) => typstParser.parse(source).topNode;
export const part = (source: string, span?: Span | null) => (span ? source.slice(span.from, span.to) : '');
export const span = (node: Span) => ({ from: node.from, to: node.to });
export const newline = (source: string) => (source.includes('\r\n') ? '\r\n' : '\n');

export function applyEdits(source: string, edits: Edit[]): string {
  const eol = newline(source);
  for (const { from, to, text } of edits.sort((a, b) => b.from - a.from)) {
    source = source.slice(0, from) + text.replace(/\r?\n/g, eol) + source.slice(to);
  }
  return source;
}

export function children(node: Node | null): Node[] {
  const result: Node[] = [];
  for (let c = node?.firstChild; c; c = c.nextSibling) result.push(c);
  return result;
}

export function named(source: string, node: Node | null, name: string): Node | null {
  return node?.getChildren('Named').find((n) => part(source, n.firstChild) === name)?.lastChild ?? null;
}

export function stringValue(raw: string): string {
  return raw.slice(1, -1).replace(/\\(u\{([0-9a-f]+)\}|.)/gi, (_, code: string, hex?: string) => {
    if (hex) {
      const point = parseInt(hex, 16);
      return point > 0x10ffff ? '\uFFFD' : String.fromCodePoint(point);
    }
    return code === 'n' ? '\n' : code === 'r' ? '\r' : code === 't' ? '\t' : code;
  });
}

function unsupported(): never {
  throw new Error('该章节含有自定义 Typst 语法，已保留原文。');
}

/** Preserve unrecognized native blocks in place, independent of edits in the surrounding text. */
export function toMarkdown(source: string): { text: string; blocks: OriginalBlock[]; readonly?: boolean } {
  const raw = (node?: Node | null) => part(source, node);

  function markup(node?: Node | null): string {
    if (!node) return unsupported();
    if (node.name === 'ContentBlock') return markup(node.getChild('Markup'));
    return children(node).map(convert).join('');
  }

  function figure(args: Node): string {
    const caption = markup(named(source, args, 'caption'));
    const object = args.getChild('FuncCall');
    const options = object?.getChild('Args');
    if (!object || !options || args.getChildren('Named').length !== 1) return unsupported();
    if (raw(object.firstChild) === 'image' && !options.getChild('Named')) {
      const path = stringValue(raw(options.getChild('Str'))).replace(/^(?:\.\.\/)+/, '');
      return path.startsWith('assets/') ? '![' + caption + '](' + path + ')' : unsupported();
    }
    if (raw(object.firstChild) !== 'thesis-table') return unsupported();
    const width = Number(raw(named(source, options, 'columns')));
    const align = raw(named(source, options, 'align'))
      .replace(/[()\s]/g, '')
      .split(',')
      .filter(Boolean);
    const values = options.getChildren('ContentBlock').map((cell) => markup(cell).replace(/\|/g, '\\|'));
    if (
      !Number.isInteger(width) ||
      width < 1 ||
      !values.length ||
      values.length % width ||
      options.getChild('Spread') ||
      options.getChildren('Named').some((n) => !['columns', 'align'].includes(raw(n.firstChild))) ||
      align.some((a) => !['left', 'center', 'right'].includes(a))
    )
      return unsupported();
    const rows: string[] = [];
    for (let i = 0; i < values.length; i += width) {
      rows.push('| ' + values.slice(i, i + width).join(' | ') + ' |');
      if (!i) {
        const rules = Array.from({ length: width }, (_, j) => {
          const a = align[j % align.length];
          return a === 'right' ? '---:' : a === 'center' ? ':---:' : '---';
        });
        rows.push('| ' + rules.join(' | ') + ' |');
      }
    }
    return rows.join('\n') + '\n: ' + caption;
  }

  function call(node: Node): string {
    const args = node.getChild('Args');
    if (!args) return unsupported();
    const name = raw(node.firstChild);
    const body = args.getChild('ContentBlock');
    if (name === 'figure') return figure(args);
    if (name === 'ref' && /^\(<[\p{L}\p{N}_.:-]+>\)$/u.test(raw(args))) return '@' + raw(args).slice(2, -2);
    if (name === 'link' && body && args.getChild('Str')) {
      const url = stringValue(raw(args.getChild('Str')));
      if (!/^https?:\/\/[^)\s]+$/.test(url)) return unsupported();
      return '[' + markup(body) + '](' + url + ')';
    }
    if (body && name === 'quote' && /^\(block:\s*true\)\[/.test(raw(args))) return '> ' + markup(body);
    if (body && raw(args) === raw(body)) {
      switch (name) {
        case 'strike':
          return '~~' + markup(body) + '~~';
        case 'footnote':
          return '^[' + markup(body) + ']';
        case 'strong':
          return '**' + markup(body) + '**';
        case 'emph':
          return '*' + markup(body) + '*';
      }
    }
    return unsupported();
  }

  function convert(node: Node): string {
    const value = raw(node);
    switch (node.name) {
      case 'Hash':
        return node.nextSibling?.name === 'FuncCall' ? '' : unsupported();
      case 'FuncCall':
        return call(node);
      case 'Text':
      case 'Space':
      case 'Parbreak':
      case 'Raw':
      case 'Link':
      case 'Shorthand':
      case 'SmartQuote':
        return value;
      case 'Ref':
        return node.getChild('ContentBlock') ? unsupported() : value;
      case 'Escape':
        if (value === '\\@' && /[\w.%+]/.test(source[node.from - 1] ?? '')) return '@';
        return /^\\[\\$@*_~`#]/.test(value) ? value : value.slice(1);
      case 'Strong':
        return '**' + markup(node.getChild('Markup')) + '**';
      case 'Emph':
        return '*' + markup(node.getChild('Markup')) + '*';
      case 'Label':
        return '{#' + value.slice(1, -1) + '}';
      case 'Heading': {
        const depth = raw(node.firstChild).length;
        if (depth < 2 || depth > 6) return unsupported();
        return '#'.repeat(depth) + ' ' + markup(node.getChild('Markup'));
      }
      case 'EnumItem':
      case 'ListItem': {
        const marker = raw(node.firstChild);
        return (marker === '+' ? '1.' : marker) + ' ' + markup(node.getChild('Markup'));
      }
      case 'Equation': {
        const expression = value.slice(1, -1);
        if (expression.includes('#') || expression.includes('//')) return unsupported();
        const blockMathMode = /^\s[\s\S]*\s$/.test(expression);
        const latex = typst2tex(expression.trim(), { blockMathMode }).replace(/\\([ij])(?=\.)/g, '$1');
        if (!latex || (!blockMathMode && latex.includes('\n'))) return unsupported();
        tex2typst(latex, { nonStrict: false });
        const fence = blockMathMode ? '$$' : '$';
        return fence + latex + fence;
      }
      default:
        return unsupported();
    }
  }

  const blocks: OriginalBlock[] = [];
  let native = '',
    markdown = '',
    locked = false,
    serial = 0;
  function flush() {
    if (locked) {
      const label = /#figure\(\s*thesis-table/.test(native)
        ? '表格'
        : native.includes('#figure(')
          ? '插图'
          : native.includes('#algorithm(')
            ? '算法'
            : native.includes('#code-listing(')
              ? '代码'
              : /^\s*\$/.test(native)
                ? '公式'
                : /^\s*\/\//.test(native)
                  ? '批注'
                  : '自定义排版';
      const caption = /caption:\s*\[([^\[\]\n]+)\]/.exec(native)?.[1];
      const marker = '【只读原文 ' + ++serial + ' · ' + label + '】';
      const targets: OriginalBlock['locked'] = parse(native)
        .getChildren('Label')
        .map((node) => {
          const key = part(native, node).slice(1, -1);
          const kind = key.startsWith('fig-')
            ? 'figure'
            : key.startsWith('tbl-')
              ? 'table'
              : key.startsWith('eq-')
                ? 'equation'
                : 'section';
          return { key, title: caption || label + ' · ' + key, kind };
        });
      blocks.push({ native, markdown: marker, locked: targets });
    } else blocks.push({ native, markdown });
    native = markdown = '';
    locked = false;
  }
  try {
    source = source.replace(/\r\n/g, '\n');
    for (const node of children(parse(source))) {
      const value = raw(node);
      if (node.name === 'Parbreak' || node.name === 'Space') {
        for (const [index, s] of value.split('\n').entries()) {
          if (index) flush();
          native += s;
          markdown += s;
        }
      } else {
        native += value;
        try {
          const text = convert(node);
          if (node.name === 'Label' && /^!\[/.test(markdown)) markdown = markdown.trimEnd();
          markdown += text;
        } catch {
          locked = true;
        }
      }
    }
    flush();
    if (blocks.some((b) => b.locked) && blocks.every((b) => b.locked || !b.markdown.trim())) {
      return { text: source, blocks: [], readonly: true };
    }
    return { text: blocks.map((b) => b.markdown).join('\n'), blocks };
  } catch {
    return { text: source, blocks: [], readonly: true };
  }
}
