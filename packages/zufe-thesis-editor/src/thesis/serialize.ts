import { serializeBibTeX } from './bibliography';
import { plainText, safeAssetPath, type NodeJSON, type Project, type Section } from './model';
import { buildRegistry, findBrokenReferences, objectLabel, sectionAvailable, type Target } from './references';
import { SourceTracker } from './source-map';

export interface GenerateOptions { preview?: boolean; anonymous?: boolean; }
export function quoteTypst(value: string): string {
  return '"' + value.replace(/[\\"\x00-\x1f\u2028\u2029]/g, char => {
    if (char === '\\' || char === '"') return '\\' + char;
    if (char === '\n') return '\\n';
    if (char === '\r') return '\\r';
    if (char === '\t') return '\\t';
    return `\\u{${char.charCodeAt(0).toString(16)}}`;
  }) + '"';
}
export function escapeTypst(value: string): string {
  return value.replace(/([\\#$*_`<>@~[\]=+/-])/g, '\\$1').replace(/^(\s*\d+)\.(?=\s|$)/gm, '$1\\.');
}
function color(value: unknown): string | undefined {
  return typeof value === 'string' && /^#[\da-f]{3}([\da-f]{3})?([\da-f]{2})?$/i.test(value) ? `rgb(${quoteTypst(value)})` : undefined;
}
function formatted(node: NodeJSON, context: Context): string {
  let offset = 0;
  let result = context.tracker ? context.tracker.text(node, char => {
    const index = offset; offset += char.length;
    const numbered = char === '.' && /^\s*\d+$/.test((node.text ?? '').slice(0, index)) && /^(?:\s|$)/.test((node.text ?? '').slice(index + 1));
    return numbered ? '\\.' : escapeTypst(char);
  }) : escapeTypst(node.text ?? '');
  for (const mark of node.marks ?? []) {
    switch (mark.type) {
      case 'code': result = `#raw(${context.tracker ? '"' + context.tracker.text(node, char => quoteTypst(char).slice(1, -1)) + '"' : quoteTypst(node.text ?? '')})`; break;
      case 'bold': result = `#strong[${result}]`; break;
      case 'italic': result = `#emph[${result}]`; break;
      case 'strike': result = `#strike[${result}]`; break;
      case 'underline': result = `#underline[${result}]`; break;
      case 'link': {
        const href = String(mark.attrs?.href ?? '');
        if (/^(https?:|mailto:)/i.test(href)) result = `#link(${quoteTypst(href)})[${result}]`;
        break;
      }
      case 'textStyle': { const fill = color(mark.attrs?.color); if (fill) result = `#text(fill: ${fill})[${result}]`; break; }
      case 'highlight': { const fill = color(mark.attrs?.color); result = `#highlight${fill ? `(fill: ${fill})` : ''}[${result}]`; break; }
    }
  }
  return result;
}
interface Context { preview: boolean; targets: Map<string, Target>; tracker?: SourceTracker }
function missing(message: string, context: Context): string {
  if (!context.preview) throw new Error(message);
  return `#text(fill: red)[${escapeTypst(`［${message}］`)}]`;
}
function math(node: NodeJSON, context: Context, block: boolean): string {
  const src = String(node.attrs?.src ?? '').trim();
  if (!src) return missing('请填写公式', context);
  if (src.includes('$')) return missing('公式中无需输入 $ 分隔符', context);
  return block ? `$ ${src} $` : `$${src}$`;
}
function inline(node: NodeJSON, context: Context): string {
  return (node.content ?? []).map(child => {
    if (child.type === 'text') return formatted(child, context);
    const tracked = (source: string) => context.tracker?.token(child, source) ?? source;
    if (child.type === 'hardBreak') return tracked(' \\ ');
    if (child.type === 'mathInline') return tracked(math(child, context, false));
    if (child.type === 'footnote') return tracked(`#footnote[${escapeTypst(String(child.attrs?.content ?? ''))}]`);
    if (child.type === 'reference') {
      const target = context.targets.get(String(child.attrs?.target ?? ''));
      if (!target?.available) return missing(target ? '引用目标未包含在本稿中' : '引用目标已不存在', context);
      return tracked(`#ref(label(${quoteTypst(target.label)}))`);
    }
    return inline(child, context);
  }).join('');
}
function attr(node: NodeJSON, name: string): string { return String(node.attrs?.[name] ?? ''); }
function noteBody(body: string, node: NodeJSON): string {
  const note = attr(node, 'note');
  return note ? `block[\n#${body}\n\n#text(size: 10.5pt)[注：${escapeTypst(note)}]\n]` : body;
}

/** Map ProseMirror's row-major cells to an explicit non-overlapping grid. */
export function tableGrid(node: NodeJSON): { x: number; y: number; colspan: number; rowspan: number; node: NodeJSON }[] {
  const rows = node.content ?? [];
  if (!rows.length) throw new Error('表格至少需要一行');
  const occupied = new Set<string>();
  const result: { x: number; y: number; colspan: number; rowspan: number; node: NodeJSON }[] = [];
  for (const [y, row] of rows.entries()) {
    let x = 0;
    for (const cell of row.content ?? []) {
      while (occupied.has(`${x}:${y}`)) x++;
      const colspan = Number(cell.attrs?.colspan ?? 1), rowspan = Number(cell.attrs?.rowspan ?? 1);
      if (!Number.isInteger(colspan) || colspan < 1 || !Number.isInteger(rowspan) || rowspan < 1 || rowspan + y > rows.length) throw new Error('合并单元格跨度无效');
      for (let cy = y; cy < y + rowspan; cy++) for (let cx = x; cx < x + colspan; cx++) {
        const position = `${cx}:${cy}`;
        if (occupied.has(position)) throw new Error('合并单元格重叠');
        occupied.add(position);
      }
      result.push({ x, y, colspan, rowspan, node: cell }); x += colspan;
    }
  }
  const width = Math.max(...result.map(cell => cell.x + cell.colspan), 0);
  if (!width || occupied.size !== width * rows.length) throw new Error('表格行列不完整');
  return result;
}
function table(node: NodeJSON, context: Context): string {
  const cells = tableGrid(node);
  const count = Math.max(...cells.map(cell => cell.x + cell.colspan));
  const widths = Array.from({ length: count }, () => 1);
  for (const cell of cells) {
    const values = cell.node.attrs?.colwidth;
    if (Array.isArray(values)) values.forEach((value, i) => { if (typeof value === 'number' && value > 0) widths[cell.x + i] = value; });
  }
  const headerRows = Number(node.attrs?.headerRows ?? (node.content?.[0]?.content?.every(cell => cell.type === 'tableHeader') ? 1 : 0));
  if (!Number.isInteger(headerRows) || headerRows < 0 || headerRows > (node.content?.length ?? 0)) throw new Error('表头行数无效');
  if (cells.some(cell => cell.y < headerRows && cell.y + cell.rowspan > headerRows)) throw new Error('合并不能跨越表头与正文边界');
  const columns = `(${widths.map(width => `${width}fr`).join(', ')},)`;
  const values = cells.map(cell => {
    const align = String(cell.node.attrs?.align ?? 'left');
    if (!['left', 'center', 'right'].includes(align)) throw new Error('单元格对齐方式无效');
    return `(x: ${cell.x}, y: ${cell.y}, colspan: ${cell.colspan}, rowspan: ${cell.rowspan}, align: ${align}, body: [${serializeChildren(cell.node, context)}])`;
  });
  const body = `desktop-table(columns: ${columns}, header-rows: ${headerRows}, cells: (\n${values.join(',\n')},\n))`;
  return `#figure(${noteBody(body, node)}, kind: table, caption: [${escapeTypst(attr(node, 'caption'))}])`;
}
function serializeChildren(node: NodeJSON, context: Context): string {
  return (node.content ?? []).map(child => serializeNode(child, context)).join('\n\n');
}
function serializeList(node: NodeJSON, context: Context): string {
  const ordered = node.type === 'orderedList';
  const items = (node.content ?? []).map(item => `[${serializeChildren(item, context)}]`);
  const start = Number(node.attrs?.start ?? 1);
  return ordered ? `#enum(start: ${Number.isInteger(start) && start > 0 ? start : 1}, ${items.join(', ')})` : `#list(${items.join(', ')})`;
}
function serializeNode(node: NodeJSON, context: Context): string {
  let result: string;
  switch (node.type) {
    case 'paragraph': result = inline(node, context); break;
    case 'heading': {
      const level = Number(node.attrs?.level ?? 1);
      if (!Number.isInteger(level) || level < 1 || level > 3) throw new Error('标题级别必须是 1、2 或 3');
      result = `#heading(level: ${level})[${inline(node, context)}]`; break;
    }
    case 'image': {
      const path = attr(node, 'path') || attr(node, 'src');
      if (!safeAssetPath(path)) return missing('图片资源缺失', context);
      const width = Number(node.attrs?.width ?? 80);
      const body = `image(${quoteTypst('/' + path)}, width: ${Math.max(5, Math.min(100, Number.isFinite(width) ? width : 80))}%)`;
      result = `#figure(${noteBody(body, node)}, kind: image, caption: [${escapeTypst(attr(node, 'caption') || attr(node, 'alt'))}])`; break;
    }
    case 'table': {
      try { result = table(node, context); }
      catch (error) {
        if (!context.preview) throw error;
        // A temporarily invalid merged table must not prevent saving its JSON.
        // Keep a numbered figure so references elsewhere still compile in drafts.
        const message = error instanceof Error ? error.message : String(error);
        result = `#figure(block[${missing(`表格待修复：${message}`, context)}], kind: table, caption: [${escapeTypst(attr(node, 'caption'))}])`;
      }
      break;
    }
    case 'mathBlock': result = math(node, context, true); break;
    case 'codeListing': {
      const language = attr(node, 'language') || 'text';
      result = `#code-listing(${quoteTypst(plainText(node))}, lang: ${quoteTypst(language)}${attr(node, 'caption') ? `, caption: [${escapeTypst(attr(node, 'caption'))}]` : ''})`; break;
    }
    case 'codeBlock': throw new Error('论文不支持执行原始 Typst 代码，请使用代码块');
    case 'blockquote': result = `#quote(block: true)[${serializeChildren(node, context)}]`; break;
    case 'bulletList': case 'orderedList': result = serializeList(node, context); break;
    case 'horizontalRule': result = '#line(length: 100%)'; break;
    case 'pageBreak': result = '#pagebreak()'; break;
    case 'text': result = formatted(node, context); break;
    case 'doc': case 'tableCell': case 'tableHeader': case 'listItem': result = serializeChildren(node, context); break;
    default: throw new Error(`不支持的论文内容块：${node.type}`);
  }
  const label = objectLabel(node);
  if (label && !(node.type === 'codeListing' && !attr(node, 'caption'))) result += ` <${label}>`;
  return ['image', 'mathBlock', 'codeListing', 'horizontalRule', 'pageBreak'].includes(node.type) ? context.tracker?.token(node, result) ?? result : result;
}

function sectionSource(section: Section, context: Context): string {
  const parts = (section.content.content ?? []).map(node => {
    const value = serializeNode(node, context);
    const id = attr(node, 'id');
    // Empty editable paragraphs still need nonprinting page hit regions.
    if (!value.trim()) return id ? `#desktop-block(${quoteTypst(id)})[]` : '';
    return id ? `#desktop-block(${quoteTypst(id)})[${value}]` : value;
  });
  const content = parts.join('\n\n');
  const functions: Partial<Record<Section['kind'], string>> = {
    'abstract-cn': 'abstract-cn', 'abstract-en': 'abstract-en', conclusion: 'thesis-conclusion', appendix: 'thesis-appendix', acknowledgements: 'acknowledgements',
  };
  const fn = functions[section.kind];
  const title = section.kind === 'appendix' ? `(title: [${escapeTypst(section.title)}])` : '';
  const body = fn ? `#${fn}${title}[\n${content}\n]` : content;
  return '#import "../.zufe/lib.typ": *\n#import "../.zufe/desktop.typ": desktop-table, desktop-block\n\n' + body + '\n';
}

/** Preview permits visible missing-value markers. Export validates before serialization. */
export function generateProject(project: Project, options: GenerateOptions = {}, tracker?: SourceTracker): Record<string, string> {
  const preview = options.preview ?? true;
  const anonymous = options.anonymous ?? false;
  if (!preview && !project.info.title.trim()) throw new Error('导出前请填写论文题目');
  if (!preview && findBrokenReferences(project, anonymous).length) throw new Error('请修复失效引用后再导出');
  const targets = new Map<string, Target>();
  buildRegistry(project, anonymous).forEach(target => { targets.set(target.id, target); targets.set(target.label, target); });
  const context: Context = { preview, targets, tracker };
  const info = project.info;
  const fields: Record<string, unknown> = {
    title: info.title || '未填写题目', 'title-en': info.titleEn, author: info.author,
    degree: info.degree, 'report-style': info.degree === 'bachelor' ? info.reportStyle : 0,
    anonymous: false, provenance: true,
    department: info.department, major: info.major, 'student-id': info.studentId, supervisor: info.supervisor, class: info.class,
    date: info.date, 'date-cn': info.dateCn, 'date-en': info.dateEn,
    'subtitle-enabled': info.subtitleEnabled, subtitle: info.subtitle, 'subtitle-en': info.subtitleEn,
    'keywords-cn': info.keywordsCn, 'keywords-en': info.keywordsEn,
  };
  const encode = (value: unknown): string => typeof value === 'string' ? quoteTypst(value)
    : Array.isArray(value) ? `(${value.map(item => quoteTypst(String(item))).join(', ')}${value.length ? ',' : ''})` : String(value);
  const coverKeys = new Set(['title', 'subtitle', 'author', 'student-id', 'supervisor', 'department', 'major', 'class', 'date-cn']);
  const lines = Object.entries(fields).map(([key, value]) => {
    if (tracker && (key === 'keywords-cn' || key === 'keywords-en') && Array.isArray(value)) {
      let offset = 0;
      const separator = key === 'keywords-cn' ? '；' : '; ';
      const items = value.map(item => {
        const text = String(item);
        const rendered = '"' + tracker.field(key, text, char => quoteTypst(char).slice(1, -1), offset) + '"';
        offset += text.length + separator.length;
        return rendered;
      });
      return `    ${key}: (${items.join(', ')}${items.length ? ',' : ''}),`;
    }
    const rendered = tracker && coverKeys.has(key) && typeof value === 'string' && !(key === 'title' && !info.title)
      ? '"' + tracker.field(key === 'date-cn' ? 'date' : key, value, char => quoteTypst(char).slice(1, -1)) + '"'
      : encode(value);
    return `    ${key}: ${rendered},`;
  }).join('\n');
  const files: Record<string, string> = {};
  const included: string[] = [];
  // Special parts are arranged by the template; body and appendices retain user order.
  for (const section of project.sections) {
    if (!sectionAvailable(project, section.kind, section.enabled, anonymous)) continue;
    const filename = `chapters/${section.id}.typ`;
    files[filename] = sectionSource(section, context);
    included.push(`#include ${quoteTypst(filename)}`);
  }
  files['references.bib'] = serializeBibTeX(project.bibliography);
  files['main.typ'] = [
    '// Generated by ZUFE Thesis Desktop. Editable data lives in .thesis/document.json.',
    '#import ".zufe/lib.typ": thesis',
    '#show: thesis.with(', `  info: (\n${lines}\n  ),`,
    `  references: ${project.bibliography.length ? 'read("references.bib", encoding: none)' : 'none'},`,
    ')', '', ...included, '',
  ].join('\n');
  return files;
}

export function generateMappedProject(project: Project, options: GenerateOptions = {}) {
  const tracker = new SourceTracker(project);
  return tracker.finish(generateProject(project, options, tracker));
}
