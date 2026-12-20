import * as React from 'react';
import { Code2 } from 'lucide-react';
import type { ThesisBlock } from '../common/protocol';
import { BlockEditor, languageLabel } from './BlockEditor';
import { LibraryEntry, libraryBlocks, type LibraryProps, type ResourceItem } from './ResourceItems';
import { Empty } from './ui';

export function CodeLibrary({
  paper,
  filter,
  items,
  change,
  validateName,
}: LibraryProps & { items: ResourceItem[] }) {
  const [dialog, show] = React.useState<{ block: ThesisBlock; preview: boolean }>();
  const entries = libraryBlocks(paper, items, 'code', filter);
  return (
    <>
      {entries.map(({ block, placements }) => (
        <LibraryEntry
          key={block.key}
          kind="代码"
          name={block.name}
          reference={block.key}
          detail={languageLabel(block.language)}
          used={placements.length > 0}
          preview={() => show({ block, preview: true })}
          settings={() => show({ block, preview: false })}
        >
          <Code2 size={18} />
        </LibraryEntry>
      ))}
      {!entries.length && <Empty>{filter ? '未找到匹配代码' : '暂无代码'}</Empty>}
      {dialog && (
        <BlockEditor
          paper={paper}
          change={change}
          validateName={validateName}
          kind="code"
          {...dialog}
          close={() => show(undefined)}
        />
      )}
    </>
  );
}
