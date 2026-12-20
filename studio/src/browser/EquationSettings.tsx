import * as React from 'react';
import { Settings } from 'lucide-react';
import type { ThesisBlock } from '../common/protocol';
import { BlockEditor, Formula } from './BlockEditor';
import { libraryBlocks, startReferenceDrag, Unused, type LibraryProps, type ResourceItem } from './ResourceItems';
import { Empty, IconButton } from './ui';

export function Equations({
  paper,
  filter,
  items,
  go,
  change,
  validateName,
}: LibraryProps & {
  items: ResourceItem[];
  go: (id: string, line?: number) => void;
}) {
  const [dialog, show] = React.useState<{ block: ThesisBlock; preview: boolean }>();
  const entries = libraryBlocks(paper, items, 'equation', filter);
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
              onDragStart={(event) => startReferenceDrag(event, { key: block.key, block: true })}
              aria-label={'预览公式 ' + block.name}
              title={'预览「' + block.name + '」 · 拖到编辑区插入'}
              onClick={() => show({ block, preview: true })}
            >
              <span className="zt-resource-body">
                <span className="zt-resource-name">{block.name}</span>
                <Formula tex={block.source} />
              </span>
              {!placements.length && <Unused label="正文尚未使用这条公式" />}
            </button>
            <IconButton label={'公式设置 ' + block.name} onClick={() => show({ block, preview: false })}>
              <Settings size={15} />
            </IconButton>
          </div>
          {placements.map(({ chapter, chapterLabel, line, target, index }) => (
            <button
              key={target.key + line}
              type="button"
              className="zt-equation-location"
              draggable
              title={'转到' + chapterLabel + ' · 第 ' + line + ' 行 · 拖到编辑区引用'}
              onClick={() => go(chapter.id, line)}
              onDragStart={(event) => startReferenceDrag(event, { key: target.key })}
            >
              <span className="zt-truncate">
                {placements.length > 1 && index + '. '}
                {chapterLabel}
              </span>
              <span>第 {line} 行</span>
            </button>
          ))}
        </div>
      ))}
      {!entries.length && <Empty>{filter ? '未找到匹配公式' : '暂无独立公式'}</Empty>}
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
