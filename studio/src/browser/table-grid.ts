import { cellIndex, headerRows, isMerged } from '../common/table-layout';
import type { CellAlignment, TableCellLayout } from '../common/protocol';

export type Cell = { row: number; column: number };
export type Grid = string[][];
export type Sheet = { rows: Grid; alignment: CellAlignment[][]; cells: TableCellLayout[] };
export type Range = ReturnType<typeof area>;
export type Direction = NonNullable<TableCellLayout['diagonal']>['direction'];
export function area(anchor: Cell, end: Cell) {
  return {
    top: Math.min(anchor.row, end.row),
    bottom: Math.max(anchor.row, end.row),
    left: Math.min(anchor.column, end.column),
    right: Math.max(anchor.column, end.column),
  };
}

// Move in reading order, skipping covered coordinates. Tab may leave the
// grid at either end. Keep native focus traversal outside the editing cells.
export function adjacentInput(
  sheet: Sheet,
  cell: Cell,
  upper: boolean,
  backwards: boolean,
  first: number,
  owner = cellIndex(sheet.cells, sheet.rows[0].length),
) {
  const { row, column } = cell;
  if (owner(row, column)?.diagonal && upper !== backwards) return { row, column, upper: backwards };
  const width = sheet.rows[0].length;
  const header = headerRows(sheet.cells);
  const step = backwards ? -1 : 1;
  let pos = row * width + column + step;
  const end = sheet.rows.length * width;
  while (pos >= 0 && pos < end) {
    // Repeating headers are shown above the first data row of the current page.
    if (row < header && pos === header * width) pos = first * width;
    const r = Math.floor(pos / width);
    const c = pos % width;
    const layout = owner(r, c);
    if (!layout || (layout.row === r && layout.column === c))
      return { row: r, column: c, upper: !!layout?.diagonal && !backwards };
    pos += step;
  }
}

export function alignCells(sheet: Sheet, selection: ReturnType<typeof area>, value: CellAlignment): Sheet {
  const { top, bottom, left, right } = selection;
  const alignment = sheet.alignment.map((row, i) =>
    i < top || i > bottom ? row : row.map((a, j) => (j < left || j > right ? a : value)),
  );
  return { ...sheet, alignment };
}

export function selectedAlignment(
  { alignment, cells }: Sheet,
  selection: Range,
  owner = cellIndex(cells, alignment[0].length),
) {
  const { top, bottom, left, right } = selection;
  const first = alignment[top][left];
  for (let i = top; i <= bottom; i++) {
    for (let j = left; j <= right; j++) {
      const cell = owner(i, j);
      if (cell && (cell.row !== i || cell.column !== j)) continue;
      if (alignment[i][j] !== first) return;
      if (cell) j += cell.colSpan - 1;
    }
  }
  return first;
}

// Pasting can grow the sheet. Existing cells keep their own alignment.
export function sheetFor(rows: Grid, alignment: CellAlignment[][] = [], cells: TableCellLayout[] = []): Sheet {
  return {
    rows,
    cells,
    alignment: rows.map((row, i) =>
      alignment[i]?.length === row.length ? alignment[i] : row.map((_, j) => alignment[i]?.[j] ?? 'left'),
    ),
  };
}

