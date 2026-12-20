/** Excel/WPS put TSV in the clipboard. Leave prose, ragged data and multiline cells alone. */
export function pastedTable(text: string, key: string): string | undefined {
  const rows = text
    .replace(/\r\n?/g, '\n')
    .replace(/\n$/, '')
    .split('\n')
    .map((row) => row.split('\t'));
  const width = rows[0].length;
  if (width < 2 || rows.length < 2 || rows.some((row) => row.length !== width)) return;
  const line = (cells: string[]) => '| ' + cells.map((x) => x.trim().replace(/\|/g, '\\|')).join(' | ') + ' |';
  return [line(rows[0]), line(Array(width).fill('---')), ...rows.slice(1).map(line), ': 表题 {#' + key + '}'].join(
    '\n',
  );
}
