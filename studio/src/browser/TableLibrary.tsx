import * as React from 'react';
import { Plus } from 'lucide-react';
import type { Paper, Target, ThesisTable } from '../common/protocol';
import { LibraryEntry, libraryTables } from './ResourceItems';
import { TableEditor, TablePreview } from './TableEditor';
import { Empty } from './ui';

type Dialog = { mode: 'create' } | { mode: 'edit' | 'preview'; table: ThesisTable };

export function TableLibrary({
  paper,
  targets,
  filter,
  change,
}: {
  paper: Paper;
  targets: Target[];
  filter: string;
  change: (paper: Paper) => void;
}) {
  const [dialog, show] = React.useState<Dialog>();
  const entries = libraryTables(paper, targets, filter);
  return (
    <>
      <button type="button" className="zt-add" onClick={() => show({ mode: 'create' })}>
        <Plus size={15} />
        新建表格
      </button>
      {entries.map(({ table, used }) => (
        <LibraryEntry
          key={table.key}
          kind="表格"
          name={table.name}
          reference={table.key}
          used={used}
          preview={() => show({ mode: 'preview', table })}
          settings={() => show({ mode: 'edit', table })}
        >
          <TablePreview table={table} thumbnail />
        </LibraryEntry>
      ))}
      {!entries.length && !!filter && <Empty>未找到匹配表格</Empty>}
      {dialog && (
        <TableEditor
          paper={paper}
          change={change}
          mode={dialog.mode}
          table={dialog.mode === 'create' ? undefined : dialog.table}
          close={() => show(undefined)}
        />
      )}
    </>
  );
}
