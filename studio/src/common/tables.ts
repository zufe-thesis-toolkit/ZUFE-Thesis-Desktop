import { checkedCells, mapLabels } from './table-layout';
import { captionAt } from './code-blocks';
import { proseLines, replaceReferences } from './images';
import type { CellAlignment, Chapter, Files, Issue, Paper, TableUse, TableData, ThesisTable } from './protocol';

export const tableCatalogPath = 'assets/zufe-tables.json';
const format = 'zufe-tables-v1';
type Bindings = Record<string, string>;
export interface TableCatalog {
  tables: ThesisTable[];
  bindings: Bindings;
  implicit?: Bindings;
  inserted: string[];
  invalid?: boolean;
}

export function checkedTable(table: ThesisTable, originalKey?: string): ThesisTable {
  if (!table || typeof table.name !== 'string' || !table.name.trim() || /[\r\n]/.test(table.name))
    throw new Error('请填写单行表格名称。');
  if (
    typeof table.key !== 'string' ||
    (table.key !== originalKey && !/^tbl-[A-Za-z][A-Za-z0-9_-]*$/.test(table.key))
  )
    throw new Error('表格引用名请以英文字母开头，后面可用字母、数字、下划线或连字符。');
  validateRows(table.rows);
  const { alignment, rows } = table;
  const cells = checkedCells(table);
  if (
    alignment !== undefined &&
    (!Array.isArray(alignment) ||
      alignment.length !== rows.length ||
      alignment.some(
        (row, i) => !Array.isArray(row) || row.length !== rows[i].length || row.some((a) => !isAlignment(a)),
      ))
  )
    throw new Error('表格对齐方式与单元格不一致。');
  return {
    key: table.key,
    name: table.name.trim(),
    rows: rows.map((row) => row.slice()),
    ...(cells && { cells }),
    ...(alignment?.some((row) => row.some((a) => a !== 'left')) && {
      alignment: alignment.map((row) => row.slice()),
    }),
  };
}

export const isAlignment = (value: string): value is CellAlignment =>
  value === 'left' || value === 'center' || value === 'right';
const code = { left: 'l', center: 'c', right: 'r' };
const sameColumns = (grid: CellAlignment[][]) => grid.every((row) => row.every((a, j) => a === grid[0][j]));

// Column-wide settings map directly to Markdown separators. Only the private
// expanded representation needs a marker for individual cell overrides. It
// keeps the same line count, and never reaches the editor or the Typst source.
export function alignmentLine(width: number, grid?: CellAlignment[][]) {
  const rule = Array.from({ length: width }, (_, i) => {
    const align = grid?.[0][i];
    return align === 'center' ? ':---:' : align === 'right' ? '---:' : '---';
  });
  let line = '| ' + rule.join(' | ') + ' |';
  if (grid && !sameColumns(grid))
    line += ' <!--zufe-align:' + grid.map((row) => row.map((a) => code[a]).join('')).join(',') + '-->';
  return line;
}

export function typstAlignment(grid?: CellAlignment[][]) {
  if (!grid) return '';
  const tuple = (row: string[]) => '(' + row.join(', ') + ',)';
  return (
    ', align: ' + (sameColumns(grid) ? tuple(grid[0]) : '(x, y) => ' + tuple(grid.map(tuple)) + '.at(y).at(x)')
  );
}

/** Recognize only our own indexed tuple and the template's native column
 * values. Unknown functions and expressions stay in a raw Typst block. */
export function nativeAlignment(value: string, width: number, height: number): CellAlignment[][] | undefined {
  const compact = value.replace(/\s/g, '');
  if (!compact) return;
  const indexed = /^\(x,y\)=>\(\(((?:left|center|right|[,()])+)\),\)\.at\(y\)\.at\(x\)$/.exec(compact);
  if (indexed) {
    const grid = indexed[1].split('),(').map((row) => row.replace(/,$/, '').split(','));
    if (grid.length === height && grid.every((row) => row.length === width && row.every(isAlignment)))
      return grid as CellAlignment[][];
  } else {
    const values = compact
      .replace(/^\((.*)\)$/, '$1')
      .replace(/,$/, '')
      .split(',');
    if (values.every(isAlignment))
      return Array.from({ length: height }, () =>
        Array.from({ length: width }, (_, i) => values[i % values.length]),
      );
  }
  throw new Error('保留自定义表格的原始排版。');
}

