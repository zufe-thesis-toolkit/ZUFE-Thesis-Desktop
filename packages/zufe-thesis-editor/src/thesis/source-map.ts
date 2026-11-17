import type { NodeJSON, Project } from './model';

export interface SourceMapEntry { file: string; start: number; end: number; from: number; to: number; blockId: string }
interface Location { from: number; to: number; blockId: string }
const leaves = new Set(['resourceBlock', 'image', 'reference', 'mathInline', 'mathBlock', 'footnote', 'horizontalRule', 'pageBreak', 'hardBreak']);
const order = ['abstract-cn', 'abstract-en', 'body', 'conclusion', 'appendix', 'acknowledgements'];
export function jsonNodeSize(node: NodeJSON): number {
  return node.type === 'text' ? (node.text ?? '').length : leaves.has(node.type) ? 1 : 2 + (node.content ?? []).reduce((sum, child) => sum + jsonNodeSize(child), 0);
}

/** Instrument the serializer, never the rendered document. Markers are stripped
 * before files leave the generator, so maps cannot change shaping or line breaks. */
export class SourceTracker {
  private locations = new Map<NodeJSON, Location>();
  private tokens: Location[] = [];
  constructor(project: Project) {
    let sectionPosition = 0;
    for (const section of [...project.sections].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))) {
      let position = sectionPosition + 1;
      const visit = (node: NodeJSON, from: number, blockId: string) => {
        this.locations.set(node, { from, to: from + jsonNodeSize(node), blockId });
        let childPosition = from + 1;
        for (const child of node.content ?? []) { visit(child, childPosition, blockId); childPosition += jsonNodeSize(child); }
      };
      for (const block of section.content.content ?? []) { visit(block, position, String(block.attrs?.id ?? '')); position += jsonNodeSize(block); }
      sectionPosition = position + 1;
    }
  }
  token(node: NodeJSON, rendered: string, offset?: number, length?: number): string {
    const source = this.locations.get(node);
    if (!source || !rendered) return rendered;
    const from = source.from + (offset ?? 0);
    const token = this.tokens.push({ ...source, from, to: length === undefined ? source.to : from + length }) - 1;
    return `\0S${token}\0${rendered}\0E${token}\0`;
  }
  text(node: NodeJSON, encode: (text: string) => string): string {
    let offset = 0;
    return [...node.text ?? ''].map(char => { const rendered = this.token(node, encode(char), offset, char.length); offset += char.length; return rendered; }).join('');
  }
  field(id: string, value: string, encode: (text: string) => string, offset = 0): string {
    return [...value].map(char => {
      const token = this.tokens.push({ blockId: `field:${id}`, from: offset, to: offset + char.length }) - 1;
      offset += char.length;
      return `\0S${token}\0${encode(char)}\0E${token}\0`;
    }).join('');
  }
  finish(files: Record<string, string>): { files: Record<string, string>; sourceMap: SourceMapEntry[] } {
    const sourceMap: SourceMapEntry[] = [];
    const encoder = new TextEncoder();
    const clean: Record<string, string> = {};
    for (const [file, value] of Object.entries(files)) {
      let previous = 0, bytes = 0, output = '';
      const starts = new Map<number, number>();
      for (const match of value.matchAll(/\0([SE])(\d+)\0/g)) {
        const segment = value.slice(previous, match.index); output += segment; bytes += encoder.encode(segment).length;
        const index = Number(match[2]);
        if (match[1] === 'S') starts.set(index, bytes);
        else if (starts.has(index)) sourceMap.push({ file, start: starts.get(index)!, end: bytes, ...this.tokens[index] });
        previous = match.index! + match[0].length;
      }
      clean[file] = output + value.slice(previous);
    }
    return { files: clean, sourceMap };
  }
}
