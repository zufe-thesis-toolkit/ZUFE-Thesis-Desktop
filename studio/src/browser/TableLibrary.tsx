import * as React from 'react';
import type { ThesisTable } from '../common/protocol';
import { LibraryEntry, libraryTables, type LibraryProps } from './ResourceItems';
import { TableEditor, TablePreview } from './TableEditor';
import { Empty } from './ui';

export function TableLibrary({ paper, targets, filter, change, validateName }: LibraryProps) {
  const [dialog, show] = React.useState<{ mode: 'edit' | 'preview'; table: ThesisTable }>();
  const entries = libraryTables(paper, targets, filter);
  return (
    <>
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
      {!entries.length && <Empty>{filter ? '未找到匹配表格' : '暂无表格'}</Empty>}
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
