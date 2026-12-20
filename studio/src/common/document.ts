import type { Asset, Chapter, Files, Info, Issue, Paper, Target, TableUse, ThesisTable } from './protocol';
import {
  expandImages,
  gallery,
  imageAt,
  imageSyntax,
  referenceMap,
  replaceReferences,
  type Gallery,
  projectImages,
  proseLines,
} from './images';
import { bibTargets } from './bibliography';
import {
  checkedTable,
  expandTables,
  markdownTable,
  persistTables,
  projectTables,
  readCatalog,
  updateTableReferences,
  type TableCatalog,
} from './tables';
import { labeled } from './code-blocks';
import {
  chapterSlug,
  escapeText,
  explicitKeys,
  fromMarkdown,
  literal,
  notePrefix,
  provisionalLabel,
  type OriginalBlock,
  type Reference,
} from './markdown';
import {
  applyEdits,
  children,
  named,
  nativeReferences,
  newline,
  parse,
  part,
  span,
  stringValue,
  toMarkdown,
  type Edit,
  type Node,
  type Span,
} from './typst';

export { parseTableRows } from './tables';
export { mergeBib, deleteBib } from './bibliography';
export { newKey, inlineEquations } from './markdown';
export { codeBlocks, type CodeBlock } from './code-blocks';
export { assignReferences, imageReference } from './images';

const defaults = (): Info => ({
  title: '未命名论文',
  'title-en': '',
  subtitle: '',
  'subtitle-en': '',
  'abstract-title': '',
  author: '',
  department: '',
  major: '',
  class: '',
  'student-id': '',
  supervisor: '',
  degree: 'bachelor',
  'report-style': 0,
  anonymous: false,
  'review-form': 'append',
  date: '',
  'date-cn': '',
  'date-en': '',
  'keywords-cn': [],
  'keywords-en': [],
  toc: true,
  'toc-depth': 3,
  nocite: [],
  provenance: true,
});
const wrappers = {
  'abstract-cn': 'abstract-cn',
  'abstract-en': 'abstract-en',
  conclusion: 'thesis-conclusion',
  appendix: 'thesis-appendix',
  acknowledgements: 'acknowledgements',
};
const titles = {
  'abstract-cn': '摘要',
  'abstract-en': 'Abstract',
  conclusion: '结论',
  appendix: '附录',
  acknowledgements: '致谢',
};
type Special = keyof typeof wrappers;
const bodyLabel = (path: string) => 'sec-' + chapterSlug(path);
const include = (path: string) => '#include ' + literal(path);
const order: Chapter['kind'][] = [
  'abstract-cn',
  'abstract-en',
  'body',
  'conclusion',
  'appendix',
  'acknowledgements',
];

