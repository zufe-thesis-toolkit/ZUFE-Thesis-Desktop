import * as React from 'react';
import { ArrowUpRight, Trash2 } from 'lucide-react';
import type { Target } from '../common/protocol';
import { IconButton } from './ui';
import { startReferenceDrag, Unused } from './ResourceItems';

export function CitationList({
  entries,
  usedKeys,
  openSource,
  remove,
  view,
}: {
  entries: Target[];
  usedKeys: Set<string>;
  openSource: (line?: number) => void;
  remove: (target: Target) => void;
  view: (target: Target) => void;
}) {
  return (
    <ol className="zt-citations" aria-label="文献条目">
      {entries.map((t, i) => {
        const [title, ...details] = t.title.split(' · ');
        return (
          <li className="zt-entry" key={t.key + i}>
            <button
              type="button"
              className="zt-citation"
              title={'单击查看文献详情。拖到正文中或输入 @' + t.key + ' 即可引用。'}
              draggable
              onDragStart={(event) => startReferenceDrag(event, { key: t.key, image: false })}
              onClick={() => view(t)}
            >
              <span className="zt-citation-head">
                <span className="zt-citation-title">{title}</span>
                {!usedKeys.has(t.key) && <Unused label="正文尚未引用这条文献" />}
              </span>
              {details.length > 0 && <span className="zt-citation-details">{details.join(' · ')}</span>}
              <span className="zt-citation-key zt-truncate">@{t.key}</span>
            </button>
            <div className="zt-tools">
              <IconButton label="查看源码" title="在 BibTeX 源码中定位这条文献" onClick={() => openSource(t.line)}>
                <ArrowUpRight size={14} />
              </IconButton>
              <IconButton label="删除文献" title="从文献库中删除这条文献" onClick={() => remove(t)}>
                <Trash2 size={13} />
              </IconButton>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
