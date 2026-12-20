import type { Chapter, Files, Info, Issue, Paper, Target } from './protocol';
import { bibTargets } from './bibliography';
import {
  chapterSlug,
  escapeText,
  explicitKeys,
  fromMarkdown,
  literal,
  notePrefix,
  type OriginalBlock,
  type Reference,
} from './markdown';
import {
  applyEdits,
  children,
  named,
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

export { mergeBib, deleteBib } from './bibliography';
export { newKey } from './markdown';
export { codeBlocks, type CodeBlock } from './code-blocks';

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

function readIndex(files: Files): Source {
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
    if (!Object.hasOwn(files, path)) throw new Error('找不到章节文件 ' + path + '。请检查论文文件夹是否完整。');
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

export function readPaper(files: Files): Paper {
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
  const paper: NativePaper = {
    source,
    info: structuredClone(source.info),
    chapters: source.sections.map((section) => ({ ...section.original })),
    bib: files['references.bib'] ?? '',
  };
  return paper;
}

function editIndex(source: Source, paper: Paper, issues: Issue[]): string {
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

function inspect(paper: NativePaper) {
  const issues: Issue[] = [];
  const targets = bibTargets(paper.bib, issues);
  const references: Reference[] = [];
  const sections = new Map(paper.source?.sections.map((section) => [section.original.id, section]));
  const visible = new Set(visibleChapters(paper).map((c) => c.id));
  // A bibliography key such as 张三2025 can appear directly before Chinese prose.
  const unicodeKeys = [
    ...targets.map((t) => t.key),
    ...paper.chapters.flatMap((c) => explicitKeys(c.text)),
    ...Array.from(sections.values()).flatMap((s) => (s.key ? [s.key] : [])),
  ]
    .filter((key) => /[^\x00-\x7f]/.test(key))
    .sort((a, b) => b.length - a.length);
  const entries = paper.chapters.map((chapter) => {
    const { id: chapterId, path, title } = chapter;
    const section = sections.get(chapterId);
    const key = section?.key ?? (chapter.kind === 'body' && !chapter.readonly ? bodyLabel(path) : undefined);
    if (key && visible.has(chapterId)) targets.push({ kind: 'section', title, key, chapterId, line: 1 });
    if (section?.original.readonly) {
      if (!visible.has(chapterId)) return { chapter, section };
      for (const node of parse(part(paper.source?.files[path] ?? '', section.content)).getChildren('Label')) {
        const raw = part(paper.source!.files[path], section.content);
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
    const body = fromMarkdown(chapter, section?.blocks, unicodeKeys);
    if (visible.has(chapterId)) {
      targets.push(...body.targets);
      references.push(...body.references);
    }
    issues.push(...body.issues);
    return { chapter, section, body };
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
    if (!known.has(key))
      issues.push({
        message: '找不到 @' + key + '，请检查引用名称或补充文献。',
        severity: 'error',
        chapterId,
        line,
      });
  }
  return { targets, issues, entries, used: new Set(references.map((r) => r.key)) };
}

export function targets(paper: Paper): Target[] {
  return inspect(paper).targets;
}

export function writePaper(paper: Paper): { files: Files; issues: Issue[] } {
  const { source } = paper as NativePaper;
  if (!source) throw new Error('缺少论文原文件，请重新打开论文。');
  const { issues, entries, used } = inspect(paper);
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
  for (const { chapter, section, body } of entries) {
    const { path, title, text } = chapter;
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
  // Never hand off a partial conversion, even if a caller ignores diagnostics.
  return { files: issues.some((i) => i.severity === 'error') ? { ...source.files } : files, issues };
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
  const source = (paper as NativePaper).source;
  const original = source?.sections.find((s) => s.original.id === chapter.id);
  const offset = Math.max(0, at - closest.start);
  const mapping = chapter.readonly ? [] : fromMarkdown(chapter, original?.blocks).editorLines;
  const line = mapping[offset] ?? Math.min(offset + 1, chapter.text.split('\n').length);
  return { ...issue, path, chapterId: chapter.id, line };
}
