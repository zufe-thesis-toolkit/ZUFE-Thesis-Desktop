import type { SyntaxNode } from '@lezer/common';
import { typstParser } from 'codemirror-lang-typst/lezer';
import { latexMath } from './equations';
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

/** Inspect actual references inside custom Typst, ignoring comments, strings
 * and raw listings. A custom macro may resolve other references at compile time. */
export function nativeReferences(source: string, tree: Node): string[] {
  const keys: string[] = [];
  const cursor = tree.cursor();
  do {
    if (cursor.name === 'RefMarker') keys.push(part(source, cursor).slice(1));
    if (cursor.name === 'FuncCall' && ['cite', 'ref'].includes(part(source, cursor.node.firstChild))) {
      for (const label of cursor.node.getChild('Args')?.getChildren('Label') ?? [])
        keys.push(part(source, label).slice(1, -1));
    }
  } while (cursor.next());
  return keys;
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

/** Preserve unrecognized native blocks in editable Pandoc raw fences. */
export function toMarkdown(
  source: string,
  notePrefix = '',
  bibKeys = new Set<string>(),
): { text: string; blocks: OriginalBlock[]; readonly?: boolean } {
  const raw = (node?: Node | null) => part(source, node);
  const notes = new Map<string, string>();
  const noteLabels = new Set<number>();
  let noteIndex = 0;
  let blockNotes: [string, string][] = [];
  function noteName(key: string) {
    if (notePrefix && key.startsWith(notePrefix)) return key.slice(notePrefix.length);
  }

  function markup(node?: Node | null): string {
    if (!node) return unsupported();
    if (node.name === 'ContentBlock') return markup(node.getChild('Markup'));
    return children(node).map(convert).join('');
  }

  function figure(args: Node): string {
    const caption = markup(named(source, args, 'caption'));
    const include = args.getChild('ModuleInclude');
    if (
      include &&
      include.lastChild?.name === 'Str' &&
      raw(named(source, args, 'kind')) === 'image' &&
      args.getChildren('Named').length === 2
    ) {
      const path = stringValue(raw(include.lastChild)).replace(/^(?:\.\.\/)+/, '');
      return /^assets\/.+\.typ$/i.test(path) ? '![' + caption + '](' + path + ')' : unsupported();
    }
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
      values.length < 2 * width ||
      values.length % width ||
      caption.includes('\n') ||
      values.some((cell) => cell.includes('\n')) ||
      args.getChildren('FuncCall').length !== 1 ||
      children(args).some(
        (n) => !['LeftParen', 'RightParen', 'Comma', 'Space', 'Named', 'FuncCall'].includes(n.name),
      ) ||
      children(options).some(
        (n) => !['LeftParen', 'RightParen', 'Comma', 'Space', 'Named', 'ContentBlock'].includes(n.name),
      ) ||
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

  function codeListing(args: Node): string {
    const field = args.getChild('FieldAccess');
    const code = field?.getChild('Raw');
    const language = named(source, args, 'lang');
    const caption = named(source, args, 'caption');
    if (
      !code ||
      raw(field?.lastChild) !== 'text' ||
      language?.name !== 'Str' ||
      args.getChildren('Named').length !== (caption ? 2 : 1) ||
      !/^`{3,}$/.test(raw(code.firstChild))
    )
      return unsupported();
    const fence = raw(code.firstChild);
    const lang = stringValue(raw(language));
    if (!/^[A-Za-z0-9_+#.-]+$/.test(lang)) return unsupported();
    const lines = code.getChildren('Text').map(raw);
    return [fence + lang, ...lines, fence, ...(caption ? [': ' + markup(caption)] : [])].join('\n');
  }

  function algorithm(args: Node): string {
    const fields = ['caption', 'requirements', 'ensures', 'steps'];
    const steps = named(source, args, 'steps');
    if (
      steps?.name !== 'Array' ||
      args.getChildren('Named').some((n) => !fields.includes(raw(n.firstChild))) ||
      children(steps).some((n) => !['LeftParen', 'RightParen', 'ContentBlock', 'Space', 'Comma'].includes(n.name))
    )
      return unsupported();
    const lines = ['::: algorithm'];
    for (const [key, title] of [
      ['requirements', '输入'],
      ['ensures', '输出'],
    ]) {
      const content = named(source, args, key);
      if (content) lines.push(title + '：' + markup(content));
    }
    for (const [i, step] of steps.getChildren('ContentBlock').entries()) {
      const value = markup(step);
      if (value.includes('\n')) return unsupported();
      lines.push(value.match(/^ */)![0] + (i + 1) + '. ' + value.trimStart());
    }
    return [...lines, ':::', ': ' + markup(named(source, args, 'caption'))].join('\n');
  }

  function call(node: Node): string {
    const args = node.getChild('Args');
    if (!args) return unsupported();
    const name = raw(node.firstChild);
    const body = args.getChild('ContentBlock');
    if (name === 'figure') return figure(args);
    if (name === 'code-listing') return codeListing(args);
    if (name === 'algorithm') return algorithm(args);
    if (name === 'h' && /^\(\d+(?:\.\d+)?em\)$/.test(raw(args)) && /#algorithm\(/.test(native)) {
      const spaces = parseFloat(raw(args).slice(1)) / 0.75;
      if (Number.isInteger(spaces) && spaces <= 200) return ' '.repeat(spaces);
    }
    if (name === 'par' && body && /^\(first-line-indent:\s*0pt\)\[/.test(raw(args)))
      return '[' + markup(body) + ']{.noindent}';
    if (name === 'footnote' && /^\(<[^>]+>\)$/.test(raw(args))) {
      const key = noteName(raw(args).slice(2, -2));
      if (key) return '[^' + key + ']';
    }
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
          if (notePrefix) {
            let key: string | undefined;
            if (node.nextSibling?.name === 'Label') {
              key = noteName(raw(node.nextSibling).slice(1, -1));
              if (!key) return unsupported();
              noteLabels.add(node.nextSibling.from);
            } else {
              do key = String(++noteIndex);
              while (source.includes('<' + notePrefix + key + '>'));
            }
            const value = markup(body);
            if (value.includes('\n') || !value.trim() || notes.has(key)) return unsupported();
            notes.set(key, value);
            blockNotes.push([key, value]);
            return '[^' + key + ']';
          }
          return '^[' + markup(body) + ']';
        case 'super':
          return '^' + markup(body).replaceAll(' ', '\\ ') + '^';
        case 'sub':
          return '~' + markup(body).replaceAll(' ', '\\ ') + '~';
        case 'songti':
        case 'kaishu':
        case 'lishu':
        case 'fangsong':
        case 'heiti':
          return '[' + markup(body) + ']{.' + name + '}';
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
        return ['FuncCall', 'ContentBlock'].includes(node.nextSibling?.name ?? '') ? '' : unsupported();
      case 'ContentBlock': {
        const refs = children(node.getChild('Markup'));
        if (!refs.length || refs.some((r) => r.name !== 'Ref' && r.name !== 'Space')) return unsupported();
        return (
          '[' +
          refs
            .filter((r) => r.name === 'Ref')
            .map(convert)
            .join('; ') +
          ']'
        );
      }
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
        if (
          value === '\\@' &&
          /[\w.%+-]/.test(source[node.from - 1] ?? '') &&
          /^(?:[a-z0-9-]+\.)+[a-z]{2,}/i.test(source.slice(node.to))
        )
          return '@';
        return /^\\[\\$@*_~`#]/.test(value) ? value : value.slice(1);
      case 'Strong':
        return '**' + markup(node.getChild('Markup')) + '**';
      case 'Emph':
        return '*' + markup(node.getChild('Markup')) + '*';
      case 'Label':
        return noteLabels.has(node.from) ? '' : '{#' + value.slice(1, -1) + '}';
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
        const blockMathMode = /^\s[\s\S]*\s$/.test(expression);
        const latex = latexMath(expression, blockMathMode);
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
    fallback = false;
  function flush() {
    if (fallback) {
      for (const [key] of blockNotes) notes.delete(key);
      blockNotes = [];
      const longest = Array.from(native.matchAll(/`+/g), (m) => m[0].length).reduce((a, b) => Math.max(a, b), 2);
      const fence = '`'.repeat(longest + 1);
      markdown = fence + '{=typst}\n' + native + '\n' + fence;
    }
    blocks.push({ native, markdown, ...(blockNotes.length ? { notes: blockNotes } : {}) });
    blockNotes = [];
    native = markdown = '';
    fallback = false;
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
          let text = convert(node);
          if (node.name === 'Ref' && bibKeys.has(text.slice(1))) {
            const previous = node.prevSibling;
            const before = previous?.name === 'Space' ? previous.prevSibling : null;
            if (before?.name === 'Ref' && bibKeys.has(raw(before).slice(1)) && markdown.trimEnd().endsWith(']')) {
              markdown = markdown.trimEnd().slice(0, -1) + '; ';
              text += ']';
            } else text = '[' + text + ']';
          }
          if (node.name === 'Label' && /^!\[/.test(markdown)) markdown = markdown.trimEnd();
          if (['FuncCall', 'Ref'].includes(node.name) && text.startsWith('@') && /[\p{L}\p{N}_@]$/u.test(markdown))
            markdown += ' ';
          markdown += text;
        } catch {
          fallback = true;
        }
      }
    }
    flush();
    let text = blocks.map((b) => b.markdown).join('\n');
    if (notes.size) text += '\n\n' + [...notes].map(([name, body]) => '[^' + name + ']: ' + body).join('\n');
    return { text, blocks };
  } catch {
    return { text: source, blocks: [], readonly: true };
  }
}
