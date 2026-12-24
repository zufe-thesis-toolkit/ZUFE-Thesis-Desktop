import type { TableCellLayout, TableData } from './protocol';
import { cellIndex, checkedCells, headerRows } from './table-layout';
import { nativeAlignment, tableMarkdown, typstAlignment } from './tables';
import { named, part, type Node } from './typst-syntax';

// Place the rule in the actual table cell. Reserve enough height for the
// longer label even if the other cells in the row are empty.
const diagonal = `    let diagonal(rising, upper, lower) = {
      let label(body, side) = block(width: 50%, inset: (x: 5pt, y: 6pt), align(side, body))
      let a = label(upper, if rising { left } else { right })
      let b = label(lower, if rising { right } else { left })
      place(top + left, line(start: (0%, if rising { 100% } else { 0% }),
        end: (100%, if rising { 0% } else { 100% }), stroke: .55pt))
      place(top + if rising { left } else { right }, a)
      place(bottom + if rising { right } else { left }, b)
      layout(size => block(height: 2 * calc.max(
        measure(a, width: size.width).height, measure(b, width: size.width).height)))
    }`;

/** The template wraps every argument in a fresh table.cell, so it cannot
 * carry spans. Keep complex tables self-contained for external Typst editors. */
function layoutTable({ rows, cells = [], alignment }: TableData, inline: (s: string) => string) {
  const width = rows[0].length;
  const owner = cellIndex(cells, width);
  const header = headerRows(cells);
  const lines = [
    '{',
    '    set text(font: ("Times New Roman", "SimSun"), size: 10.5pt)',
    '    set par(leading: 4pt, first-line-indent: 0pt, justify: false)',
    ...(cells.some((c) => c.diagonal) ? [diagonal] : []),
    '    table(',
    '      columns: (1fr,) * ' + width + typstAlignment(alignment) + ', stroke: none, inset: (x: 6pt, y: 6pt),',
    '      table.hline(y: 0, stroke: .96pt),',
    '      table.header(',
  ];
  for (const [y, row] of rows.entries()) {
    for (const [x, value] of row.entries()) {
      const cell = owner(y, x);
      if (cell && (cell.row !== y || cell.column !== x)) continue;
      const start =
        (y < header ? '        ' : '      ') +
        'table.cell(x: ' +
        x +
        ', y: ' +
        y +
        (cell && cell.rowSpan > 1 ? ', rowspan: ' + cell.rowSpan : '') +
        (cell && cell.colSpan > 1 ? ', colspan: ' + cell.colSpan : '') +
        (cell && cell.rowSpan > 1 && !cell.diagonal
          ? ', align: ' + (alignment?.[y][x] ?? 'left') + ' + horizon'
          : '');
      const rule = cell?.diagonal;
      lines.push(
        rule
          ? start +
              ', inset: 0pt, diagonal(' +
              (rule.direction === 'up') +
              ', [' +
              inline(rule.upper) +
              '], [' +
              inline(value) +
              '])),'
          : start + ')[' + inline(value) + '],',
      );
    }
    if (y + 1 === header) {
      lines.push('      ),');
      if (header < rows.length) lines.push('      table.hline(y: ' + header + ', stroke: .6pt),');
    }
  }
  lines.push('      table.hline(y: ' + rows.length + ', stroke: .96pt),', '    )', '  }');
  return lines.join('\n');
}

export function layoutFigure(data: TableData, inline: (s: string) => string, title: string) {
  return '(\n  ' + layoutTable(data, inline) + ',\n  kind: table,\n  caption: [' + inline(title) + '],\n)';
}

/** Recover spans and actual edited labels from the Typst tree even without
 * the asset catalog. Never simplify a user-defined wrapper or custom styling. */
export function readLayoutTable(source: string, args: Node, caption: string, markup: (n: Node) => string) {
  const raw = (node?: Node | null) => part(source, node);
  const block = args.getChild('CodeBlock');
  const table = block?.getChild('Code')?.getChild('FuncCall');
  const options = table?.getChild('Args');
  if (!block || !options || raw(table?.firstChild) !== 'table') return;
  const width = Number(/^\(1fr,\) \* (\d+)$/.exec(raw(named(source, options, 'columns')))?.[1]);
  const calls = options.getChildren('FuncCall');
  const height = Number(raw(named(source, calls.at(-1)?.getChild('Args') ?? null, 'y')));
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 2 ||
    width * height > 1_000_000
  )
    return;
  const alignment = nativeAlignment(raw(named(source, options, 'align')), width, height);
  const rows = Array.from({ length: height }, () => Array<string>(width).fill(''));
  const cells: TableCellLayout[] = [];
  const original: string[] = [];
  function text(node: Node) {
    original.push(raw(node).slice(1, -1));
    return markup(node);
  }
  for (const call of calls.flatMap((c) =>
    raw(c.firstChild) === 'table.header' ? (c.getChild('Args')?.getChildren('FuncCall') ?? []) : [c],
  )) {
    if (raw(call.firstChild) !== 'table.cell') continue;
    const fields = call.getChild('Args');
    if (!fields) return;
    const column = Number(raw(named(source, fields, 'x')));
    const row = Number(raw(named(source, fields, 'y')));
    if (
      !Number.isInteger(row) ||
      row < 0 ||
      row >= height ||
      !Number.isInteger(column) ||
      column < 0 ||
      column >= width
    )
      return;
    const rowSpan = Number(raw(named(source, fields, 'rowspan')) || 1);
    const colSpan = Number(raw(named(source, fields, 'colspan')) || 1);
    const diag = fields.getChild('FuncCall')?.getChild('Args');
    const [upper, lower] = diag?.getChildren('ContentBlock') ?? [];
    const body = lower ?? fields.getChild('ContentBlock');
    if (!body) return;
    const cell: TableCellLayout = { row, column, rowSpan, colSpan };
    if (upper) cell.diagonal = { direction: raw(diag).startsWith('(true,') ? 'up' : 'down', upper: text(upper) };
    rows[row][column] = text(body);
    if (rows[row][column].includes('\n')) return;
    if (rowSpan !== 1 || colSpan !== 1 || cell.diagonal) cells.push(cell);
  }
  const data = { rows, cells: checkedCells({ rows, cells }), alignment };
  let index = 0;
  original.push(raw(named(source, args, 'caption')).slice(1, -1));
  const generated = layoutFigure(data, () => original[index++], caption);
  if (raw(args).replace(/\r\n/g, '\n') !== generated.replace(/\r\n/g, '\n')) return;
  return tableMarkdown(data, caption);
}
