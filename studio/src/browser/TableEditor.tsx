import * as React from 'react';
import { FileUp, Plus, Minus, Redo2, Undo2, Table2, ChevronLeft, ChevronRight } from 'lucide-react';
import katex from 'katex';
import { formulas } from '../common/inline-math';
import { parseTableRows, setTableCaption, upsertTable } from '../common/document';
import type { Paper, Target, ThesisTable } from '../common/protocol';
import { Modal, IconButton, errorText } from './ui';
import { columnName, resizeGrid, writeCells, type Grid, type Cell } from './table-grid';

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

export function TablePreview({ table, thumbnail = false }: { table: ThesisTable; thumbnail?: boolean }) {
  const rows = thumbnail ? table.rows.slice(0, 5) : table.rows;
  const cells = (row: string[], Tag: 'td' | 'th') =>
    (thumbnail ? row.slice(0, 5) : row).map((cell, i) => (
      <Tag key={i}>{thumbnail ? <span /> : <CellValue value={cell} />}</Tag>
    ));
  return (
    <div className="zt-table-preview zt-scroll" data-thumbnail={thumbnail} aria-hidden={thumbnail || undefined}>
      <table aria-label={table.name}>
        <thead>
          <tr>{cells(rows[0], 'th')}</tr>
        </thead>
        <tbody>
          {rows.slice(1).map((row, i) => (
            <tr key={i}>{cells(row, 'td')}</tr>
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
};

export function TableEditor(props: Options) {
  const { table, target, close, mode, change, paper } = props;
  const [editing, edit] = React.useState(mode === 'edit');
  const [caption, setCaption] = React.useState(target?.title ?? '');
  const [error, report] = React.useState('');
  if (mode === 'caption' && target)
    return (
      <Modal title="编辑表注" onClose={close}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            try {
              if (caption.trim() !== target.title) change(setTableCaption(paper, target, caption.trim()));
              close();
            } catch (e) {
              report(errorText(e));
            }
          }}
        >
          <div className="zt-modal-body zt-stack">
            {table && <TablePreview table={table} />}
            <label className="zt-field">
              表注
              <input
                data-focus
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
            <button type="submit" className="zt-primary">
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
          <TablePreview table={table} />
          <div className="zt-table-meta">
            <span>@{table.key}</span>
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
  return <GridForm {...props} />;
}

const origin = { row: 0, column: 0 };
const rowsPerPage = (values: Grid) => Math.max(1, Math.min(100, Math.floor(800 / values[0].length)));
function initialKey(paper: Paper) {
  const used = new Set(paper.tables?.map((t) => t.key.toLowerCase()));
  for (let n = 1; ; n++) {
    const id = 'table' + n;
    if (!used.has('tbl-' + id)) return id;
  }
}

function GridForm({ paper, table, change, close, pasted, insert }: Options) {
  const [name, rename] = React.useState(table?.name ?? '');
  const [suffix, setSuffix] = React.useState(() => table?.key.replace(/^tbl-/, '') ?? initialKey(paper));
  const [rows, update] = React.useState<Grid>(
    () => table?.rows ?? pasted ?? Array.from({ length: 4 }, () => ['', '', '']),
  );
  const [cell, select] = React.useState<Cell>(origin);
  const [error, report] = React.useState('');
  const file = React.useRef<HTMLInputElement>(null);
  const grid = React.useRef<HTMLDivElement>(null);
  const history = React.useRef<{ past: Grid[]; future: Grid[]; typing?: Cell }>({ past: [], future: [] });
  const width = rows[0].length;
  // Keep the number of live input fields bounded on large spreadsheet pastes.
  // The first row remains editable on every page.
  const pageSize = rowsPerPage(rows);
  const pages = Math.ceil((rows.length - 1) / pageSize);
  const [requestedPage, setPage] = React.useState(0);
  const page = Math.min(pages - 1, requestedPage);
  const first = 1 + page * pageSize;
  const visibleRows = [rows[0], ...rows.slice(first, first + pageSize)];
  const key = table && suffix === table.key.replace(/^tbl-/, '') ? table.key : 'tbl-' + suffix;
  const problem =
    key !== table?.key && !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(suffix)
      ? '引用名需以英文字母开头，可使用数字、短横线和下划线。'
      : paper.tables?.some((t) => t.key !== table?.key && t.key.toLowerCase() === key.toLowerCase())
        ? '引用名已被使用，请更换。'
        : '';

  const focus = (next: Cell, values = rows) => {
    const row = Math.min(Math.max(0, next.row), values.length - 1);
    const column = Math.min(Math.max(0, next.column), values[0].length - 1);
    if (row > 0) setPage(Math.floor((row - 1) / rowsPerPage(values)));
    else if (values !== rows) setPage(0);
    select({ row, column });
    requestAnimationFrame(() =>
      grid.current?.querySelector<HTMLInputElement>('[data-at="' + row + '-' + column + '"]')?.focus(),
    );
  };
  const apply = (next: Grid, to?: Cell, typing?: Cell) => {
    const h = history.current;
    if (!typing || h.typing?.row !== typing.row || h.typing?.column !== typing.column) {
      h.past.push(rows);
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
    (redo ? h.past : h.future).push(rows);
    h.typing = undefined;
    report('');
    update(next);
    focus(cell, next);
  };
  function resize(axis: 'row' | 'column', add: boolean) {
    const next = resizeGrid(rows, cell, axis, add);
    apply(next, { ...cell, [axis]: cell[axis] + Number(add) });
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
    if (e.key === 'Enter' || e.key === 'ArrowDown') row += e.key === 'Enter' && e.shiftKey ? -1 : 1;
    else if (e.key === 'ArrowUp') row--;
    else if (!e.shiftKey && e.key === 'ArrowLeft' && !input.selectionEnd) column--;
    else if (!e.shiftKey && e.key === 'ArrowRight' && input.selectionStart === input.value.length) column++;
    else return;
    e.preventDefault();
    if (e.key === 'Enter' && row === rows.length) resize('row', true);
    else focus({ row, column });
  }
  const field = columnName(cell.column) + (cell.row + 1);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (problem || !name.trim()) return;
    try {
      const next = upsertTable(paper, { key, name: name.trim(), rows }, table?.key);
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
                required
                placeholder="例如 样本描述统计"
                value={name}
                onChange={(e) => {
                  rename(e.currentTarget.value);
                  report('');
                }}
              />
            </label>
            <label className="zt-field">
              引用名
              <span className="zt-image-reference">
                <span aria-hidden="true">@tbl-</span>
                <input
                  aria-label="引用名"
                  aria-invalid={!!problem}
                  required
                  autoComplete="off"
                  spellCheck={false}
                  value={suffix}
                  onChange={(e) => {
                    setSuffix(e.currentTarget.value);
                    report('');
                  }}
                />
              </span>
            </label>
          </div>
          <div className="zt-grid-tools">
            <span className="zt-cell-address">{field}</span>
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
                  apply(values, origin);
                  if (!name) rename(f.name.replace(/\.[^.]+$/, ''));
                } catch (err) {
                  report(errorText(err));
                }
              }}
            />
          </div>
          <div className="zt-grid-scroll zt-scroll" ref={grid}>
            <table aria-label="表格数据">
              <thead>
                <tr>
                  <th>
                    <Table2 size={14} />
                  </th>
                  {rows[0].map((_, column) => (
                    <th key={column} data-active={column === cell.column}>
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
                      <th data-active={row === cell.row}>{row ? row + 1 : '表头'}</th>
                      {values.map((value, column) => {
                        const point = { row, column };
                        const address = columnName(column) + (row + 1);
                        return (
                          <td key={column}>
                            <input
                              data-at={row + '-' + column}
                              aria-label={address}
                              title={value || address}
                              value={value}
                              spellCheck={false}
                              autoComplete="off"
                              placeholder={row ? '' : '列名'}
                              onFocus={() => select(point)}
                              onBlur={() => {
                                history.current.typing = undefined;
                              }}
                              onChange={(e) =>
                                apply(writeCells(rows, point, [[e.currentTarget.value]]), undefined, point)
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
                                      ? data
                                      : writeCells(rows, point, data),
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
              <span>第一行为表头，可直接粘贴 Excel 或 WPS 单元格。</span>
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
          <button className="zt-primary" type="submit" disabled={!name.trim() || !!problem}>
            {insert ? '插入表格' : table ? '确定' : '添加到表格库'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
