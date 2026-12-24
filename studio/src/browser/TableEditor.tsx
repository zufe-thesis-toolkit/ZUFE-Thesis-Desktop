import * as React from 'react';
import { FileUp, Redo2, Undo2, Table2, ChevronLeft, ChevronRight } from 'lucide-react';
import { Diagonal, TablePreview } from './TablePreview';
import { newKey, parseTableRows, upsertTable } from '../common/document';
import { manuscriptNames } from '../common/names';
import type { Paper, ThesisTable } from '../common/protocol';
import { cellIndex, headerRows, mapLabels } from '../common/table-layout';
import { TableTools } from './TableTools';
import { Modal, IconButton, errorText } from './ui';
import {
  adjacentInput,
  alignCells,
  covers,
  canSplit,
  selectionArea,
  mergeCells,
  splitCells,
  setDiagonal,
  pasteCells,
  sheetPages,
  columnName,
  resizeSheet,
  selectedAlignment,
  sheetFor,
  writeCells,
  type Grid,
  type Cell,
  type Sheet,
} from './table-grid';

type Options = {
  paper: Paper;
  change: (paper: Paper) => void;
  mode: 'create' | 'preview' | 'edit';
  close: () => void;
  table?: ThesisTable;
  pasted?: Grid;
  insert?: (key: string) => void;
  validateName?: (name: string, key: string) => string;
};

export function TableEditor(props: Options) {
  const { table, close, mode, paper } = props;
  const names = React.useMemo(() => manuscriptNames(paper), [paper]);
  const [editing, edit] = React.useState(mode === 'edit');
  if (mode === 'preview' && !editing && table)
    return (
      <Modal icon="table" wide title={'表格预览 · ' + table.name} onClose={close}>
        <div className="zt-modal-body zt-stack">
          <TablePreview table={table} display={names.display} />
          <div className="zt-table-meta">
            <span>@{table.name}</span>
            {table.rows.length - headerRows(table.cells)} 行数据 · {table.rows[0].length} 列
          </div>
        </div>
        <footer>
          <button type="button" onClick={close}>
            关闭
          </button>
          <button type="button" className="zt-primary" onClick={() => edit(true)}>
            编辑表格
          </button>
        </footer>
      </Modal>
    );
  return <GridForm {...props} names={names} />;
}