export function resizeSheet(sheet: Sheet, cell: Cell, axis: 'row' | 'column', add: boolean): Sheet {
  if (!add && (axis === 'row' ? cell.row === 0 || sheet.rows.length <= 2 : sheet.rows[0].length <= 1))
    return sheet;
  const rows = resizeGrid(sheet.rows, cell, axis, add);
  const alignment = resize(sheet.alignment, cell, axis, add, 'left');
  const position = cell[axis] + Number(add);
  const span = axis === 'row' ? 'rowSpan' : 'colSpan';
  const cells: TableCellLayout[] = [];
  for (const original of sheet.cells) {
    const next = { ...original };
    if (original[axis] > cell[axis]) next[axis] += add ? 1 : -1;
    else if (original[axis] + original[span] > position) {
      next[span] += add ? 1 : -1;
      if (!next[span]) continue;
      // Deleting the original anchor must not throw away a surviving merge's contents.
      if (!add && original[axis] === position) {
        const { row, column } = original;
        rows[row] = rows[row].slice();
        alignment[row] = alignment[row].slice();
        rows[row][column] = sheet.rows[row][column];
        alignment[row][column] = sheet.alignment[row][column];
      }
    }
    if (isMerged(next) || next.diagonal) cells.push(next);
  }
  return { rows, alignment, cells: cells.sort(order) };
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

const order = (a: Cell, b: Cell) => a.row - b.row || a.column - b.column;
const intersects = (cell: TableCellLayout, box: Range) =>
  cell.row <= box.bottom &&
  cell.column <= box.right &&
  cell.row + cell.rowSpan > box.top &&
  cell.column + cell.colSpan > box.left;

export const covers = (cell: TableCellLayout, box: Range) =>
  cell.row === box.top &&
  cell.column === box.left &&
  cell.row + cell.rowSpan === box.bottom + 1 &&
  cell.column + cell.colSpan === box.right + 1;

// Selecting part of a merged cell selects the whole cell. Enlarging the range
// may touch another merged cell along its new edge.
export function selectionArea(cells: TableCellLayout[], anchor: Cell, end: Cell): Range {
  const box = area(anchor, end);
  let grew: boolean;
  do {
    grew = false;
    for (const cell of cells) {
      if (!intersects(cell, box)) continue;
      const bottom = cell.row + cell.rowSpan - 1;
      const right = cell.column + cell.colSpan - 1;
      if (cell.row >= box.top && cell.column >= box.left && bottom <= box.bottom && right <= box.right) continue;
      box.top = Math.min(box.top, cell.row);
      box.left = Math.min(box.left, cell.column);
      box.bottom = Math.max(box.bottom, bottom);
      box.right = Math.max(box.right, right);
      grew = true;
    }
  } while (grew);
  return box;
}

export const canSplit = (cells: TableCellLayout[], box: Range) =>
  cells.some((c) => isMerged(c) && intersects(c, box));

export function mergeCells(sheet: Sheet, box: Range): Sheet {
  const { top, bottom, left, right } = box;
  if ((top === bottom && left === right) || sheet.cells.some((c) => covers(c, box))) return sheet;
  const rows = sheet.rows.slice();
  const text: string[] = [];
  const cells = sheet.cells.filter((c) => !intersects(c, box));
  const merged: TableCellLayout = { row: top, column: left, rowSpan: bottom - top + 1, colSpan: right - left + 1 };
  const diagonals = new Map(
    sheet.cells.filter((c) => c.diagonal).map((c) => [c.row * rows[0].length + c.column, c.diagonal!]),
  );
  for (let i = top; i <= bottom; i++) {
    rows[i] = rows[i].slice();
    for (let j = left; j <= right; j++) {
      const diagonal = diagonals.get(i * rows[0].length + j);
      if (diagonal && i === top && j === left) merged.diagonal = diagonal;
      else if (diagonal?.upper) text.push(diagonal.upper);
      if (rows[i][j]) text.push(rows[i][j]);
      rows[i][j] = '';
    }
  }
  rows[top][left] = text.join(' ');
  return { ...sheet, rows, cells: [...cells, merged].sort(order) };
}

export function splitCells(sheet: Sheet, box: Range): Sheet {
  const cells: TableCellLayout[] = [];
  for (const cell of sheet.cells) {
    if (!intersects(cell, box)) cells.push(cell);
    else if (cell.diagonal) cells.push({ ...cell, rowSpan: 1, colSpan: 1 });
  }
  return { ...sheet, cells };
}

export function setDiagonal(sheet: Sheet, point: Cell, direction?: Direction, upper?: string): Sheet {
  const { row, column } = point;
  const here = (c: Cell) => c.row === row && c.column === column;
  const cell: TableCellLayout = { row, column, rowSpan: 1, colSpan: 1, ...sheet.cells.find(here) };
  const cells = sheet.cells.filter((c) => !here(c));
  let rows = sheet.rows;
  if (direction) {
    cell.diagonal = { direction, upper: upper ?? cell.diagonal?.upper ?? '' };
  } else {
    const label = cell.diagonal?.upper;
    if (label) {
      const value = [rows[row][column], label].filter(Boolean).join(' ');
      rows = writeCells(rows, point, [[value]]);
    }
    delete cell.diagonal;
  }
  if (cell.diagonal || isMerged(cell)) cells.push(cell);
  return { ...sheet, rows, cells: cells.sort(order) };
}

export function pasteCells(sheet: Sheet, start: Cell, block: Grid): Sheet {
  const range = area(start, { row: start.row + block.length - 1, column: start.column + block[0].length - 1 });
  if (sheet.cells.some((c) => intersects(c, range)))
    throw new Error('粘贴区域包含合并单元格或斜线表头。请先拆分或移除斜线，或选择其他区域。');
  if (
    !start.row &&
    !start.column &&
    !sheet.cells.length &&
    block.length > 1 &&
    sheet.rows.every((row) => row.every((value) => !value))
  )
    return sheetFor(block);
  return sheetFor(writeCells(sheet.rows, start, block), sheet.alignment, sheet.cells);
}

export function sheetPages(height: number, width: number, cells: TableCellLayout[]) {
  const size = Math.max(1, Math.min(100, Math.floor(800 / width)));
  const header = headerRows(cells);
  const starts = [header];
  let next = header + size;
  let index = 0;
  while (next < height) {
    while (index < cells.length && cells[index].row < next) {
      const cell = cells[index++];
      next = Math.max(next, cell.row + cell.rowSpan);
    }
    if (next < height) starts.push(next);
    next += size;
  }
  return starts;
}
