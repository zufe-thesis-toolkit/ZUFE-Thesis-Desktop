import * as React from 'react';
import { AlignCenter, AlignLeft, AlignRight, TableCellsMerge, TableCellsSplit } from 'lucide-react';
import type { CellAlignment } from '../common/protocol';
import type { Direction } from './table-grid';

type Props = {
  resize: (axis: 'row' | 'column', add: boolean) => void;
  removeRow: boolean;
  removeColumn: boolean;
  merge?: () => void;
  split?: () => void;
  diagonal?: Direction;
  setRule?: (value?: Direction) => void;
  alignment?: CellAlignment;
  align: (value: CellAlignment) => void;
};

const alignments = [
  ['left', '左对齐', AlignLeft],
  ['center', '居中', AlignCenter],
  ['right', '右对齐', AlignRight],
] as const;
const rules = [
  ['down', '下斜线', '从左上角到右下角'],
  ['up', '上斜线', '从左下角到右上角'],
  [undefined, '无斜线', '移除斜线并保留两侧文字'],
] as const;
const sizes = [
  ['row', true, '加行', '在所选区域下方插入一行'],
  ['row', false, '删行', '删除当前行'],
  ['column', true, '加列', '在所选区域右侧插入一列'],
  ['column', false, '删列', '删除当前列'],
] as const;

function CellIcon({ axis, add, rule }: { axis?: 'row' | 'column'; add?: boolean; rule?: Direction }) {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      {axis ? (
        <>
          <path d="M11 20H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v6" />
          <path d={axis === 'row' ? 'M2 9h20M2 14h10' : 'M9 4v16M15 4v8'} />
          <path className={add ? 'zt-add-line' : ''} d={add ? 'M14 18h8M18 14v8' : 'M14 18h8'} />
        </>
      ) : (
        <>
          <rect x="2" y="4" width="20" height="16" rx="1.5" />
          {rule && <path d={rule === 'down' ? 'M3 5l18 14' : 'M3 19L21 5'} />}
        </>
      )}
    </svg>
  );
}

export function TableTools(props: Props) {
  return (
    <div className="zt-table-tools" onMouseDown={(e) => e.preventDefault()}>
      <div role="group" aria-label="行和列">
        {sizes.map(([axis, add, title, hint]) => (
          <button
            key={title}
            type="button"
            title={hint}
            onClick={() => props.resize(axis, add)}
            disabled={!add && !(axis === 'row' ? props.removeRow : props.removeColumn)}
          >
            <CellIcon axis={axis} add={add} />
            {title}
          </button>
        ))}
      </div>
      <div role="group" aria-label="单元格">
        <button
          type="button"
          aria-label="合并单元格"
          disabled={!props.merge}
          onClick={props.merge}
          title="拖选相邻单元格后合并，保留所有文字"
        >
          <TableCellsMerge size={22} />
          合并
        </button>
        <button
          type="button"
          aria-label="拆分单元格"
          disabled={!props.split}
          onClick={props.split}
          title="按原有行列拆分，文字保留在左上角"
        >
          <TableCellsSplit size={22} />
          拆分
        </button>
      </div>
      <div role="group" aria-label="斜线表头">
        {rules.map(([rule, title, hint]) => (
          <button
            key={title}
            type="button"
            title={hint}
            disabled={!props.setRule || (!rule && !props.diagonal)}
            aria-pressed={!!rule && props.diagonal === rule}
            onClick={() => props.setRule?.(rule)}
          >
            <CellIcon rule={rule} />
            {title}
          </button>
        ))}
      </div>
      <div role="group" aria-label="单元格对齐">
        {alignments.map(([value, title, Icon]) => (
          <button
            key={value}
            type="button"
            aria-label={title}
            title={props.diagonal ? '斜线两侧的文字自动对齐' : title}
            disabled={!!props.diagonal}
            aria-pressed={!props.diagonal && props.alignment === value}
            onClick={() => props.align(value)}
          >
            <Icon size={21} />
            {title}
          </button>
        ))}
      </div>
    </div>
  );
}