const origin = { row: 0, column: 0 };
const addressOf = (row: number, column: number) => columnName(column) + (row + 1);
function GridForm({
  paper,
  table,
  change,
  close,
  pasted,
  insert,
  names,
  validateName,
}: Options & { names: ReturnType<typeof manuscriptNames> }) {
  const [name, rename] = React.useState(table?.name ?? '');
  const [key] = React.useState(() => table?.key ?? newKey('table'));
  const [sheet, update] = React.useState<Sheet>(() =>
    sheetFor(
      table?.rows.map((row) => row.map((value) => names.display(value))) ??
        pasted ??
        Array.from({ length: 4 }, () => ['', '', '']),
      table?.alignment,
      mapLabels(table?.cells, names.display),
    ),
  );
  const { rows, alignment, cells } = sheet;
  const width = rows[0].length;
  const owner = React.useMemo(() => cellIndex(cells, width), [cells, width]);
  const [cell, select] = React.useState<Cell>(origin);
  const [last, extend] = React.useState<Cell>(origin);
  const selection = selectionArea(cells, cell, last);
  const anchor = { row: selection.top, column: selection.left };
  const selectedCell = owner(anchor.row, anchor.column);
  const single = selectedCell
    ? covers(selectedCell, selection)
    : selection.left === selection.right && selection.top === selection.bottom;
  const diagonal = single ? selectedCell?.diagonal : undefined;
  const currentAlignment = selectedAlignment(sheet, selection, owner);
  const dragging = React.useRef<number | undefined>(undefined);
  const [error, report] = React.useState('');
  const file = React.useRef<HTMLInputElement>(null);
  const grid = React.useRef<HTMLDivElement>(null);
  const pendingFocus = React.useRef<string | null>(null);
  // Focus the newly rendered grid before the user can select another cell.
  // A delayed animation frame can send the first keystroke back to A1.
  React.useLayoutEffect(() => {
    const at = pendingFocus.current;
    if (at === null) return;
    pendingFocus.current = null;
    grid.current?.querySelector<HTMLInputElement>('[data-at="' + at + '"]')?.focus();
  });
  const history = React.useRef<{ past: Sheet[]; future: Sheet[]; typing?: string }>({ past: [], future: [] });
  const starts = React.useMemo(() => sheetPages(rows.length, width, cells), [rows.length, width, cells]);
  const pages = starts.length;
  const [requestedPage, setPage] = React.useState(0);
  const page = Math.min(pages - 1, requestedPage);
  const first = starts[page];
  const header = starts[0];
  const visibleRows = [
    ...Array.from({ length: header }, (_, i) => i),
    ...Array.from({ length: (starts[page + 1] ?? rows.length) - first }, (_, i) => first + i),
  ];
  const problem = name.trim()
    ? (validateName ?? names.validateName)(name.trim(), key) ||
      (paper.tables?.some(
        (t) => t.key !== key && t.name.normalize().toLowerCase() === name.trim().normalize().toLowerCase(),
      )
        ? '已有同名表格，请换一个名称。'
        : '')
    : '';
  function begin(point: Cell) {
    select(point);
    extend(point);
  }

  const focus = (next: Cell, values = sheet, upper = false) => {
    const row = Math.min(Math.max(0, next.row), values.rows.length - 1);
    const column = Math.min(Math.max(0, next.column), values.rows[0].length - 1);
    const layout =
      values.cells === cells && values.rows[0].length === width
        ? owner
        : cellIndex(values.cells, values.rows[0].length);
    const point = layout(row, column) ?? { row, column };
    const pages = values === sheet ? starts : sheetPages(values.rows.length, values.rows[0].length, values.cells);
    if (point.row >= pages[0]) setPage(pages.findLastIndex((r) => r <= point.row));
    else if (values.rows.length !== rows.length && !point.row) setPage(0);
    pendingFocus.current = point.row + '-' + point.column + (upper ? '-upper' : '');
    begin({ row: point.row, column: point.column });
  };
  const apply = (next: Sheet, to?: Cell, typing?: string) => {
    const h = history.current;
    if (!typing || h.typing !== typing) {
      h.past.push(sheet);
      if (h.past.length > 50) h.past.shift();
    }
    h.typing = typing;
    h.future = [];
    report('');
    update(next);
    if (to) focus(to, next);
  };
  const undo = (redo = false) => {
    const h = history.current;
    const next = (redo ? h.future : h.past).pop();
    if (!next) return;
    (redo ? h.past : h.future).push(sheet);
    h.typing = undefined;
    report('');
    update(next);
    focus(cell, next);
  };
  function resize(axis: 'row' | 'column', add: boolean) {
    const edge = add ? { ...cell, [axis]: axis === 'row' ? selection.bottom : selection.right } : cell;
    const next = resizeSheet(sheet, edge, axis, add);
    if (next !== sheet) apply(next, { ...edge, [axis]: edge[axis] + Number(add) });
  }
  function drag(e: React.PointerEvent<HTMLDivElement>) {
    if (dragging.current !== e.pointerId || !(e.buttons & 1)) return;
    const hit = document
      .elementFromPoint(e.clientX, e.clientY)
      ?.closest('td')
      ?.querySelector<HTMLInputElement>('input[data-at]');
    if (!hit || !e.currentTarget.contains(hit)) return;
    const [row, column] = hit.dataset.at!.split('-').map(Number);
    if (last.row === row && last.column === column) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    extend({ row, column });
    hit.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function move(e: React.KeyboardEvent<HTMLInputElement>, row: number, column: number, upper: boolean) {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Tab') {
      const next = adjacentInput(sheet, { row, column }, upper, e.shiftKey, first, owner);
      if (next) {
        e.preventDefault();
        focus(next, sheet, next.upper);
      }
      return;
    }
    const input = e.currentTarget;
    const expanding = e.shiftKey && e.key.startsWith('Arrow');
    if (expanding) ({ row, column } = last);
    const current = owner(row, column);
    if (!expanding && current?.diagonal && (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      const upward = e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey);
      if (upward !== upper) {
        e.preventDefault();
        focus({ row, column }, sheet, upward);
        return;
      }
    }
    if (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey)) row = (current?.row ?? row) - 1;
    else if (e.key === 'Enter' || e.key === 'ArrowDown') {
      row = (current?.row ?? row) + (current?.rowSpan ?? 1);
      if (!expanding && row === header) row = first;
    } else if (e.key === 'ArrowLeft' && (expanding || !input.selectionEnd))
      column = (current?.column ?? column) - 1;
    else if (e.key === 'ArrowRight' && (expanding || input.selectionStart === input.value.length))
      column = (current?.column ?? column) + (current?.colSpan ?? 1);
    else return;
    e.preventDefault();
    if (e.key === 'Enter' && row === rows.length) return resize('row', true);
    if (row < 0 || column < 0 || row >= rows.length || column >= width) return;
    if (!expanding) return focus({ row, column });
    const point = owner(row, column) ?? { row, column };
    extend({ row: point.row, column: point.column });
    if (point.row >= header) setPage(starts.findLastIndex((r) => r <= point.row));
    requestAnimationFrame(() =>
      grid.current
        ?.querySelector('[data-at="' + point.row + '-' + point.column + '"]')
        ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
    );
  }

  function paste(event: React.ClipboardEvent, point: Cell) {
    const text = event.clipboardData.getData('text/plain');
    if (!/[\t\r\n]/.test(text)) return;
    event.preventDefault();
    try {
      const data =
        !/[\n\r]/.test(text.trimEnd()) && text.includes('\t')
          ? [text.replace(/[\r\n]+$/, '').split('\t')]
          : parseTableRows(text);
      apply(pasteCells(sheet, point, data), point);
    } catch (err) {
      report(errorText(err));
    }
  }

  function renderCell(value: string, row: number, column: number) {
    const layout = owner(row, column);
    if (layout && (layout.row !== row || layout.column !== column)) return null;
    const point = { row, column };
    const address = addressOf(row, column);
    const selected =
      selection.left <= column && column <= selection.right && selection.top <= row && row <= selection.bottom;
    const rule = layout?.diagonal;
    const input = (upper: boolean) => {
      const content = upper ? rule!.upper : value;
      const at = row + '-' + column + (upper ? '-upper' : '');
      return (
        <input
          data-at={at}
          aria-label={address + (rule ? (upper ? ' 上方文字' : ' 下方文字') : '')}
          title={content || address}
          value={content}
          style={{ textAlign: rule ? 'inherit' : alignment[row][column] }}
          spellCheck={false}
          autoComplete="off"
          placeholder={rule ? (upper ? '上方文字' : '下方文字') : row < header ? '列名' : ''}
          onFocus={() => begin(point)}
          onBlur={() => {
            history.current.typing = undefined;
          }}
          onChange={(e) =>
            apply(
              upper
                ? setDiagonal(sheet, point, rule!.direction, e.currentTarget.value)
                : { ...sheet, rows: writeCells(rows, point, [[e.currentTarget.value]]) },
              undefined,
              at,
            )
          }
          onKeyDown={(e) => move(e, row, column, upper)}
          onPaste={(e) => paste(e, point)}
        />
      );
    };
    return (
      <td
        key={column}
        data-selection={selected}
        aria-selected={selected}
        rowSpan={layout?.rowSpan}
        colSpan={layout?.colSpan}
        data-anchor={cell.row === row && cell.column === column}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          dragging.current = event.pointerId;
          if (event.shiftKey) {
            event.preventDefault();
            extend(point);
          } else {
            begin(point);
            if (!(event.target instanceof HTMLInputElement)) {
              const top =
                event.clientY <
                event.currentTarget.getBoundingClientRect().top + event.currentTarget.offsetHeight / 2;
              focus(point, sheet, !!rule && top);
            }
          }
        }}
      >
        {rule ? <Diagonal direction={rule.direction} upper={input(true)} lower={input(false)} /> : input(false)}
      </td>
    );
  }
  const field =
    addressOf(selection.top, selection.left) +
    (selection.left !== selection.right || selection.top !== selection.bottom
      ? ':' + addressOf(selection.bottom, selection.right)
      : '');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (problem || !name.trim()) return;
    try {
      const encoded = rows.map((row, r) =>
        row.map((value, c) => {
          const old = table?.rows[r]?.[c];
          return old !== undefined && names.display(old) === value ? old : names.encode(value);
        }),
      );
      const layout = mapLabels(cells, names.encode);
      const next = upsertTable(
        paper,
        { key, name: name.trim(), rows: encoded, alignment, cells: layout },
        table?.key,
      );
      change(next);
      close();
      insert?.(key);
    } catch (err) {
      report(errorText(err));
    }
  };
  return (
    <Modal icon="table" wide title={table ? '表格设置' : pasted ? '粘贴表格' : '新建表格'} onClose={close}>
      <form
        className="zt-table-form"
        onSubmit={submit}
        onKeyDown={(e) => {
          if (
            !(e.metaKey || e.ctrlKey) ||
            e.nativeEvent.isComposing ||
            (e.target instanceof HTMLInputElement && !e.target.dataset.at)
          )
            return;
          if (['z', 'y'].includes(e.key.toLowerCase())) {
            e.preventDefault();
            e.stopPropagation();
            undo(e.shiftKey || e.key.toLowerCase() === 'y');
          }
        }}
      >
        <div className="zt-modal-body">
          <div className="zt-table-fields">
            <label className="zt-field">
              表格名称
              <input
                data-focus
                data-guide="name-表格"
                required
                aria-invalid={!!problem}
                placeholder="例如 样本描述统计"
                value={name}
                onChange={(e) => {
                  rename(e.currentTarget.value);
                  report('');
                }}
              />
            </label>
            <IconButton label="撤销" disabled={!history.current.past.length} onClick={() => undo()}>
              <Undo2 size={15} />
            </IconButton>
            <IconButton label="重做" disabled={!history.current.future.length} onClick={() => undo(true)}>
              <Redo2 size={15} />
            </IconButton>
            <button className="zt-import-table" type="button" onClick={() => file.current?.click()}>
              <FileUp size={15} />
              导入 CSV / TSV
            </button>
            <input
              type="file"
              ref={file}
              hidden
              accept=".tsv,.csv"
              onChange={async (e) => {
                const f = e.currentTarget.files?.[0];
                e.currentTarget.value = '';
                if (!f) return;
                try {
                  const text = await f.text();
                  if (text.includes('\uFFFD')) throw new Error('请先将表格另存为 UTF-8 文件。');
                  const values = parseTableRows(text);
                  apply(sheetFor(values), origin);
                  if (!name) rename(f.name.replace(/\.[^.]+$/, ''));
                } catch (err) {
                  report(errorText(err));
                }
              }}
            />
          </div>
          <TableTools
            resize={resize}
            removeRow={rows.length > 2 && cell.row > 0}
            removeColumn={width > 1}
            merge={single ? undefined : () => apply(mergeCells(sheet, selection), anchor)}
            split={canSplit(cells, selection) ? () => apply(splitCells(sheet, selection), anchor) : undefined}
            diagonal={diagonal?.direction}
            setRule={
              single
                ? (direction) => {
                    if (direction === diagonal?.direction) return;
                    const next = setDiagonal(sheet, anchor, direction);
                    apply(next);
                    focus(anchor, next, !!direction);
                  }
                : undefined
            }
            alignment={currentAlignment}
            align={(value) => {
              if (value !== currentAlignment) apply(alignCells(sheet, selection, value));
            }}
          />
          <div
            className="zt-grid-scroll zt-scroll"
            ref={grid}
            onPointerMove={drag}
            onPointerUp={() => (dragging.current = undefined)}
            onPointerCancel={() => (dragging.current = undefined)}
            onLostPointerCapture={() => (dragging.current = undefined)}
            onDragStart={(e) => e.preventDefault()}
          >
            <table aria-label="表格数据">
              <thead>
                <tr>
                  <th>
                    <button
                      type="button"
                      title="选择整张表格"
                      aria-label="选择整张表格"
                      onClick={() => {
                        select(origin);
                        extend({ row: rows.length - 1, column: width - 1 });
                      }}
                    >
                      <Table2 size={14} />
                    </button>
                  </th>
                  {rows[0].map((_, column) => (
                    <th key={column} data-active={column >= selection.left && column <= selection.right}>
                      <button
                        type="button"
                        aria-label={'选择第 ' + columnName(column) + ' 列'}
                        onClick={() => {
                          select({ row: 0, column });
                          extend({ row: rows.length - 1, column });
                        }}
                      >
                        {columnName(column)}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row} data-header={row < header}>
                    <th data-active={row >= selection.top && row <= selection.bottom}>
                      <button
                        type="button"
                        aria-label={'选择第 ' + (row + 1) + ' 行'}
                        onClick={() => {
                          select({ row, column: 0 });
                          extend({ row, column: width - 1 });
                        }}
                      >
                        {row < header ? (header === 1 ? '表头' : '表头' + (row + 1)) : row + 1}
                      </button>
                    </th>
                    {rows[row].map((value, column) => renderCell(value, row, column))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="zt-grid-help">
            <span className="zt-cell-address">{field}</span>
            {problem || error ? (
              <span className="zt-error" role="alert">
                {problem || error}
              </span>
            ) : (
              <span>
                {diagonal
                  ? '点击斜线上方或下方编辑文字。移除斜线会保留两侧文字。'
                  : !single
                    ? '合并会保留所有文字。选择「撤销」可还原各单元格的内容。'
                    : selectedCell
                      ? '拆分后，文字将保留在左上角。'
                      : '拖选相邻单元格即可合并，也可以粘贴 Excel 或 WPS 数据。'}
              </span>
            )}
            {pages > 1 && (
              <div className="zt-page-tools">
                <IconButton
                  label="上一页数据"
                  disabled={!page}
                  onClick={() => focus({ row: starts[page - 1], column: cell.column })}
                >
                  <ChevronLeft size={14} />
                </IconButton>
                {page + 1} / {pages}
                <IconButton
                  label="下一页数据"
                  disabled={page === pages - 1}
                  onClick={() => focus({ row: starts[page + 1], column: cell.column })}
                >
                  <ChevronRight size={14} />
                </IconButton>
              </div>
            )}
            <span>
              {header > 1 && header + ' 行表头 · '}
              {rows.length - header} 行数据 · {width} 列
            </span>
          </div>
        </div>
        <footer>
          <button type="button" onClick={close}>
            取消
          </button>
          <button className="zt-primary" type="submit" data-guide="add-表格" disabled={!name.trim() || !!problem}>
            {insert ? '插入表格' : table ? '确定' : '添加到表格库'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
