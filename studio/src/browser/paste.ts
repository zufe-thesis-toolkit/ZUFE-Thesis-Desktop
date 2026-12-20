import { parseTableRows } from '../common/tables';

// Intercept only rectangular spreadsheet selections. A tab in a paragraph or
// an unsupported multiline cell must not cause the original paste to be lost.
export function spreadsheetRows(text: string) {
  if (!text.includes('\t') || !/[\r\n]/.test(text)) return;
  try {
    const rows = parseTableRows(text);
    if (rows[0].length > 1) return rows;
  } catch {
    return;
  }
}