/** Empty sections remain editable even though the template omits them until filled. */
export function visibleChapters(paper: Paper): Chapter[] {
  const practice =
    (paper.info.degree ?? 'bachelor') === 'bachelor' && Number(paper.info['report-style'] ?? 0) !== 0;
  const hideThanks = paper.info.anonymous || practice;
  return paper.chapters
    .filter((c) => !c.detached && !(hideThanks && c.kind === 'acknowledgements'))
    .sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

// A loose *.typ may be a helper, a figure, or a user's backup. Never claim it by
// extension alone. Older chapters with custom names are marked only on explicit removal.
const chapterComment = '// ZUFE Thesis Desktop · 正文章节';
function recognizedBody(path: string, text: string): boolean {
  if (!path.startsWith('article/') || !path.endsWith('.typ')) return false;
  if (text.startsWith(chapterComment + '\n') || text.startsWith(chapterComment + '\r\n')) return true;
  return (
    /^article\/(?:introduction|chapter-[0-9a-f]{8}-[0-9a-f]{3})\.typ$/.test(path) &&
    /^#import "\.\.\/\.zufe\/lib\.typ": thesis-table(?:, [\w-]+)*\r?\n\r?\n= /.test(text) &&
    text
      .split('\n', 3)[2]
      .trimEnd()
      .endsWith(' <' + bodyLabel(path) + '>')
  );
}

export function newChapter(title: string, kind: 'body' | 'appendix' = 'body', detached = false): Chapter {
  const path = 'article/' + (kind === 'body' ? 'chapter' : kind) + '-' + crypto.randomUUID().slice(0, 12) + '.typ';
  return { id: path, path, title, kind, text: '', ...(kind === 'body' && detached && { detached: true }) };
}

function chapterFile(chapter: Chapter, text: string, imports = new Set<string>()): string {
  const title = escapeText(chapter.title);
  const start = '#import "../.zufe/lib.typ": ';
  const helpers = [...new Set(['thesis-table', ...imports])].join(', ');
  if (chapter.kind === 'body') {
    return start + helpers + '\n\n= ' + title + ' <' + bodyLabel(chapter.path) + '>\n\n' + text + '\n';
  }
  const fn = wrappers[chapter.kind];
  const arg = chapter.kind === 'appendix' ? '(title: [' + title + '])' : '';
  return start + fn + ', ' + helpers + '\n\n#' + fn + arg + '[\n' + text + '\n]\n';
}

export function blank(info: Info): Files {
  const today = new Date();
  const date = [today.getFullYear(), today.getMonth() + 1, today.getDate()]
    .map((n) => String(n).padStart(2, '0'))
    .join('-');
  const data: Info = { ...defaults(), date, ...info };
  data.title ||= '未命名论文';
  const fields = Object.keys(defaults())
    .map((name) => '    ' + name + ': ' + literal(data[name]) + ',')
    .join('\n');
  const files: Files = {
    'article/abstract.typ':
      '#import "../.zufe/lib.typ": abstract-cn, abstract-en, thesis-table\n\n#abstract-cn[\n\n]\n\n#abstract-en[\n\n]\n',
  };
  for (const kind of ['body', 'conclusion', 'acknowledgements'] as const) {
    const path = 'article/' + (kind === 'body' ? 'introduction' : kind) + '.typ';
    files[path] = chapterFile(
      { path, id: path, kind, title: kind === 'body' ? '引言' : titles[kind], text: '' },
      '',
    );
  }
  return {
    'index.typ':
      '#import ".zufe/lib.typ": thesis\n\n#show: thesis.with(\n  info: (\n' +
      fields +
      '\n  ),\n  bibliography: read("references.bib", encoding: none),\n)\n\n' +
      Object.keys(files).map(include).join('\n') +
      '\n',
    ...files,
    'references.bib': '',
  };
}

interface Section {
  original: Chapter;
  content: Span;
  title?: Span;
  key?: string;
  blocks: OriginalBlock[];
}
interface Source {
  files: Files;
  info: Info;
  fields: Record<string, Span>;
  insertAt?: number;
  customFields: string[];
  includes: (Span & { path: string })[];
  sections: Section[];
  catalog?: TableCatalog;
}
interface NativePaper extends Paper {
  source?: Source;
}

function readValue(value: Node, raw: string): Info[string] | undefined {
  const text = part(raw, value);
  switch (value.name) {
    case 'Str':
      return stringValue(text);
    case 'Bool':
      return text === 'true';
    case 'Int':
      return Number(text);
    case 'Array':
      if (children(value).every((n) => ['LeftParen', 'RightParen', 'Str', 'Space', 'Comma'].includes(n.name))) {
        return value.getChildren('Str').map((n) => stringValue(part(raw, n)));
      }
      break;
    case 'None':
      return '';
  }
  return undefined;
}

function readIndex(files: Files, checkIncludes = true): Source {
  const raw = files['index.typ'];
  if (typeof raw !== 'string') throw new Error('此文件夹缺少论文入口 index.typ。');
  const tree = parse(raw);
  const info = defaults();
  const fields: Record<string, Span> = {};
  const customFields: string[] = [];
  const rule = tree
    .getChildren('ShowRule')
    .map((n) => n.getChild('FuncCall'))
    .find((n) => part(raw, n?.firstChild) === 'thesis.with');
  const dict = named(raw, rule?.getChild('Args') ?? null, 'info');
  if (dict?.name === 'Dict' && !dict.getChild('Spread')) {
    for (const entry of dict.getChildren('Named')) {
      const name = part(raw, entry.firstChild);
      if (!Object.hasOwn(info, name) || !entry.lastChild) continue;
      const value = readValue(entry.lastChild, raw);
      if (value === undefined) {
        customFields.push(name);
        continue;
      }
      info[name] = Array.isArray(info[name]) && typeof value === 'string' ? [value] : value;
      fields[name] = span(entry.lastChild);
    }
  }
  const includes = [];
  for (const node of tree.getChildren('ModuleInclude')) {
    const str = node.getChild('Str');
    if (!str || node.lastChild?.name !== 'Str') continue;
    const path = stringValue(part(raw, str)).replace(/^\.\//, '');
    if (!path.startsWith('article/') || !path.endsWith('.typ')) continue;
    if (checkIncludes && !Object.hasOwn(files, path))
      throw new Error('找不到章节文件 ' + path + '。请检查论文文件夹是否完整。');
    includes.push({ path, from: node.from - 1, to: node.to });
  }
  const insertAt = dict?.name === 'Dict' && !dict.getChild('Spread') ? dict.getChild('Named')?.from : undefined;
  return { files: { ...files }, info, fields, insertAt, customFields, includes, sections: [] };
}

function stripEdges(raw: string, range: Span, header: boolean): Span {
  const text = part(raw, range);
  const leading = text.match(header ? /^[ \t]*(?:\r?\n){0,2}/ : /^\r?\n/)?.[0].length ?? 0;
  const trailing = text.match(/\r?\n$/)?.[0].length ?? 0;
  const from = range.from + leading;
  return { from, to: Math.max(from, range.to - trailing) };
}

function readSections(path: string, raw: string, bibKeys = new Set<string>()): Section[] {
  const nodes = children(parse(raw)).filter(
    (n) => !['Space', 'Parbreak', 'ModuleImport', 'Hash', 'LineComment', 'BlockComment'].includes(n.name),
  );
  const sections: Section[] = [];
  function add(
    kind: Chapter['kind'],
    content: Span,
    title: string,
    titleRange?: Span,
    key?: string,
    locked = false,
  ) {
    const id = kind === 'abstract-cn' || kind === 'abstract-en' ? path + '#' + kind : path;
    const view = toMarkdown(part(raw, content), notePrefix(id), bibKeys);
    const original: Chapter = { id, path, title, kind, text: view.text };
    if (locked || view.readonly) original.readonly = true;
    sections.push({ original, content, title: titleRange, key, blocks: view.blocks });
  }
  const first = nodes[0];
  if (first?.name === 'Heading' && part(raw, first.firstChild) === '=') {
    const title = first.getChild('Markup');
    const label = nodes[1]?.name === 'Label' ? nodes[1] : undefined;
    const body = stripEdges(raw, { from: label?.to ?? first.to, to: raw.length }, true);
    const locked =
      !title ||
      children(title).some((n) => !['Text', 'Space', 'Escape', 'SmartQuote', 'Shorthand'].includes(n.name));
    add(
      'body',
      body,
      part(raw, title).replace(/\\(.)/g, '$1'),
      title ? span(title) : undefined,
      label && part(raw, label).slice(1, -1),
      locked,
    );
    return sections;
  }
  for (const node of nodes) {
    const kind = (Object.keys(wrappers) as Special[]).find((k) => wrappers[k] === part(raw, node.firstChild));
    const args = node.getChild('Args');
    const body = args?.getChild('ContentBlock');
    if (!kind || !body || node.name !== 'FuncCall') break;
    const block = named(raw, args, 'title');
    const title = block?.getChild('Markup');
    const locked =
      kind === 'appendix' &&
      (!title || children(title).some((n) => !['Text', 'Space', 'Escape'].includes(n.name)));
    add(
      kind,
      stripEdges(raw, { from: body.from + 1, to: body.to - 1 }, false),
      title ? part(raw, title).replace(/\\(.)/g, '$1') : titles[kind],
      title ? span(title) : undefined,
      undefined,
      locked,
    );
  }
  if (
    sections.length &&
    sections.length === nodes.length &&
    new Set(sections.map((s) => s.original.id)).size === sections.length
  )
    return sections;
  // Never guess boundaries within dynamic code or a file containing multiple chapters.
  const original: Chapter = {
    path,
    id: path,
    title: path.split('/').at(-1)!,
    text: raw,
    kind: 'body',
    readonly: true,
  };
  return [{ original, content: { from: 0, to: raw.length }, blocks: [] }];
}

export function readPaper(files: Files, assets: Asset[] = []): Paper {
  const source = readIndex(files);
  const bibKeys = new Set(bibTargets(files['references.bib'] ?? '', []).map((entry) => entry.key));
  const included = new Set(source.includes.map((item) => item.path));
  for (const path of included) {
    source.sections.push(...readSections(path, files[path], bibKeys));
  }
  for (const [path, text] of Object.entries(files)) {
    if (included.has(path) || !recognizedBody(path, text)) continue;
    const [section] = readSections(path, text, bibKeys);
    if (section.original.kind !== 'body') continue;
    section.original.detached = true;
    source.sections.push(section);
  }
  if (!source.sections.length) throw new Error('未找到可识别的章节，请打开 ZUFE-Thesis-Typst 论文文件夹。');
  const labels: Record<string, string> = {};
  const paths = new Set(assets.map(({ path }) => path));
  for (const { original } of source.sections) {
    if (!original.text.includes('![')) continue;
    proseLines(original.text.split('\n'), (row) => {
      const image = imageAt(row);
      if (image) {
        paths.add(image.assetPath);
        if (image.key && /^fig-[a-z]+$/i.test(image.key)) labels[image.assetPath] ??= image.key.slice(4);
      }
    });
  }
  const imagePaths = [...paths];
  const imageReferences = referenceMap([...assets, ...imagePaths], labels);
  const catalog = readCatalog(files);
  const reserved = new Set(source.sections.flatMap((section) => explicitKeys(section.original.text)));
  const chapters = source.sections.map(({ original }) => {
    const projected = projectTables({ ...original }, catalog, (identity) =>
      provisionalLabel(original.path, 'table', identity, reserved),
    );
    return projectImages(projected, imageReferences);
  });
  catalog.bindings = Object.fromEntries(
    chapters
      .flatMap((c) => c.tableUses ?? [])
      .filter((u) => u.key && u.key !== u.tableKey)
      .map((u) => [u.key!, u.tableKey]),
  );
  source.catalog = structuredClone(catalog);
  const paper: NativePaper = {
    source,
    info: structuredClone(source.info),
    chapters,
    tables: catalog.tables,
    imagePaths,
    imageReferences,
    bib: files['references.bib'] ?? '',
  };
  return paper;
}

/** An incomplete manuscript must not block a standalone change to the cover. */
export function writeInfo(files: Files, info: Info): string {
  if (typeof info.title !== 'string' || !info.title.trim()) throw new Error('请填写中文题目。');
  const source = readIndex(files, false);
  const unknown = Object.keys(info).find((name) => !Object.hasOwn(source.info, name));
  if (unknown !== undefined) throw new Error('无法安全修改未知属性 ' + unknown + '。');
  const issues: Issue[] = [];
  const index = editIndex(source, { info }, issues);
  if (issues.length) throw new Error(issues[0].message);
  return index;
}

function editIndex(
  source: Source,
  paper: Pick<Paper, 'info'> & Partial<Pick<Paper, 'chapters'>>,
  issues: Issue[],
): string {
  const raw = source.files['index.typ'];
  const edits: Edit[] = [];
  const additions: string[] = [];
  for (const [name, value] of Object.entries(paper.info)) {
    if (!Object.hasOwn(source.info, name) || JSON.stringify(value) === JSON.stringify(source.info[name])) continue;
    const field = source.fields[name];
    if (field) edits.push({ ...field, text: literal(value) });
    else if (source.insertAt !== undefined && !source.customFields.includes(name))
      additions.push(name + ': ' + literal(value));
    else
      issues.push({
        message: '论文信息使用了自定义表达式，无法安全修改 ' + name + '。',
        severity: 'error',
        path: 'index.typ',
      });
  }
  if (additions.length && source.insertAt !== undefined) {
    const position = source.insertAt;
    const indent = raw.slice(0, position).match(/(?:^|\n)([ \t]*)$/)?.[1];
    const separator = indent === undefined ? ', ' : ',\n' + indent;
    edits.push({ from: position, to: position, text: additions.join(separator) + separator });
  }
  if (!paper.chapters) return applyEdits(raw, edits);
  // All fixed parts remain included. The template itself hides acknowledgements
  // for anonymous manuscripts and undergraduate professional practice reports.
  const paths = [...new Set(paper.chapters.filter((c) => !c.detached).map((c) => c.path))];
  const previous = source.includes;
  if (JSON.stringify(paths) !== JSON.stringify([...new Set(previous.map((x) => x.path))])) {
    if (new Set(previous.map((x) => x.path)).size !== previous.length) {
      issues.push({
        message: '同一章节在入口中重复出现，无法安全调整顺序。',
        severity: 'error',
        path: 'index.typ',
      });
    } else {
      // Insert before the next surviving include, so existing comments and
      // native path spellings stay attached to unchanged chapters.
      const existing = new Set(previous.map((item) => item.path));
      let index = 0;
      for (const item of previous) {
        if (!paths.includes(item.path)) {
          const eol = raw.slice(item.to).match(/^[ \t]*\r?\n/)?.[0];
          const wholeLine = item.from === 0 || raw[item.from - 1] === '\n';
          edits.push({ from: item.from, to: item.to + (wholeLine ? (eol?.length ?? 0) : 0), text: '' });
          continue;
        }
        const additions: string[] = [];
        while (index < paths.length && !existing.has(paths[index])) additions.push(include(paths[index++]));
        const path = paths[index++];
        if (path !== item.path || additions.length) {
          additions.push(path === item.path ? part(raw, item) : include(path));
          edits.push({ ...item, text: additions.join('\n') });
        }
      }
      if (paths.length > index) {
        const anchor = previous.findLast((item) => paths.includes(item.path));
        const pos = anchor?.to ?? raw.length;
        const list = paths.slice(index).map(include).join('\n');
        const append = !anchor && raw.endsWith('\n') ? list + '\n' : '\n' + list;
        edits.push({ from: pos, to: pos, text: append });
      }
    }
  }
  return applyEdits(raw, edits);
}

function expandedChapters(paper: NativePaper, bib: Target[]) {
  const refs = gallery(paper);
  const occupied = new Set([
    ...bib.map((t) => t.key),
    ...(paper.source?.sections.flatMap((s) => (s.key ? [s.key] : [])) ?? []),
    ...paper.chapters.flatMap((c) => [...explicitKeys(c.text), ...(c.figures ?? []).map((f) => f.key ?? '')]),
  ]);
  return paper.chapters.map((c) => expandImages(c, refs, occupied, !paper.imageReferences));
}

export function withAssets(paper: Paper, assets: Gallery): Paper {
  // A pending disk move may already be reflected in the manuscript. Apply it
  // only once, keeping references stable when just the filename changes.
  let current = paper;
  for (const item of assets) {
    if (typeof item === 'string') continue;
    const refs = current.imageReferences ?? {};
    const old = refs[item.path] ? item.path : item.originalPath;
    if (old && refs[old] && (old !== item.path || (item.reference && item.reference !== refs[old])))
      current = renameImage(current, old, item.path, item.reference);
  }
  const expanded = expandedChapters(current, bibTargets(current.bib, []));
  const paths = new Set(assets.map((a) => (typeof a === 'string' ? a : a.path)));
  for (const chapter of expanded) {
    if (!chapter.text.includes('![')) continue;
    proseLines(chapter.text.split('\n'), (row) => {
      const image = imageAt(row);
      if (image) paths.add(image.assetPath);
    });
  }
  const imageReferences = referenceMap([...assets, ...paths], gallery(current));
  const chapters = expanded.map((chapter, i) => {
    const projected = projectImages(chapter, imageReferences);
    return projected.text === current.chapters[i].text ? current.chapters[i] : projected;
  });
  return { ...current, imagePaths: [...paths], imageReferences, chapters };
}

/** A pasted Markdown table may already be draggable before its first save.
 * Resolve only names inserted as standalone aliases, without changing the draft. */
function draftTables(chapters: Chapter[], tables: ThesisTable[], occupied: Set<string>) {
  const pending = new Set<string>();
  for (const chapter of chapters) {
    if (chapter.readonly || !chapter.text.includes('@tbl-')) continue;
    for (const m of chapter.text.matchAll(/^[ \t]*@(tbl-[\p{L}\p{N}_.:-]+)[ \t]*$/gmu)) pending.add(m[1]);
  }
  for (const table of tables) pending.delete(table.key);
  if (!pending.size) return tables;
  const result = tables.slice();
  for (const chapter of chapters) {
    if (chapter.readonly || !chapter.text.includes('|')) continue;
    const lines = chapter.text.split('\n');
    const local = new Set(explicitKeys(chapter.text));
    proseLines(lines, (row, i) => {
      if (!row.includes('|') || !pending.size) return;
      const block = markdownTable(lines, i);
      if (!block?.valid || block.rows.length < 2) return;
      const key =
        block.caption?.key ??
        provisionalLabel(chapter.path, 'table', block.caption?.title || JSON.stringify(block.rows), local);
      if (!pending.delete(key)) return;
      result.push({ key, name: block.caption?.title || key, rows: block.rows });
      occupied.add(key);
    });
  }
  return result;
}

function inspect(paper: NativePaper) {
  const issues: Issue[] = [];
  const targets = bibTargets(paper.bib, issues);
  const references: Reference[] = [];
  const used = new Set<string>();
  const sections = new Map(paper.source?.sections.map((section) => [section.original.id, section]));
  const visible = new Set(visibleChapters(paper).map((c) => c.id));
  const chapters = expandedChapters(paper, targets);
  // A bibliography key such as 张三2025 can appear directly before Chinese prose.
  const occupied = new Set([
    ...targets.map((t) => t.key),
    ...chapters.flatMap((c) => {
      const keys = explicitKeys(c.text);
      if (!c.tableUses?.length) return keys;
      // A cut-and-pasted occurrence must be free to use its original key
      // in the destination chapter, even before the next save.
      const aliases = new Set<string>();
      proseLines(c.text.split('\n'), (row) => aliases.add(row.trim()));
      for (const use of c.tableUses) if (aliases.has('@' + use.tableKey)) keys.push(use.key ?? use.tableKey);
      return keys;
    }),
    ...Array.from(sections.values()).flatMap((s) => (s.key ? [s.key] : [])),
  ]);
  const unicodeKeys = [...occupied].filter((key) => /[^\x00-\x7f]/.test(key)).sort((a, b) => b.length - a.length);
  // A legacy figure may have no label yet. Offer its assigned reference,
  // but write the label only on the first actual citation.
  const refs = gallery(paper);
  function claimFigure(path: string) {
    if (!refs[path]) return;
    const key = 'fig-' + refs[path];
    if (occupied.has(key)) return;
    occupied.add(key);
    return key;
  }
  const tables = draftTables(chapters, paper.tables ?? [], occupied);
  const entries = chapters.map((chapter) => {
    const { id: chapterId, path, title } = chapter;
    const section = sections.get(chapterId);
    const key = section?.key ?? (chapter.kind === 'body' && !chapter.readonly ? bodyLabel(path) : undefined);
    if (key && visible.has(chapterId)) targets.push({ kind: 'section', title, key, chapterId, line: 1 });
    if (section?.original.readonly) {
      if (!visible.has(chapterId)) return { chapter, section };
      const raw = part(paper.source!.files[path], section.content);
      const tree = parse(raw);
      for (const key of nativeReferences(raw, tree)) used.add(key);
      for (const node of tree.getChildren('Label')) {
        const key = part(raw, node).slice(1, -1);
        const kind = key.startsWith('fig-')
          ? 'figure'
          : key.startsWith('tbl-')
            ? 'table'
            : key.startsWith('eq-')
              ? 'equation'
              : 'section';
        targets.push({
          kind,
          title: title + ' · ' + key,
          key,
          chapterId,
          line: raw.slice(0, node.from).split('\n').length,
        });
      }
      return { chapter, section };
    }
    const expanded = expandTables(chapter, tables, occupied);
    const locations = new Map(expanded.uses.map((u) => [u.line, u]));
    const implicit = new Map<number, string>();
    for (const [i, line] of expanded.map.entries()) {
      const use = locations.get(line);
      if (use && !use.key) implicit.set(i + 1, use.tableKey);
    }
    const body = fromMarkdown(expanded.chapter, section?.blocks, unicodeKeys, claimFigure, implicit);
    if (expanded.map.length) {
      const mapped = (line: number) => expanded.map[line - 1] ?? line;
      for (const item of [...body.targets, ...body.references, ...body.issues])
        if (item.line) item.line = mapped(item.line);
      body.editorLines = body.editorLines.map(mapped);
      for (const target of body.targets) {
        const use = locations.get(target.line!);
        if (target.kind === 'table' && use) target.table = tables.find((t) => t.key === use.tableKey);
      }
    }
    if (visible.has(chapterId)) {
      targets.push(...body.targets);
      references.push(...body.references);
      for (const key of body.customReferences) used.add(key);
    }
    issues.push(...body.issues);
    return { chapter, section, body, expandedText: expanded.chapter.text, tableUses: expanded.uses };
  });
  const known = new Set<string>();
  for (const t of targets) {
    if (known.has(t.key))
      issues.push({
        message: '引用键 ' + t.key + ' 重复，请改用不同的名称。',
        severity: 'error',
        chapterId: t.chapterId,
        line: t.line,
        path: t.kind === 'bib' ? 'references.bib' : undefined,
      });
    known.add(t.key);
  }
  for (const { key, chapterId, line } of references) {
    used.add(key);
    if (!known.has(key))
      issues.push({
        message: '找不到 @' + key + '，请检查引用名称或补充文献。',
        severity: 'error',
        chapterId,
        line,
      });
  }
  return { targets, issues, entries, used, tables };
}

export function targets(paper: Paper): Target[] {
  return inspect(paper).targets;
}

export function unusedBibliography(paper: Paper): Target[] {
  const { targets, used } = inspect(paper);
  return targets.filter((t) => t.kind === 'bib' && !used.has(t.key));
}

function editImages(
  paper: Paper,
  imageReferences: Record<string, string>,
  accept: (target: Target) => boolean,
  change: (target: Target) => { assetPath: string; title: string },
  rename?: { from: string; to: string },
): Paper {
  const { entries, targets } = inspect(paper);
  const matched = entries.flatMap(
    ({ body }) => body?.targets.filter((t) => t.kind === 'figure' && t.assetPath && accept(t)) ?? [],
  );
  const primary = matched.find((t) => t.key === rename?.from) ?? matched[0];
  const oldKey = primary?.key;
  const nextKey = rename?.to;
  const rewriting = !!nextKey && !!oldKey && nextKey !== oldKey;
  if (
    nextKey &&
    nextKey !== oldKey &&
    [...targets, ...entries.flatMap((e) => e.body?.targets ?? [])].some((t) => t.key === nextKey)
  )
    throw new Error('已有相同的引用名，请更换名称。');
  const chapters = entries.map(({ chapter, body }, i) => {
    if (chapter.readonly) return paper.chapters[i];
    const lines = chapter.text.split('\n');
    let changed = false;
    for (const target of body?.targets ?? []) {
      if (target.kind !== 'figure' || !target.assetPath || !accept(target)) continue;
      const key = rewriting && target === primary ? nextKey : target.key;
      lines[target.line! - 1] = imageSyntax({ ...change(target), key });
      changed = true;
    }
    if (rewriting) replaceReferences(lines, oldKey, nextKey);
    const text = lines.join('\n');
    return !changed && text === chapter.text
      ? paper.chapters[i]
      : projectImages({ ...chapter, text }, imageReferences);
  });
  const result = { ...paper, chapters, imageReferences, imagePaths: Object.keys(imageReferences) };
  return rewriting ? updateTableReferences(result, oldKey, nextKey) : result;
}

export function renameImage(paper: Paper, oldPath: string, newPath: string, reference?: string): Paper {
  if (
    !/^assets\/.+\.(?:png|jpe?g|webp|svg|typ)$/i.test(newPath) ||
    newPath.split('/').some((p) => !p || p.startsWith('.') || /[\\\x00-\x1f]/.test(p))
  )
    throw new Error('请使用有效的图片文件名。');
  const refs = gallery(paper);
  if (
    Object.keys(refs).some(
      (p) => p !== oldPath && p.normalize().toLowerCase() === newPath.normalize().toLowerCase(),
    )
  )
    throw new Error('图库中已有同名文件。');
  const old = refs[oldPath] ?? referenceMap([...Object.keys(refs), oldPath], refs)[oldPath];
  const next = reference ?? old;
  if (!/^[a-z]+$/i.test(next)) throw new Error('图片引用名只能包含英文字母。');
  if (oldPath === newPath && old === next) return paper;
  delete refs[oldPath];
  if (Object.values(refs).some((ref) => ref.toLowerCase() === next.toLowerCase()))
    throw new Error('图库中已有相同的引用名。');
  refs[newPath] = next;
  return editImages(
    paper,
    refs,
    (t) => t.assetPath === oldPath,
    (t) => ({ assetPath: newPath, title: t.title }),
    next === old ? undefined : { from: 'fig-' + old, to: 'fig-' + next },
  );
}

export function setFigureCaption(paper: Paper, target: Target, caption: string): Paper {
  if (target.kind !== 'figure' || !target.chapterId || /[\r\n]/.test(caption)) throw new Error('请输入单行图注。');
  return editImages(
    paper,
    gallery(paper),
    (t) => t.chapterId === target.chapterId && t.key === target.key,
    (t) => ({ assetPath: t.assetPath!, title: caption.trim() }),
  );
}

function rewriteReferences(paper: Paper, old: string, next: string): Paper {
  const chapters = paper.chapters.map((c) => {
    if (c.readonly) return c;
    const lines = c.text.split('\n');
    replaceReferences(lines, old, next);
    const figures = c.figures?.map((f) => {
      const caption = [f.title];
      replaceReferences(caption, old, next);
      return { ...f, title: caption[0] };
    });
    return { ...c, text: lines.join('\n'), figures };
  });
  return updateTableReferences({ ...paper, chapters }, old, next);
}

type Inspection = ReturnType<typeof inspect>;
function ensureFreeKey(state: Inspection, key: string, previous?: string) {
  const occupied = [...state.targets, ...state.entries.flatMap((e) => e.body?.targets ?? [])];
  if (occupied.some((t) => t.key !== previous && t.key.toLowerCase() === key.toLowerCase()))
    throw new Error('引用名 @' + key + ' 已被使用，请换一个。');
}

export function upsertTable(paper: Paper, table: ThesisTable, oldKey?: string): Paper {
  const item = checkedTable(table, oldKey);
  const state = inspect(paper);
  const tables = [...(paper.tables ?? [])];
  const index = tables.findIndex((t) => t.key === oldKey);
  if (tables.some((t) => t.key !== oldKey && t.key.toLowerCase() === item.key.toLowerCase()))
    throw new Error('表格库中已有相同的引用名。');
  if (item.key !== oldKey) ensureFreeKey(state, item.key, oldKey);
  if (index >= 0) tables[index] = item;
  else tables.push(item);
  if (!oldKey) return { ...paper, tables };
  let found = index >= 0;
  const chapters = paper.chapters.map((chapter, i) => {
    const { body, tableUses } = state.entries[i];
    if (!body) return chapter;
    const uses = (tableUses ?? []).map((use) =>
      use.tableKey === oldKey ? { ...use, tableKey: item.key, key: use.key === oldKey ? item.key : use.key } : use,
    );
    // A Markdown table pasted into a draft can be edited via the library
    // before the first save. Adopt its current caption and alignment.
    const inline = body.targets.find((t) => t.table?.key === oldKey && !uses.some((u) => u.line === t.line));
    if (inline?.line) {
      const lines = chapter.text.split('\n');
      const block = markdownTable(lines, inline.line - 1);
      if (block?.valid) {
        const delta = block.end - inline.line + 1;
        lines.splice(inline.line - 1, delta + 1, '@' + item.key);
        const adjust = <T extends { line: number }>(t: T) =>
          t.line > block.end + 1 ? { ...t, line: t.line - delta } : t;
        const tableUses: TableUse[] = uses.map(adjust);
        tableUses.push({
          tableKey: item.key,
          line: inline.line,
          key: item.key,
          title: inline.title,
          rules: block.rules,
        });
        tableUses.sort((a, b) => a.line - b.line);
        found = true;
        return { ...chapter, text: lines.join('\n'), tableUses, figures: chapter.figures?.map(adjust) };
      }
    }
    return uses.length ? { ...chapter, tableUses: uses } : chapter;
  });
  if (!found) throw new Error('找不到要修改的表格。');
  const next = { ...paper, tables, chapters };
  return oldKey === item.key ? next : rewriteReferences(next, oldKey, item.key);
}

export function setTableCaption(paper: Paper, target: Target, caption: string): Paper {
  if (target.kind !== 'table' || !caption.trim() || /[\r\n]/.test(caption)) throw new Error('请填写单行表注。');
  const state = inspect(paper);
  const chapters = paper.chapters.slice();
  const index = chapters.findIndex((c) => c.id === target.chapterId);
  const entry = state.entries[index];
  const current = entry?.body?.targets.find((t) => t.kind === 'table' && t.key === target.key);
  if (!current?.line || !current.table) throw new Error('找不到要修改的表格。');
  const chapter = chapters[index];
  const uses = entry.tableUses ?? [];
  if (uses.some((u) => u.line === current.line)) {
    chapters[index] = {
      ...chapter,
      tableUses: uses.map((u) => (u.line === current.line ? { ...u, title: caption.trim() } : u)),
    };
  } else {
    const lines = chapter.text.split('\n');
    const block = markdownTable(lines, current.line - 1);
    if (!block) throw new Error('无法安全修改此表格。');
    lines.splice(
      block.caption?.index ?? block.end + 1,
      block.caption ? 1 : 0,
      ': ' + caption.trim() + ' {#' + target.key + '}',
    );
    chapters[index] = { ...chapter, text: lines.join('\n') };
  }
  return { ...paper, chapters };
}

export function renameEquation(paper: Paper, target: Target, key: string): Paper {
  if (target.kind !== 'equation') throw new Error('请选择独立公式。');
  if (key === target.key) return paper;
  if (!/^eq-[A-Za-z][A-Za-z0-9_-]*$/.test(key))
    throw new Error('公式引用名请以英文字母开头，后面可用字母、数字、下划线或连字符。');
  const state = inspect(paper);
  ensureFreeKey(state, key, target.key);
  const chapters = paper.chapters.slice();
  const index = chapters.findIndex((c) => c.id === target.chapterId);
  const current = state.entries[index]?.body?.targets.find((t) => t.kind === 'equation' && t.key === target.key);
  if (!current?.line) throw new Error('找不到要修改的公式。');
  const chapter = chapters[index];
  const lines = chapter.text.split('\n');
  let i = current.line - 1;
  if (!lines[i].trimStart().startsWith('$$')) throw new Error('无法安全修改此自定义公式。');
  if (!lines[i].trimStart().slice(2).includes('$$')) while (++i < lines.length && !lines[i].includes('$$')) {}
  if (i >= lines.length) throw new Error('公式需要以 $$ 结束。');
  lines[i] = lines[i].replace(labeled, '').trimEnd() + ' {#' + key + '}';
  chapters[index] = { ...chapter, text: lines.join('\n') };
  return rewriteReferences({ ...paper, chapters }, target.key, key);
}

export function writePaper(paper: Paper): { files: Files; issues: Issue[]; references: Target[] } {
  const { source } = paper as NativePaper;
  if (!source) throw new Error('缺少论文原文件，请重新打开论文。');
  const { issues, entries, used, targets: references, tables } = inspect(paper);
  const files = { ...source.files };
  const edits = new Map<string, Edit[]>();
  if (!String(paper.info.title ?? '').trim())
    issues.push({ severity: 'error', message: '请填写中文题目。', path: 'index.typ' });
  if (paper.chapters.filter((c) => c.kind === 'appendix').length > 26) {
    issues.push({ severity: 'error', message: '附录最多可有 26 份。' });
  }
  if (!paper.chapters.length || new Set(paper.chapters.map((c) => c.id)).size !== paper.chapters.length) {
    issues.push({ severity: 'error', message: '论文大纲不能留空或重复加入同一章。' });
  }
  for (const { original } of source.sections) {
    if (paper.chapters.some((c) => c.id === original.id)) continue;
    if (original.readonly || !['body', 'appendix'].includes(original.kind)) {
      issues.push({ severity: 'error', message: '无法删除受保护的章节「' + original.title + '」。' });
    } else delete files[original.path];
  }
  for (const { chapter, section, body, expandedText } of entries) {
    const { path, title } = chapter;
    const text = expandedText ?? chapter.text;
    if (
      (chapter.detached && chapter.kind !== 'body') ||
      (section && section.original.kind !== chapter.kind) ||
      (section?.original.readonly && !!section.original.detached !== !!chapter.detached)
    ) {
      issues.push({
        severity: 'error',
        chapterId: chapter.id,
        message: '无法移动受保护的章节「' + title + '」。',
      });
      continue;
    }
    const output = body?.serialize(used);
    if (!section) {
      if (Object.hasOwn(files, path) || !/^article\/[\w-]+\.typ$/.test(path)) {
        issues.push({ severity: 'error', message: '新建的章节文件与现有文件冲突。' });
      } else files[path] = chapterFile(chapter, output!.native, body?.imports);
      continue;
    }
    const original = section.original;
    if (
      original.detached &&
      !chapter.detached &&
      path === original.path &&
      files[path].startsWith(chapterComment)
    ) {
      edits.set(path, [{ from: 0, to: files[path].indexOf('\n') + 1, text: '' }]);
    }
    const addTitleLabel = chapter.kind === 'body' && !section.key && used.has(bodyLabel(path));
    if (
      text === original.text &&
      title === original.title &&
      path === original.path &&
      !addTitleLabel &&
      !output?.addedLabel
    )
      continue;
    if (
      !body ||
      !output ||
      original.readonly ||
      path !== original.path ||
      (title !== original.title && !section.title)
    ) {
      issues.push({
        severity: 'error',
        chapterId: chapter.id,
        message: '此章节包含自定义模板内容，已保留原文件。',
      });
      continue;
    }
    const changes = edits.get(path) ?? [];
    if ((title !== original.title || addTitleLabel) && section.title)
      changes.push({
        ...section.title,
        text: escapeText(title) + (addTitleLabel ? ' <' + bodyLabel(path) + '>' : ''),
      });
    if (text !== original.text || output.addedLabel) {
      const separator = chapter.kind === 'body' && files[path][section.content.from - 1] !== '\n' ? '\n\n' : '';
      changes.push({ ...section.content, text: separator + output.native });
      const header = changes.find((e) => e.from === 0);
      const existingImports = [
        ...((header?.text ?? '') + files[path]).matchAll(/^#import\s+"[^"]*\.zufe\/lib\.typ":\s*([^\n]+)/gm),
      ].flatMap((m) => m[1].split(/,\s*/).map((s) => s.trim()));
      const missing = [...body.imports].filter((name) => !existingImports.includes(name));
      if (missing.length && !existingImports.includes('*')) {
        const prefix = '../'.repeat(path.split('/').length - 1);
        const statement = '#import "' + prefix + '.zufe/lib.typ": ' + missing.join(', ') + '\n\n';
        // A legacy chapter can gain its first table while its draft marker is being added or removed.
        if (!header) changes.push({ from: 0, to: 0, text: statement });
        else if (!header.text.includes(statement)) header.text += statement;
      }
    }
    edits.set(path, changes);
  }
  for (const [path, changes] of edits) files[path] = applyEdits(files[path], changes);
  // Inserting a new helper import can change the identifying header of an
  // existing draft. Verify the finished file before removing its #include.
  for (const { path, detached } of paper.chapters) {
    if (detached && files[path] && !recognizedBody(path, files[path])) {
      files[path] = chapterComment + newline(files[path]) + files[path];
    }
  }
  files['index.typ'] = editIndex(source, paper, issues);
  if (paper.bib !== (files['references.bib'] ?? '')) files['references.bib'] = paper.bib;
  persistTables(
    files,
    { ...paper, tables },
    source.catalog,
    entries.flatMap((e) => e.tableUses ?? []),
    issues,
  );
  // Never hand off a partial conversion, even if a caller ignores diagnostics.
  return { files: issues.some((i) => i.severity === 'error') ? { ...source.files } : files, issues, references };
}

/** Translate a compiler's one-based native line to the visible editor, including shared files. */
export function mapNativeIssue(paper: Paper, issue: Issue, files?: Files): Issue {
  if (!issue.path || issue.chapterId) return issue;
  const normalized = issue.path.replaceAll('\\', '/');
  const path = paper.chapters.find((c) => normalized === c.path || normalized.endsWith('/' + c.path))?.path;
  if (!path) return issue;
  const raw = (files ?? writePaper(paper).files)[path];
  if (!raw) return issue;
  const at = issue.line ?? 1;
  const candidates = readSections(path, raw).map((section) => {
    const start = raw.slice(0, section.content.from).split('\n').length;
    const end = start + part(raw, section.content).split('\n').length - 1;
    return { start, distance: Math.max(start - at, at - end, 0), id: section.original.id };
  });
  const closest = candidates.sort((a, b) => a.distance - b.distance)[0];
  const chapter = paper.chapters.find((c) => c.id === closest?.id);
  if (!chapter) return issue;
  const offset = Math.max(0, at - closest.start);
  const original = (paper as NativePaper).source?.sections.find((s) => s.original.id === chapter.id);
  const expanded = expandTables(expandImages(chapter, gallery(paper)), paper.tables ?? [], new Set());
  const mapping = chapter.readonly
    ? []
    : fromMarkdown(expanded.chapter, original?.blocks).editorLines.map((n) => expanded.map[n - 1] ?? n);
  const line = mapping[offset] ?? Math.min(offset + 1, chapter.text.split('\n').length);
  return { ...issue, path, chapterId: chapter.id, line };
}
