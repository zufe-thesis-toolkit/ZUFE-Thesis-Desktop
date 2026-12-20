import * as React from 'react';
import type { ThesisTable } from '../common/protocol';
import { LibraryEntry, ResourceEmpty, type libraryTables, type LibraryProps } from './ResourceItems';
import { TableEditor, TablePreview } from './TableEditor';

export function TableLibrary({
  paper,
  entries,
  filter,
  change,
  validateName,
}: LibraryProps & { entries: ReturnType<typeof libraryTables> }) {
  const [dialog, show] = React.useState<{ mode: 'edit' | 'preview'; table: ThesisTable }>();
  return (
    <>
      {entries.map(({ table, used }) => (
        <LibraryEntry
          key={table.key}
          kind="表格"
          name={table.name}
          detail={table.rows.length - 1 + ' 行数据 · ' + table.rows[0].length + ' 列'}
          reference={table.key}
          used={used}
          preview={() => show({ mode: 'preview', table })}
          settings={() => show({ mode: 'edit', table })}
        >
          <TablePreview table={table} thumbnail />
        </LibraryEntry>
      ))}
      {!entries.length && <ResourceEmpty page="表格" filter={filter} />}
      {dialog && (
        <TableEditor
          paper={paper}
          change={change}
          validateName={validateName}
          {...dialog}
          close={() => show(undefined)}
        />
      )}
    </>
  );
}
