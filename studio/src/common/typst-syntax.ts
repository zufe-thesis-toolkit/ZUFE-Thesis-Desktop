import type { SyntaxNode } from '@lezer/common';
import { typstParser } from 'codemirror-lang-typst/lezer';
export type Node = SyntaxNode;
export type Span = { from: number; to: number };
export type Edit = Span & { text: string };
export const parse = (source: string) => typstParser.parse(source).topNode;
export const part = (source: string, span?: Span | null) => (span ? source.slice(span.from, span.to) : '');
export const span = (node: Span) => ({ from: node.from, to: node.to });
export const newline = (source: string) => (source.includes('\r\n') ? '\r\n' : '\n');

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