function validateRows(rows: string[][]) {
  if (!Array.isArray(rows) || rows.length < 2) throw new Error('表格至少需要一行表头和一行数据。');
  const width = rows[0]?.length;
  if (!width) throw new Error('请填写至少一列表格数据。');
  for (const [i, row] of rows.entries()) {
    if (!Array.isArray(row) || row.length !== width)
      throw new Error('表格第 ' + (i + 1) + ' 行与表头列数不一致。');
    if (row.some((cell) => typeof cell !== 'string' || /[\r\n]/.test(cell)))
      throw new Error('表格第 ' + (i + 1) + ' 行含有换行，请将单元格内容整理为一行。');
  }
}

export function splitCells(row: string): string[] {
  return row
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, '|'));
}

const separator = /^\s*\|?\s*:?-+:?\s*\|/;
export function markdownTable(lines: string[], start: number) {
  if (!lines[start]?.includes('|') || !separator.test(lines[start + 1] ?? '')) return;
  const rows = [splitCells(lines[start])];
  const layout = /\s*<!--zufe-cells:(\S+)-->$/.exec(lines[start + 1]);
  const ruleLine = lines[start + 1].slice(0, layout?.index);
  const marker = /\s*<!--zufe-align:([lcr,]+)-->$/.exec(ruleLine);
  const rules = splitCells(ruleLine.slice(0, marker?.index));
  let end = start + 1;
  while (lines[end + 1]?.includes('|') && !/^:\s/.test(lines[end + 1])) rows.push(splitCells(lines[++end]));
  const caption =
    captionAt(lines, end + 1) ??
    (/^:\s*$/.test(lines[end + 1] ?? '') ? { index: end + 1, title: '', key: undefined } : undefined);
  if (caption) end = caption.index;
  const columns = rules.map((rule): CellAlignment =>
    rule.endsWith(':') ? (rule.startsWith(':') ? 'center' : 'right') : 'left',
  );
  const matrix = marker?.[1]
    .split(',')
    .map((row) => Array.from(row, (c): CellAlignment => (c === 'r' ? 'right' : c === 'c' ? 'center' : 'left')));
  const valid =
    rules.every((s) => /^:?-+:?$/.test(s)) &&
    rows.every((row) => row.length === rules.length) &&
    (!matrix || (matrix.length === rows.length && matrix.every((row) => row.length === rules.length)));
  const alignment = valid
    ? (matrix ?? (columns.some((a) => a !== 'left') ? rows.map(() => columns.slice()) : undefined))
    : undefined;
  let cells: TableData['cells'];
  if (valid && layout) {
    try {
      cells = checkedCells({ rows, cells: JSON.parse(decodeURIComponent(layout[1])) });
    } catch {
      return { rows, rules, valid: false, caption, end, alignment };
    }
  }
  return { rows, rules, valid, caption, end, alignment, cells };
}

