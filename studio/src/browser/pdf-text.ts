import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { StructTreeNode, TextItem } from 'pdfjs-dist/types/src/display/api';

// Keep PDF.js text runs in drawing order. TextLayer, hit testing, text
// matching and the "follow typing" search must all use the same run numbers.
export type Run = {
  index: number;
  str: string;
  ratio: number;
  id?: string;
  artifact?: boolean;
};

async function readPage(pdf: PDFDocumentProxy, num: number) {
  const page = await pdf.getPage(num);
  const content = await page.getTextContent({ includeMarkedContent: true });
  const items: TextItem[] = [];
  const runs: Run[] = [];
  const stack: { id?: string; artifact?: boolean }[] = [];
  for (const item of content.items) {
    if ('str' in item) {
      runs.push({
        index: runs.length,
        str: item.str,
        ratio: 1 - item.transform[5] / page.view[3],
        ...stack.at(-1),
      });
      items.push(item);
    } else if (item.type === 'endMarkedContent') stack.pop();
    else
      stack.push({
        id: item.id ?? stack.at(-1)?.id,
        artifact: ('tag' in item && item.tag === 'Artifact') || stack.at(-1)?.artifact,
      });
  }
  return { page, runs, content: { ...content, items } };
}

type TextPage = Awaited<ReturnType<typeof readPage>>;
const cache = new WeakMap<PDFDocumentProxy, Map<number, Promise<TextPage>>>();
export function pageText(pdf: PDFDocumentProxy, num: number) {
  let pages = cache.get(pdf);
  if (!pages) cache.set(pdf, (pages = new Map()));
  let task = pages.get(num);
  if (!task) {
    task = readPage(pdf, num);
    pages.set(num, task);
    void task.catch(() => pages.delete(num));
  }
  return task;
}

export type PdfGroup = {
  kind:
    | 'reference'
    | 'inline'
    | 'equation'
    | 'figure'
    | 'table'
    | 'code'
    | 'title'
    | 'heading'
    | 'entry'
    | 'paragraph';
  runs: Run[];
  continued?: boolean;
};

// A displayed formula, table or caption can span many text runs. A
// reference in a sentence instead represents a single inline source token.
function roles(tree: StructTreeNode | null, runs: Run[]) {
  const byId = new Map<string, PdfGroup>();
  function contains(node: StructTreeNode, role: string): boolean {
    return node.children.some((child) => 'role' in child && (child.role === role || contains(child, role)));
  }
  function visit(node: StructTreeNode, parent?: PdfGroup) {
    let kind: PdfGroup['kind'] | undefined;
    if (node.role === 'Document' || node.role === 'Root') {
      for (const child of node.children) if ('role' in child) visit(child);
      return;
    }
    if (node.role === 'H1') kind = 'title';
    else if (/^H[2-6]$/.test(node.role)) kind = 'heading';
    else if (node.role === 'Table') kind = 'table';
    else if (node.role === 'BibEntry') kind = 'entry';
    else if (node.role === 'Code' && !parent) kind = 'code';
    else if (node.role === 'Div') {
      // Typst can put a final figure and the page counter into a nested
      // Div. Algorithms also have captions but have editable steps.
      if (node.children.some((c) => 'role' in c && c.role === 'Code')) kind = 'code';
      else if (
        node.children.some((c) => 'role' in c && c.role === 'Caption') &&
        (contains(node, 'Figure') || !node.children.some((c) => 'role' in c && c.role === 'Div'))
      )
        kind = 'figure';
    } else if (node.role === 'Formula') kind = parent ? 'inline' : 'equation';
    else if (node.role === 'Link') kind = 'reference';
    const group: PdfGroup = kind || !parent ? { kind: kind ?? 'paragraph', runs: [] } : parent;
    if (kind === 'table' || (kind === 'code' && node.role === 'Div')) {
      group.continued = !node.children.some((c) => 'role' in c && c.role === 'Caption' && c.children.length);
    }
    const atomic = ['equation', 'inline', 'code', 'table', 'figure', 'entry', 'reference'].includes(group.kind);
    function collect(container: StructTreeNode) {
      for (const child of container.children) {
        if ('role' in child) {
          if (atomic) collect(child);
          else visit(child, group);
        } else if (child.type === 'content') byId.set(child.id, group);
      }
    }
    collect(node);
  }
  if (tree) visit(tree);
  for (const run of runs) if (run.id) byId.get(run.id)?.runs.push(run);
  return byId;
}

const groups = new WeakMap<TextPage, Promise<ReturnType<typeof roles>>>();
export async function structuredPage(pdf: PDFDocumentProxy, num: number) {
  const text = await pageText(pdf, num);
  let task = groups.get(text);
  if (!task) {
    task = text.page.getStructTree().then((tree) => roles(tree, text.runs));
    groups.set(text, task);
  }
  return { runs: text.runs, groups: await task };
}
