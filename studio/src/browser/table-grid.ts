export type Cell = { row: number; column: number };
export type Grid = string[][];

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
  if (axis === 'row') {
    const next = rows.slice();
    if (add) next.splice(cell.row + 1, 0, Array(rows[0].length).fill(''));
    else if (cell.row > 0 && rows.length > 2) next.splice(cell.row, 1);
    return next;
  }
  return rows.map((row) => {
    const next = row.slice();
    if (add) next.splice(cell.column + 1, 0, '');
    else if (row.length > 1) next.splice(cell.column, 1);
    return next;
  });
}
