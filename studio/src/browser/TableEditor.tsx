import * as React from 'react';
import {
  FileUp,
  Plus,
  Minus,
  Redo2,
  Undo2,
  Table2,
  ChevronLeft,
  ChevronRight,
  AlignLeft,
  AlignCenter,
  AlignRight,
} from 'lucide-react';
import katex from 'katex';
import { formulas } from '../common/inline-math';
import { newKey, parseTableRows, setTableCaption, upsertTable } from '../common/document';
import { manuscriptNames } from '../common/names';
import type { Paper, Target, ThesisTable } from '../common/protocol';
import { Modal, IconButton, errorText } from './ui';
import {
  alignCells,
  area,
  columnName,
  resizeSheet,
  selectedAlignment,
  sheetFor,
  writeCells,
  type Grid,
  type Cell,
  type Sheet,
} from './table-grid';

function CellValue({ value }: { value: string }) {
  const math = formulas(value);
  if (!math.length) return <>{value}</>;
  let end = 0;
  const parts = math.map(({ start, end: to, latex }) => {
    const before = value.slice(end, start);
    end = to;
    try {
      const html = katex.renderToString(latex, { trust: false, maxSize: 8, maxExpand: 500, strict: 'ignore' });
      return (
        <React.Fragment key={start}>
          {before}
          <span dangerouslySetInnerHTML={{ __html: html }} />
        </React.Fragment>
      );
    } catch {
      return before + value.slice(start, to);
    }
  });
  return (
    <>
      {parts}
      {value.slice(end)}
    </>
  );
}

