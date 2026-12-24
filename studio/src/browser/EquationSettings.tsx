import * as React from 'react';
import { Settings } from 'lucide-react';
import type { ThesisBlock } from '../common/protocol';
import { BlockEditor, Formula } from './BlockEditor';
import {
  ResourceEmpty,
  ResourceLocation,
  placementHint,
  resourceHint,
  startReferenceDrag,
  Unused,
  type LibraryProps,
  type libraryBlocks,
} from './ResourceItems';
import { IconButton } from './ui';

export function Equations({
  paper,
  filter,
  entries,
  go,
  change,
  validateName,
}: LibraryProps & {
  entries: ReturnType<typeof libraryBlocks>;
  go: (id: string, line?: number) => void;
}) {
  const [dialog, show] = React.useState<{ block: ThesisBlock; preview: boolean }>();
  return (
    <div className="zt-equations zt-scroll" data-section="manuscript">
      {entries.map(({ block, placements }) => (
        <div
          key={block.key}
          className="zt-eq-item"
          onContextMenu={(event) => {
            event.preventDefault();
            show({ block, preview: false });
          }}
        >
          <div className="zt-resource-row">
            <button
              type="button"
              draggable
              className="zt-resource-link"
              data-guide="place-公式"
              onDragStart={(event) => startReferenceDrag(event, { key: block.key, block: true })}
              aria-label={'预览公式 ' + block.name}
              aria-description={placements.length ? undefined : '正文尚未使用这条公式'}
              title={resourceHint('公式', block.name, true)}
              onClick={() => show({ block, preview: true })}
            >
              <span className="zt-resource-body">
                <span className="zt-equation-title">
                  <span className="zt-resource-name">{block.name}</span>
                  {!placements.length && <Unused label="正文尚未使用这条公式" />}
                </span>
                <Formula tex={block.source} />
              </span>
            </button>
            <IconButton
              label={'公式设置 ' + block.name}
              title="编辑公式名称和内容"
              onClick={() => show({ block, preview: false })}
            >
              <Settings size={15} />
            </IconButton>
          </div>
          {placements.map(({ chapter, chapterLabel, line, target, index }) => (
            <button
              key={target.key + line}
              type="button"
              className="zt-equation-location"
              data-guide="cite-公式"
              draggable
              title={placementHint('公式', chapterLabel)}
              onClick={() => go(chapter.id, line)}
              onDragStart={(event) => startReferenceDrag(event, { key: target.key })}
            >
              {placements.length > 1 && <span className="zt-resource-index">{index}.</span>}
              <ResourceLocation chapterLabel={chapterLabel} />
            </button>
          ))}
        </div>
      ))}
      {!entries.length && <ResourceEmpty page="公式" filter={filter} />}
      {dialog && (
        <BlockEditor
          paper={paper}
          change={change}
          validateName={validateName}
          kind="equation"
          {...dialog}
          close={() => show(undefined)}
        />
      )}
    </div>
  );
}
