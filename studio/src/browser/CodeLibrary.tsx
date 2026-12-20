import * as React from 'react';
import { Code2 } from 'lucide-react';
import type { ThesisBlock } from '../common/protocol';
import { BlockEditor, languageLabel } from './BlockEditor';
import { LibraryEntry, ResourceEmpty, type libraryBlocks, type LibraryProps } from './ResourceItems';

export function CodeLibrary({
  paper,
  filter,
  entries,
  change,
  validateName,
}: LibraryProps & { entries: ReturnType<typeof libraryBlocks> }) {
  const [dialog, show] = React.useState<{ block: ThesisBlock; preview: boolean }>();
  return (
    <>
      {entries.map(({ block, placements }) => (
        <LibraryEntry
          key={block.key}
          kind="代码"
          name={block.name}
          reference={block.key}
          detail={languageLabel(block.language) + ' · ' + block.source.trimEnd().split('\n').length + ' 行'}
          used={placements.length > 0}
          preview={() => show({ block, preview: true })}
          settings={() => show({ block, preview: false })}
        >
          <Code2 size={18} />
        </LibraryEntry>
      ))}
      {!entries.length && <ResourceEmpty page="代码" filter={filter} />}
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
