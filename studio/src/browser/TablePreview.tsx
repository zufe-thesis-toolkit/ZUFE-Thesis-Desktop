import * as React from 'react';
import katex from 'katex';
import { formulas } from '../common/inline-math';
import type { ThesisTable } from '../common/protocol';
import { cellIndex, headerRows } from '../common/table-layout';
import type { Direction } from './table-grid';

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
  limit = thumbnail ? 5 : Infinity,
  display,
}: {
  table: ThesisTable;
  thumbnail?: boolean;
  limit?: number;
  display?: (text: string) => string;
}) {
  const width = table.rows[0].length;
  const columns = Math.min(width, limit);
  const height = Math.min(table.rows.length, limit);
  const header = Math.min(headerRows(table.cells), height);
  const owner = React.useMemo(
    () => cellIndex(table.cells, width, height, columns),
    [table.cells, width, height, columns],
  );
  const text = (value: string) => (thumbnail ? <span /> : <CellValue value={display?.(value) ?? value} />);
  function row(r: number) {
    const Tag = r < header ? 'th' : 'td';
    return (
      <tr key={r}>
        {table.rows[r].slice(0, columns).map((value, c) => {
          const cell = owner(r, c);
          if (cell && (cell.row !== r || cell.column !== c)) return null;
          const diagonal = cell?.diagonal;
          return (
            <Tag
              key={c}
              style={{ textAlign: table.alignment?.[r]?.[c] ?? 'left' }}
              rowSpan={Math.min(cell?.rowSpan ?? 1, height - r)}
              colSpan={Math.min(cell?.colSpan ?? 1, columns - c)}
            >
              {diagonal ? (
                <Diagonal direction={diagonal.direction} upper={text(diagonal.upper)} lower={text(value)} />
              ) : (
                text(value)
              )}
            </Tag>
          );
        })}
      </tr>
    );
  }
  return (
    <div className="zt-table-preview zt-scroll" data-thumbnail={thumbnail} aria-hidden={thumbnail || undefined}>
      <table aria-label={table.name}>
        <thead>{Array.from({ length: header }, (_, i) => row(i))}</thead>
        <tbody>{Array.from({ length: height - header }, (_, i) => row(i + header))}</tbody>
      </table>
    </div>
  );
}

export function Diagonal({
  direction,
  upper,
  lower,
}: {
  direction: Direction;
  upper: React.ReactNode;
  lower: React.ReactNode;
}) {
  return (
    <div className="zt-diagonal" data-direction={direction}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path
          d={direction === 'down' ? 'M0 0L100 100' : 'M0 100L100 0'}
          stroke="currentColor"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div>{upper}</div>
      <div>{lower}</div>
    </div>
  );
}
