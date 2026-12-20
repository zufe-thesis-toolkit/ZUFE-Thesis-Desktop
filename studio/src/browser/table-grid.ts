import type { CellAlignment } from '../common/protocol';

export type Cell = { row: number; column: number };
export type Grid = string[][];
export type Sheet = { rows: Grid; alignment: CellAlignment[][] };
export function area(anchor: Cell, end: Cell) {
  return {
    top: Math.min(anchor.row, end.row),
    bottom: Math.max(anchor.row, end.row),
    left: Math.min(anchor.column, end.column),
    right: Math.max(anchor.column, end.column),
  };
}

export function alignCells(sheet: Sheet, selection: ReturnType<typeof area>, value: CellAlignment): Sheet {
  const { top, bottom, left, right } = selection;
  const alignment = sheet.alignment.map((row, i) =>
    i < top || i > bottom ? row : row.map((a, j) => (j < left || j > right ? a : value)),
  );
  return { rows: sheet.rows, alignment };
}

export function selectedAlignment({ alignment }: Sheet, selection: ReturnType<typeof area>) {
  const { top, bottom, left, right } = selection;
  const first = alignment[top][left];
  for (let i = top; i <= bottom; i++) for (let j = left; j <= right; j++) if (alignment[i][j] !== first) return;
  return first;
}

// Pasting can grow the sheet. Existing cells keep their own alignment.
export function sheetFor(rows: Grid, alignment: CellAlignment[][] = []): Sheet {
  return {
    rows,
    alignment: rows.map((row, i) =>
      alignment[i]?.length === row.length ? alignment[i] : row.map((_, j) => alignment[i]?.[j] ?? 'left'),
    ),
  };
}

export function resizeSheet(sheet: Sheet, cell: Cell, axis: 'row' | 'column', add: boolean): Sheet {
  return {
    rows: resizeGrid(sheet.rows, cell, axis, add),
    alignment: resize(sheet.alignment, cell, axis, add, 'left'),
  };
}

export function columnName(n: number): string {
  let name = '';
  for (let k = n + 1; k > 0; k = Math.floor((k - 1) / 26)) name = String.fromCharCode(65 + ((k - 1) % 26)) + name;
  return name;
}

// Preserve any data outside the pasted rectangle, growing rows and columns as
// needed. Unchanged rows keep their identity for React and the undo stack.
export function writeCells(rows: Grid, start: Cell, block: Grid): Grid {
  const width = Math.max(rows[0].length, start.column + block[0].length);
  const length = Math.max(rows.length, start.row + block.length);
  return Array.from({ length }, (_, r) => {
    const values = block[r - start.row];
    if (!values && rows[r]?.length === width) return rows[r];
    const row = rows[r]?.slice() ?? [];
    while (row.length < width) row.push('');
    values?.forEach((value, c) => {
      row[start.column + c] = value;
    });
    return row;
  });
}

export function resizeGrid(rows: Grid, cell: Cell, axis: 'row' | 'column', add: boolean) {
  return resize(rows, cell, axis, add, '');
}

function resize<T>(rows: T[][], cell: Cell, axis: 'row' | 'column', add: boolean, empty: T) {
  if (axis === 'row') {
    const next = rows.slice();
    if (add) next.splice(cell.row + 1, 0, Array(rows[0].length).fill(empty));
    else if (cell.row > 0 && rows.length > 2) next.splice(cell.row, 1);
    return next;
  }
  return rows.map((row) => {
    const next = row.slice();
    if (add) next.splice(cell.column + 1, 0, empty);
    else if (row.length > 1) next.splice(cell.column, 1);
    return next;
  });
}
