import type { TableCellLayout, TableData } from './protocol';

export function isMerged(cell: TableCellLayout) {
  return cell.rowSpan > 1 || cell.colSpan > 1;
}

export function checkedCells({ rows, cells }: TableData): TableCellLayout[] | undefined {
  if (cells === undefined) return;
  if (!Array.isArray(cells)) throw new Error('无法读取表格布局。');
  if (!cells.length) return;
  const width = rows[0].length;
  const taken = new Set<number>();
  const layout = cells.map((cell) => {
    const { row, column, rowSpan, colSpan, diagonal } = cell ?? {};
    if (
      ![row, column, rowSpan, colSpan].every(Number.isInteger) ||
      row < 0 ||
      column < 0 ||
      rowSpan < 1 ||
      colSpan < 1 ||
      row + rowSpan > rows.length ||
      column + colSpan > width ||
      (!isMerged(cell) && !diagonal)
    )
      throw new Error('合并单元格的范围有误。');
    if (
      diagonal !== undefined &&
      (!diagonal ||
        !['up', 'down'].includes(diagonal.direction) ||
        typeof diagonal.upper !== 'string' ||
        /[\r\n]/.test(diagonal.upper))
    )
      throw new Error('请检查斜线表头的方向和文字。');
    for (let i = row; i < row + rowSpan; i++) {
      for (let j = column; j < column + colSpan; j++) {
        const key = i * width + j;
        if (taken.has(key)) throw new Error('合并单元格不能重叠。');
        if ((i !== row || j !== column) && rows[i][j]) throw new Error('合并范围内有未处理的文字。');
        taken.add(key);
      }
    }
    return {
      row,
      column,
      rowSpan,
      colSpan,
      ...(diagonal && { diagonal: { direction: diagonal.direction, upper: diagonal.upper } }),
    };
  });
  return layout.sort((a, b) => a.row - b.row || a.column - b.column);
}

/** All views (including print) use the same owner for a covered coordinate. */
export function cellIndex(cells: TableCellLayout[] = [], width: number, height = Infinity, columns = width) {
  const owners = new Map<number, TableCellLayout>();
  for (const cell of cells) {
    for (let i = cell.row; i < Math.min(height, cell.row + cell.rowSpan); i++)
      for (let j = cell.column; j < Math.min(columns, cell.column + cell.colSpan); j++)
        owners.set(i * width + j, cell);
  }
  return (row: number, column: number) => owners.get(row * width + column);
}

// A page break or a repeating header must never bisect a merged cell.
export function headerRows(cells: TableCellLayout[] = []) {
  let end = 1;
  for (const cell of cells) {
    if (cell.row >= end) break;
    end = Math.max(end, cell.row + cell.rowSpan);
  }
  return end;
}

export function mapLabels(cells: TableCellLayout[] | undefined, transform: (value: string) => string) {
  return cells?.map((cell) =>
    cell.diagonal ? { ...cell, diagonal: { ...cell.diagonal, upper: transform(cell.diagonal.upper) } } : cell,
  );
}
