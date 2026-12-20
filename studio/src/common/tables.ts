import { captionAt } from './code-blocks';
import { proseLines, replaceReferences } from './images';
import type { Chapter, Files, Issue, Paper, TableUse, ThesisTable } from './protocol';

export const tableCatalogPath = 'assets/zufe-tables.json';
const format = 'zufe-tables-v1';
type Bindings = Record<string, string>;
export interface TableCatalog {
  tables: ThesisTable[];
  bindings: Bindings;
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
  return { key: table.key, name: table.name.trim(), rows: table.rows.map((row) => row.slice()) };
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
  const rules = splitCells(lines[start + 1]);
  let end = start + 1;
  while (lines[end + 1]?.includes('|') && !/^:\s/.test(lines[end + 1])) rows.push(splitCells(lines[++end]));
  const caption =
    captionAt(lines, end + 1) ??
    (/^:\s*$/.test(lines[end + 1] ?? '') ? { index: end + 1, title: '', key: undefined } : undefined);
  if (caption) end = caption.index;
  const valid = rules.every((s) => /^:?-+:?$/.test(s)) && rows.every((row) => row.length === rules.length);
  return { rows, rules, valid, caption, end };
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
    return { tables, bindings, inserted: [] };
  } catch {
    return { ...empty, invalid: true };
  }
}

function appearance(rows: string[][], title: string, key: string | undefined, rules: string[]) {
  const line = (row: string[]) => '| ' + row.map((cell) => cell.replace(/\|/g, '\\|')).join(' | ') + ' |';
  return [
    line(rows[0]),
    line(rules),
    ...rows.slice(1).map(line),
    ': ' + title + (key ? ' {#' + key + '}' : ''),
  ].join('\n');
}

/** Fold only simple template-generated tables. Custom Typst and fenced
 * examples never reach this branch. Native spelling stays in the section. */
export function projectTables(
  chapter: Chapter,
  catalog: TableCatalog,
  automatic: (identity: string) => string,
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
    const { caption, rules, rows, end } = table;
    const key = caption.key;
    if (key && !key.startsWith('tbl-')) return;
    const id = key ?? automatic(caption.title || JSON.stringify(rows));
    let tableKey = catalog.bindings[id] ?? id;
    let definition = catalog.tables.find((t) => t.key === tableKey);
    if (
      definition &&
      catalog.inserted.includes(tableKey) &&
      JSON.stringify(definition.rows) !== JSON.stringify(rows)
    ) {
      // An external edit split a previously shared table. Keep both versions.
      if (tableKey === id || catalog.tables.some((t) => t.key === id)) return;
      tableKey = id;
      definition = undefined;
    }
    if (!definition) {
      definition = { key: tableKey, name: caption.title || tableKey, rows };
      catalog.tables.push(definition);
    } else if (!catalog.inserted.includes(tableKey)) definition.rows = rows;
    catalog.inserted.push(tableKey);
    out.push(...lines.slice(from, i), '@' + tableKey);
    uses.push({
      line: out.length,
      tableKey,
      key,
      title: caption.title,
      rules,
      original: lines.slice(i, end + 1).join('\n'),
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
    if (!marker.startsWith('@tbl-')) return;
    const table = catalog.get(marker.slice(1));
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
    const rules = table.rows[0].map((_, j) => use.rules?.[j] ?? '---');
    const old = use.original && markdownTable(use.original.split('\n'), 0);
    const same =
      old &&
      old.caption?.key === key &&
      old.caption?.title === use.title &&
      JSON.stringify(old.rows) === JSON.stringify(table.rows);
    const content = same ? use.original! : appearance(table.rows, use.title, key, rules);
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
  issues: Issue[],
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
    customCaption ||
    JSON.stringify(original.tables) !== JSON.stringify(tables) ||
    JSON.stringify(bindings) !== JSON.stringify(original.bindings) ||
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
  files[tableCatalogPath] = JSON.stringify({ format, tables, bindings }, null, 2) + '\n';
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
    tables: paper.tables?.map((t) => ({ ...t, rows: t.rows.map((row) => row.map(replace)) })),
    chapters: paper.chapters.map((c) =>
      c.tableUses ? { ...c, tableUses: c.tableUses.map((u) => ({ ...u, title: replace(u.title) })) } : c,
    ),
  };
}