export function TablePreview({
  table,
  thumbnail = false,
  display,
}: {
  table: ThesisTable;
  thumbnail?: boolean;
  display?: (text: string) => string;
}) {
  const rows = thumbnail ? table.rows.slice(0, 5) : table.rows;
  const cells = (row: string[], Tag: 'td' | 'th', r: number) =>
    (thumbnail ? row.slice(0, 5) : row).map((cell, i) => (
      <Tag key={i} style={{ textAlign: table.alignment?.[r]?.[i] ?? 'left' }}>
        {thumbnail ? <span /> : <CellValue value={display?.(cell) ?? cell} />}
      </Tag>
    ));
  return (
    <div className="zt-table-preview zt-scroll" data-thumbnail={thumbnail} aria-hidden={thumbnail || undefined}>
      <table aria-label={table.name}>
        <thead>
          <tr>{cells(rows[0], 'th', 0)}</tr>
        </thead>
        <tbody>
          {rows.slice(1).map((row, i) => (
            <tr key={i}>{cells(row, 'td', i + 1)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type Options = {
  paper: Paper;
  change: (paper: Paper) => void;
  mode: 'create' | 'preview' | 'edit' | 'caption';
  close: () => void;
  table?: ThesisTable;
  target?: Target;
  pasted?: Grid;
  insert?: (key: string) => void;
  validateName?: (name: string, key: string) => string;
};

export function TableEditor(props: Options) {
  const { table, target, close, mode, change, paper } = props;
  const names = React.useMemo(() => manuscriptNames(paper), [paper]);
  const [editing, edit] = React.useState(mode === 'edit');
  const [caption, setCaption] = React.useState(() => names.display(target?.title ?? ''));
  const [error, report] = React.useState('');
  if (mode === 'caption' && target)
    return (
      <Modal title="编辑表注" onClose={close}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            try {
              if (caption.trim() !== names.display(target.title))
                change(setTableCaption(paper, target, names.encode(caption.trim())));
              close();
            } catch (e) {
              report(errorText(e));
            }
          }}
        >
          <div className="zt-modal-body zt-stack">
            {table && <TablePreview table={table} display={names.display} />}
            <label className="zt-field">
              表注
              <input
                data-focus
                data-guide="caption-input-表格"
                value={caption}
                onChange={(e) => setCaption(e.currentTarget.value)}
                placeholder="输入表格上方显示的标题"
              />
            </label>
            {error ? (
              <span className="zt-error" role="alert">
                {error}
              </span>
            ) : (
              <span className="zt-muted">只修改正文中这一处的表注。</span>
            )}
          </div>
          <footer>
            <button type="button" onClick={close}>
              取消
            </button>
            <button type="submit" className="zt-primary" data-guide="caption-save-表格">
              确定
            </button>
          </footer>
        </form>
      </Modal>
    );
  if (mode === 'preview' && !editing && table)
    return (
      <Modal wide title={'表格预览 · ' + table.name} onClose={close}>
        <div className="zt-modal-body zt-stack">
          <TablePreview table={table} display={names.display} />
          <div className="zt-table-meta">
            <span>@{table.name}</span>
            {table.rows.length - 1} 行数据 · {table.rows[0].length} 列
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
const rowsPerPage = (values: Grid) => Math.max(1, Math.min(100, Math.floor(800 / values[0].length)));
const addressOf = (row: number, column: number) => columnName(column) + (row + 1);
const alignments = [
  ['left', '左对齐', AlignLeft],
  ['center', '居中', AlignCenter],
  ['right', '右对齐', AlignRight],
] as const;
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
    ),
  );
  const { rows, alignment } = sheet;
  const [cell, select] = React.useState<Cell>(origin);
  const [last, extend] = React.useState<Cell>(origin);
  const selection = area(cell, last);
  const currentAlignment = selectedAlignment(sheet, selection);
  const dragging = React.useRef<number | undefined>(undefined);
  const [error, report] = React.useState('');
  const file = React.useRef<HTMLInputElement>(null);
  const grid = React.useRef<HTMLDivElement>(null);
  const history = React.useRef<{ past: Sheet[]; future: Sheet[]; typing?: Cell }>({ past: [], future: [] });
  const width = rows[0].length;
  // Keep the number of live input fields bounded on large spreadsheet pastes.
  // The first row remains editable on every page.
  const pageSize = rowsPerPage(rows);
  const pages = Math.ceil((rows.length - 1) / pageSize);
  const [requestedPage, setPage] = React.useState(0);
  const page = Math.min(pages - 1, requestedPage);
  const first = 1 + page * pageSize;
  const visibleRows = [rows[0], ...rows.slice(first, first + pageSize)];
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

  const focus = (next: Cell, values = rows) => {
    const row = Math.min(Math.max(0, next.row), values.length - 1);
    const column = Math.min(Math.max(0, next.column), values[0].length - 1);
    if (row > 0) setPage(Math.floor((row - 1) / rowsPerPage(values)));
    else if (values !== rows) setPage(0);
    begin({ row, column });
    requestAnimationFrame(() =>
      grid.current?.querySelector<HTMLInputElement>('[data-at="' + row + '-' + column + '"]')?.focus(),
    );
  };
  const apply = (next: Sheet, to?: Cell, typing?: Cell) => {
    const h = history.current;
    if (!typing || h.typing?.row !== typing.row || h.typing?.column !== typing.column) {
      h.past.push(sheet);
      if (h.past.length > 50) h.past.shift();
    }
    h.typing = typing;
    h.future = [];
    report('');
    update(next);
    if (to) focus(to, next.rows);
  };
  const undo = (redo = false) => {
    const h = history.current;
    const next = (redo ? h.future : h.past).pop();
    if (!next) return;
    (redo ? h.past : h.future).push(sheet);
    h.typing = undefined;
    report('');
    update(next);
    focus(cell, next.rows);
  };
  function resize(axis: 'row' | 'column', add: boolean) {
    const next = resizeSheet(sheet, cell, axis, add);
    apply(next, { ...cell, [axis]: cell[axis] + Number(add) });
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
  function move(e: React.KeyboardEvent<HTMLInputElement>, row: number, column: number) {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    const input = e.currentTarget;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && ['z', 'y'].includes(e.key.toLowerCase())) {
      e.preventDefault();
      e.stopPropagation();
      return undo(e.shiftKey || e.key.toLowerCase() === 'y');
    }
    if (mod || e.altKey) return;
    if (e.shiftKey && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const row = Math.max(
        0,
        Math.min(rows.length - 1, last.row + (e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0)),
      );
      const column = Math.max(
        0,
        Math.min(width - 1, last.column + (e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0)),
      );
      extend({ row, column });
      if (row > 0) setPage(Math.floor((row - 1) / pageSize));
      requestAnimationFrame(() =>
        grid.current
          ?.querySelector('[data-at="' + row + '-' + column + '"]')
          ?.scrollIntoView({ block: 'nearest', inline: 'nearest' }),
      );
      return;
    }
    if (e.key === 'Enter' || e.key === 'ArrowDown') row += e.key === 'Enter' && e.shiftKey ? -1 : 1;
    else if (e.key === 'ArrowUp') row--;
    else if (!e.shiftKey && e.key === 'ArrowLeft' && !input.selectionEnd) column--;
    else if (!e.shiftKey && e.key === 'ArrowRight' && input.selectionStart === input.value.length) column++;
    else return;
    e.preventDefault();
    if (e.key === 'Enter' && row === rows.length) resize('row', true);
    else focus({ row, column });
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
      const next = upsertTable(paper, { key, name: name.trim(), rows: encoded, alignment }, table?.key);
      change(next);
      close();
      insert?.(key);
    } catch (err) {
      report(errorText(err));
    }
  };
  return (
    <Modal wide title={table ? '表格设置' : pasted ? '粘贴表格' : '新建表格'} onClose={close}>
      <form className="zt-table-form" onSubmit={submit}>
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
            <div className="zt-table-alias zt-truncate" title={name.trim() ? '@' + name.trim() : undefined}>
              {name.trim() ? '@' + name.trim() : '可使用中文和空格'}
            </div>
          </div>
          <div className="zt-grid-tools">
            <span className="zt-cell-address">{field}</span>
            <div role="group" aria-label="单元格对齐" className="zt-grid-align">
              {alignments.map(([value, title, Icon]) => (
                <button
                  key={value}
                  type="button"
                  aria-label={title}
                  title={title}
                  aria-pressed={currentAlignment === value}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (currentAlignment !== value) apply(alignCells(sheet, selection, value));
                  }}
                >
                  <Icon size={16} />
                </button>
              ))}
            </div>
            <span className="zt-grid-divider" />
            <button type="button" title="在当前行下方插入" onClick={() => resize('row', true)}>
              <Plus size={14} />
              加行
            </button>
            <button
              type="button"
              disabled={rows.length <= 2 || cell.row === 0}
              onClick={() => resize('row', false)}
            >
              <Minus size={14} />
              删行
            </button>
            <span className="zt-grid-divider" />
            <button type="button" title="在当前列右侧插入" onClick={() => resize('column', true)}>
              <Plus size={14} />
              加列
            </button>
            <button type="button" disabled={width <= 1} onClick={() => resize('column', false)}>
              <Minus size={14} />
              删列
            </button>
            <span className="zt-grid-divider" />
            <IconButton label="撤销" disabled={!history.current.past.length} onClick={() => undo()}>
              <Undo2 size={15} />
            </IconButton>
            <IconButton label="重做" disabled={!history.current.future.length} onClick={() => undo(true)}>
              <Redo2 size={15} />
            </IconButton>
            <span className="zt-spacer" />
            <button type="button" onClick={() => file.current?.click()}>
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
                    <Table2 size={14} />
                  </th>
                  {rows[0].map((_, column) => (
                    <th key={column} data-active={column >= selection.left && column <= selection.right}>
                      {columnName(column)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((values, i) => {
                  const row = i ? first + i - 1 : 0;
                  return (
                    <tr key={row}>
                      <th data-active={row >= selection.top && row <= selection.bottom}>
                        {row ? row + 1 : '表头'}
                      </th>
                      {values.map((value, column) => {
                        const point = { row, column };
                        const address = addressOf(row, column);
                        const selected =
                          selection.left <= column &&
                          column <= selection.right &&
                          selection.top <= row &&
                          row <= selection.bottom;
                        return (
                          <td
                            key={column}
                            data-selection={selected}
                            aria-selected={selected}
                            data-anchor={cell.row === row && cell.column === column}
                          >
                            <input
                              data-at={row + '-' + column}
                              aria-label={address}
                              title={value || address}
                              value={value}
                              style={{ textAlign: alignment[row][column] }}
                              spellCheck={false}
                              autoComplete="off"
                              placeholder={row ? '' : '列名'}
                              onPointerDown={(event) => {
                                if (event.button !== 0) return;
                                dragging.current = event.pointerId;
                                if (event.shiftKey) {
                                  event.preventDefault();
                                  extend(point);
                                } else begin(point);
                              }}
                              onFocus={() => begin(point)}
                              onBlur={() => {
                                history.current.typing = undefined;
                              }}
                              onChange={(e) =>
                                apply(
                                  { rows: writeCells(rows, point, [[e.currentTarget.value]]), alignment },
                                  undefined,
                                  point,
                                )
                              }
                              onKeyDown={(e) => move(e, row, column)}
                              onPaste={(event) => {
                                const text = event.clipboardData.getData('text/plain');
                                if (!/[\t\r\n]/.test(text)) return;
                                event.preventDefault();
                                try {
                                  const single = !/[\n\r]/.test(text.trimEnd()) && text.includes('\t');
                                  const data = single
                                    ? [text.replace(/[\r\n]+$/, '').split('\t')]
                                    : parseTableRows(text);
                                  // Pasting a full sheet into the blank starter grid uses exactly its dimensions.
                                  apply(
                                    !single && !row && !column && rows.every((r) => r.every((v) => !v))
                                      ? sheetFor(data)
                                      : sheetFor(writeCells(rows, point, data), alignment),
                                    point,
                                  );
                                } catch (err) {
                                  report(errorText(err));
                                }
                              }}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="zt-grid-help">
            {problem || error ? (
              <span className="zt-error" role="alert">
                {problem || error}
              </span>
            ) : (
              <span>拖选多个单元格可统一对齐，也可粘贴 Excel 或 WPS 数据。</span>
            )}
            {pages > 1 && (
              <div className="zt-page-tools">
                <IconButton
                  label="上一页数据"
                  disabled={!page}
                  onClick={() => focus({ row: first - pageSize, column: cell.column })}
                >
                  <ChevronLeft size={14} />
                </IconButton>
                {page + 1} / {pages}
                <IconButton
                  label="下一页数据"
                  disabled={page === pages - 1}
                  onClick={() => focus({ row: first + pageSize, column: cell.column })}
                >
                  <ChevronRight size={14} />
                </IconButton>
              </div>
            )}
            <span>
              {rows.length - 1} 行数据 · {width} 列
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
