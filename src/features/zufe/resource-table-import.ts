// CSV/TSV scanner retained from Oleafly packages/conversion-registry/src/table.ts.
// Upstream c7589760, AGPL-3.0-or-later; adapted to the thesis resource model.
import type { NodeJSON } from "@zufe/thesis-editor/model";

export interface DelimitedOptions {
  delimiter?: string;
  limit?: number;
  trim?: boolean;
}

const LINE_FEED = 10;
const CARRIAGE_RETURN = 13;
const QUOTE = '"';
const BYTE_ORDER_MARK = 0xfeff;

export function delimiterOf(text: string): string {
  return detectDelimiter(text);
}

function detectDelimiter(text: string): string {
  let quoted = false;
  let tabs = 0;
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === '"') {
      if (quoted && text[index + 1] === '"') {
        index += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (!quoted && (character === "\n" || character === "\r")) break;
    if (!quoted && character === "\t") tabs += 1;
  }
  return tabs > 0 ? "\t" : ",";
}

function quotedText(text: string): string {
  return text.includes("\r") ? text.replaceAll(/\r\n?/g, "\n") : text;
}

function readQuotedField(text: string, start: number): { value: string; next: number } {
  let value = "";
  let index = start;
  while (index < text.length) {
    const close = text.indexOf(QUOTE, index);
    if (close === -1) throw new Error("表格中的引号未闭合，请检查 CSV / TSV 文件。");
    value += quotedText(text.slice(index, close));
    if (text[close + 1] !== QUOTE) return { value, next: close + 1 };
    value += QUOTE;
    index = close + 2;
  }
  throw new Error("表格中的引号未闭合，请检查 CSV / TSV 文件。");
}

function unquotedFieldEnd(text: string, start: number, separator: number | undefined): number {
  let stop = start;
  while (stop < text.length) {
    const code = text.codePointAt(stop);
    if (code === separator || code === LINE_FEED || code === CARRIAGE_RETURN) return stop;
    stop += 1;
  }
  return stop;
}

function lineBreakWidth(text: string, index: number): number {
  return text.codePointAt(index) === CARRIAGE_RETURN && text.codePointAt(index + 1) === LINE_FEED
    ? 2
    : 1;
}

function scanDelimited(text: string, delimiter: string, limit: number): string[][] {
  const rows: string[][] = [];
  const separator = delimiter.codePointAt(0);
  const end = text.length;
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let index = text.codePointAt(0) === BYTE_ORDER_MARK ? 1 : 0;
  const finishRow = () => {
    row.push(field);
    if (row.length > 1 || field !== "" || quoted) rows.push(row);
    row = [];
    field = "";
    quoted = false;
  };
  while (index < end && rows.length < limit) {
    if (text[index] === QUOTE && field === "" && !quoted) {
      const quotedField = readQuotedField(text, index + 1);
      field = quotedField.value;
      quoted = true;
      index = quotedField.next;
      continue;
    }
    const stop = unquotedFieldEnd(text, index, separator);
    field += text.slice(index, stop);
    index = stop;
    if (index >= end) break;
    if (text.codePointAt(index) === separator) {
      row.push(field);
      field = "";
      quoted = false;
      index += 1;
      continue;
    }
    finishRow();
    index += lineBreakWidth(text, index);
  }
  if (rows.length < limit && (row.length > 0 || field !== "" || quoted)) finishRow();
  return rows;
}

export function parseDelimited(text: string, options: DelimitedOptions = {}): string[][] {
  const rows = scanDelimited(
    text,
    options.delimiter ?? detectDelimiter(text),
    options.limit ?? Number.POSITIVE_INFINITY,
  );
  if (options.trim === false) return rows;
  const trimmed = rows.map((row) => row.map((cell) => cell.trim()));
  while (trimmed.at(-1)?.every((cell) => cell === "")) {
    trimmed.pop();
  }
  return trimmed;
}

export function importResourceTable(text: string): NodeJSON {
  if (text.length > 2 * 1024 * 1024) throw new Error("表格超过 2 MB，请先缩小需要导入的范围。");
  const scanned = parseDelimited(text, { limit: 1001, trim: false });
  // Check the scanner limit before trimming: an empty row at the boundary must
  // not hide that scanning stopped with further input still unread.
  if (scanned.length > 1000) throw new Error("表格超过 1000 行，请先缩小需要导入的范围。");
  const rows = scanned.map((row) => row.map((cell) => cell.trim()));
  while (rows.at(-1)?.every((cell) => cell === "")) rows.pop();
  if (!rows.length) throw new Error("表格中没有可导入的内容。");
  const columns = Math.max(...rows.map((row) => row.length));
  if (columns > 50) throw new Error("表格超过 50 列，请先缩小需要导入的范围。");
  return {
    type: "table",
    content: rows.map((row, index) => ({
      type: "tableRow",
      content: Array.from({ length: columns }, (_, column) => ({
        type: index === 0 ? "tableHeader" : "tableCell",
        attrs: { colspan: 1, rowspan: 1 },
        content: [
          { type: "paragraph", content: row[column] ? [{ type: "text", text: row[column] }] : [] },
        ],
      })),
    })),
  };
}