/** Accept the standard spreadsheet clipboard format, CSV or a Markdown table. */
export function parseTableRows(text: string): string[][] {
  const source = text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/^\n+|\n+$/g, '');
  const lines = source.split('\n');
  const markdown = markdownTable(lines, 0);
  if (markdown) {
    if (!markdown.valid || markdown.end !== lines.length - 1)
      throw new Error('Markdown 表格的列数或分隔行有误，请检查表格。');
    validateRows(markdown.rows);
    return markdown.rows;
  }
  const delimiter = source.includes('\t') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false;
  for (let i = 0; i <= source.length; i++) {
    const c = source[i] ?? '\n';
    if (quoted) {
      if (c === '"' && source[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === delimiter || c === '\n') {
      row.push(cell);
      cell = '';
      if (c === '\n') {
        rows.push(row);
        row = [];
      }
    } else cell += c;
  }
  if (quoted) throw new Error('表格中有未闭合的引号。');
  validateRows(rows);
  return rows;
}

export function readCatalog(files: Files): TableCatalog {
  const empty: TableCatalog = { tables: [], bindings: {}, inserted: [] };
  if (!Object.hasOwn(files, tableCatalogPath)) return empty;
  try {
    const saved = JSON.parse(files[tableCatalogPath]);
    if (saved?.format !== format || !Array.isArray(saved.tables)) throw new Error();
    const tables: ThesisTable[] = saved.tables.map((table: ThesisTable) => checkedTable(table, table.key));
    const keys = new Set(tables.map((t) => t.key));
    if (keys.size !== tables.length || tables.some((t) => !/^tbl-[\p{L}\p{N}_.:-]+$/u.test(t.key)))
      throw new Error();
    const bindings: Bindings = {};
    for (const [id, key] of Object.entries(saved.bindings ?? {})) {
      if (!/^tbl-[\p{L}\p{N}_.:-]+$/u.test(id) || typeof key !== 'string' || !keys.has(key)) throw new Error();
      bindings[id] = key;
    }
    const implicit: Bindings = {};
    for (const [id, key] of Object.entries(saved.implicit ?? {})) {
      if (!/^tbl-[a-z0-9-]+$/.test(id) || typeof key !== 'string' || !keys.has(key)) throw new Error();
      implicit[id] = key;
    }
    return { tables, bindings, implicit: saved.implicit ? implicit : undefined, inserted: [] };
  } catch {
    return { ...empty, invalid: true };
  }
}

export function tableMarkdown({ rows, alignment, cells }: TableData, title: string, key?: string) {
  const line = (row: string[]) => '| ' + row.map((cell) => cell.replace(/\|/g, '\\|')).join(' | ') + ' |';
  return [
    line(rows[0]),
    alignmentLine(rows[0].length, alignment) +
      (cells?.length ? ' <!--zufe-cells:' + encodeURIComponent(JSON.stringify(cells)) + '-->' : ''),
    ...rows.slice(1).map(line),
    ': ' + title + (key ? ' {#' + key + '}' : ''),
  ].join('\n');
}

/** Fold only simple template-generated tables. Custom Typst and fenced
 * examples never reach this branch. Native spelling stays in the section. */
export function projectTables(
  chapter: Chapter,
  catalog: TableCatalog,
  automatic: (identity: string, original: string) => string,
): Chapter {
  if (chapter.readonly || !chapter.text.includes('|')) return chapter;
  const lines = chapter.text.split('\n');
  const uses: TableUse[] = [];
  const out: string[] = [];
  let from = 0;
  proseLines(lines, (row, i) => {
    if (i < from || !row.includes('|')) return;
    const table = markdownTable(lines, i);
    if (!table?.valid || table.rows.length < 2 || !table.caption) return;
    const { caption, rules, rows, end, alignment, cells } = table;
    const key = caption.key;
    if (key && !key.startsWith('tbl-')) return;
    const original = lines.slice(i, end + 1).join('\n');
    const id = key ?? automatic(caption.title || JSON.stringify(rows), original);
    let tableKey = key ? (catalog.bindings[id] ?? id) : id;
    let definition = catalog.tables.find((t) => t.key === tableKey);
    if (
      definition &&
      catalog.inserted.includes(tableKey) &&
      (JSON.stringify(definition.rows) !== JSON.stringify(rows) ||
        JSON.stringify(definition.cells) !== JSON.stringify(cells) ||
        JSON.stringify(definition.alignment) !== JSON.stringify(alignment))
    ) {
      // An external edit split a previously shared table. Keep both versions.
      if (tableKey === id || catalog.tables.some((t) => t.key === id)) return;
      tableKey = id;
      definition = undefined;
    }
    if (!definition) {
      definition = {
        key: tableKey,
        name: caption.title || '表格 ' + (catalog.tables.length + 1),
        rows,
        ...(cells && { cells }),
        ...(alignment && { alignment }),
      };
      catalog.tables.push(definition);
    } else if (!catalog.inserted.includes(tableKey)) {
      definition.rows = rows;
      if (cells) definition.cells = cells;
      else delete definition.cells;
      if (alignment) definition.alignment = alignment;
      else delete definition.alignment;
    }
    catalog.inserted.push(tableKey);
    out.push(...lines.slice(from, i), '{@' + tableKey + '}');
    uses.push({
      line: out.length,
      tableKey,
      key,
      title: caption.title,
      rules,
      original,
    });
    from = end + 1;
  });
  if (!uses.length) return chapter;
  return { ...chapter, tableUses: uses, text: out.concat(lines.slice(from)).join('\n') };
}

export function expandTables(chapter: Chapter, tables: ThesisTable[], occupied: Set<string>) {
  const uses: TableUse[] = [];
  const map: number[] = [];
  const catalog = new Map(tables.map((t) => [t.key, t]));
  if (!tables.length || chapter.readonly || !chapter.text.includes('@tbl-')) return { chapter, map, uses };
  const lines = chapter.text.split('\n');
  const available = [...(chapter.tableUses ?? [])];
  const occurrences = new Map<number, ThesisTable>();
  proseLines(lines, (row, i) => {
    const marker = row.trim();
    if (!marker.startsWith('{@tbl-') || !marker.endsWith('}')) return;
    const table = catalog.get(marker.slice(2, -1));
    if (table) occurrences.set(i, table);
  });
  if (!occurrences.size) return { chapter, map, uses };
  const out: string[] = [];
  const counts = new Map<string, number>();
  for (const table of occurrences.values()) counts.set(table.key, (counts.get(table.key) ?? 0) + 1);
  for (const use of available) counts.set(use.tableKey, (counts.get(use.tableKey) ?? 0) - 1);
  const matched = new Map<number, TableUse>();
  for (const exact of [true, false]) {
    for (const [i, table] of occurrences) {
      if (matched.has(i) || (exact && !counts.get(table.key))) continue;
      const j = available.findIndex((u) => u.tableKey === table.key && (!exact || u.line === i + 1));
      if (j >= 0) matched.set(i, available.splice(j, 1)[0]);
    }
  }
  for (const [i, row] of lines.entries()) {
    const table = occurrences.get(i);
    if (!table) {
      out.push(row);
      map.push(i + 1);
      continue;
    }
    const saved = matched.get(i);
    let key = saved?.key;
    if (!saved) {
      key = table.key;
      for (let n = 2; occupied.has(key); n++) key = table.key + '-' + n;
      occupied.add(key);
    }
    const use: TableUse = { ...saved, line: i + 1, key, tableKey: table.key, title: saved?.title ?? table.name };
    const old = use.original && markdownTable(use.original.split('\n'), 0);
    const same =
      old &&
      old.caption?.key === key &&
      old.caption?.title === use.title &&
      JSON.stringify(old.alignment) === JSON.stringify(table.alignment) &&
      JSON.stringify(old.cells) === JSON.stringify(table.cells) &&
      JSON.stringify(old.rows) === JSON.stringify(table.rows);
    const content = same ? use.original! : tableMarkdown(table, use.title, key);
    uses.push(use);
    for (const line of content.split('\n')) {
      out.push(line);
      map.push(i + 1);
    }
  }
  return { chapter: { ...chapter, text: out.join('\n') }, map, uses };
}

export function persistTables(
  files: Files,
  paper: Paper,
  original: TableCatalog | undefined,
  uses: TableUse[],
  implicit: Bindings,
  issues: Issue[],
  materialize = false,
) {
  if (!paper.tables) return;
  // Recovery drafts created before the library was introduced lack a snapshot.
  original ??= readCatalog(files);
  const tables = paper.tables;
  const bindings = Object.fromEntries(
    uses.filter((u) => u.key && u.key !== u.tableKey).map((u) => [u.key!, u.tableKey]),
  );
  const customCaption =
    !Object.hasOwn(files, tableCatalogPath) &&
    uses.some((u) => u.original && markdownTable(u.original.split('\n'), 0)?.caption?.title !== u.title);
  const changed =
    (materialize && tables.length > 0 && !Object.hasOwn(files, tableCatalogPath)) ||
    customCaption ||
    JSON.stringify(original.tables) !== JSON.stringify(tables) ||
    JSON.stringify(bindings) !== JSON.stringify(original.bindings) ||
    JSON.stringify(implicit) !== JSON.stringify(original.implicit ?? {}) ||
    original.inserted.some((k) => !uses.some((u) => u.tableKey === k));
  if (!changed) return;
  if (original.invalid) {
    issues.push({
      severity: 'error',
      path: tableCatalogPath,
      message: '表格库文件无法识别，请先备份并修复 ' + tableCatalogPath + '。',
    });
    return;
  }
  const saved = { format, tables, bindings, implicit };
  files[tableCatalogPath] = JSON.stringify(saved, null, 2) + '\n';
}

export function updateTableReferences(paper: Paper, old: string, next: string): Paper {
  const replace = (value: string) => {
    if (!value.includes('@' + old)) return value;
    const lines = [value];
    replaceReferences(lines, old, next);
    return lines[0];
  };
  return {
    ...paper,
    tables: paper.tables?.map((t) => ({
      ...t,
      rows: t.rows.map((row) => row.map(replace)),
      ...(t.cells && { cells: mapLabels(t.cells, replace) }),
    })),
    chapters: paper.chapters.map((c) =>
      c.tableUses ? { ...c, tableUses: c.tableUses.map((u) => ({ ...u, title: replace(u.title) })) } : c,
    ),
  };
}
