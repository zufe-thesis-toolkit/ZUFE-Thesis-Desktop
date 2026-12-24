import { Search } from 'lucide-react';
import * as React from 'react';
import { visibleChapters } from '../common/document';
import { chapterLabel, sections, sectionPath } from '../common/numbering';
import type { Paper, Chapter } from '../common/protocol';
import { IconButton } from './ui';
import { bibFile, type Editors } from './groups';

export function Icon({ name }: { name: string }) {
  return <i aria-hidden="true" className={'codicon codicon-' + name} />;
}
type Navigation = {
  paper: Paper;
  editors: Editors;
  select: (index: number, id: string, line?: number, title?: string) => void;
  close: (index: number, id: string) => void;
  dirty: Map<string, 'added' | 'dirty'>;
};
function label(paper: Paper, id: string) {
  if (id === bibFile) return 'references.bib';
  const chapter = paper.chapters.find((c) => c.id === id);
  return chapter ? chapterLabel(paper, chapter) : '未命名章节';
}
function FileIcon({ id }: { id: string }) {
  return <Icon name={id === bibFile ? 'book' : 'markdown'} />;
}
function CloseTab({ name, dirty, close }: { name: string; dirty?: 'added' | 'dirty'; close: () => void }) {
  return (
    <IconButton
      label={'关闭 ' + name}
      title={dirty ? '关闭标签，保留尚未保存的更改' : '关闭此标签，内容仍保留在论文中'}
      onClick={close}
    >
      {dirty && <span className="zt-dot" data-state={dirty} title={dirty === 'added' ? '新增' : '未保存'} />}
      <Icon name="close" />
    </IconButton>
  );
}
const dragType = 'application/x-zufe-tab';
export function TabBar({
  paper,
  editors,
  select,
  close,
  dirty,
  index,
  split,
  drop,
}: Navigation & {
  index: number;
  split: () => void;
  drop: (id: string, from: number, before?: string) => void;
}) {
  const { active, tabs } = editors.groups[index];
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [active, tabs]);
  return (
    <div
      className="zt-pane-bar"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes(dragType)) event.preventDefault();
      }}
      onDrop={(event) => {
        const value = event.dataTransfer.getData(dragType);
        if (!value) return;
        event.preventDefault();
        drop(
          value.slice(1),
          Number(value[0]),
          (event.target as Element).closest<HTMLElement>('[data-tab]')?.dataset.tab,
        );
      }}
    >
      <div
        className="zt-tab-list"
        role="tablist"
        aria-label={'编辑器组 ' + (index + 1)}
        onWheel={(event) => {
          event.currentTarget.scrollLeft += event.deltaY;
        }}
      >
        {tabs.map((id) => (
          <div
            key={id}
            data-tab={id}
            data-active={id === active}
            ref={id === active ? ref : null}
            className="zt-tab"
            draggable
            onDragStart={(event) => event.dataTransfer.setData(dragType, String(index) + id)}
            onAuxClick={(e) => {
              if (e.button === 1) close(index, id);
            }}
          >
            <button
              role="tab"
              aria-selected={id === active}
              title={label(paper, id) + '。拖动标签可调整顺序或移到另一栏。'}
              onClick={() => select(index, id)}
            >
              <FileIcon id={id} />
              <span className="zt-truncate">{label(paper, id)}</span>
            </button>
            <CloseTab name={label(paper, id)} dirty={dirty.get(id)} close={() => close(index, id)} />
          </div>
        ))}
      </div>
      {editors.groups.length === 1 && active && (
        <IconButton label="向右拆分编辑器" title="在右侧再打开一栏，同时编辑两章" onClick={split}>
          <Icon name="split-horizontal" />
        </IconButton>
      )}
    </div>
  );
}
export function Breadcrumbs({
  paper,
  chapter,
  line,
  visit,
}: {
  paper: Paper;
  chapter: Chapter;
  line: number;
  visit: (line: number, title: string) => void;
}) {
  const crumbs = React.useMemo(() => sectionPath(paper, chapter, line), [paper, chapter, line]);
  return (
    <nav aria-label="当前位置" className="zt-crumbs">
      {chapter.detached && (
        <span className="zt-outside" title="拖到大纲中的正文位置即可加入">
          <Icon name="warning" />
          未进入文章
        </span>
      )}
      {crumbs.map(({ line, title, label, depth }, i) => (
        <React.Fragment key={depth}>
          {i > 0 && <Icon name="chevron-right" />}
          <button title={'转到“' + label + '”的开头'} onClick={() => visit(line, title)}>
            <Icon name={i ? 'symbol-key' : 'markdown'} />
            <span className="zt-truncate">{label}</span>
          </button>
        </React.Fragment>
      ))}
    </nav>
  );
}
export function JumpTo({
  paper,
  go,
  close,
}: {
  paper: Paper;
  go: (id: string, line: number, title: string) => void;
  close: () => void;
}) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  const [query, search] = React.useState('');
  const [active, choose] = React.useState(0);
  const matches = React.useMemo(
    () =>
      [...visibleChapters(paper), ...paper.chapters.filter((c) => c.detached)]
        .flatMap((c) => sections(paper, c).map((s) => ({ ...s, id: c.id, chapter: chapterLabel(paper, c) })))
        .filter((s) => s.label.toLowerCase().includes(query.trim().toLowerCase())),
    [paper, query],
  );
  React.useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  React.useEffect(() => {
    // Chromium may return a promise here. Only functions can be React cleanups.
    dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [active, query]);
  const select = (item: (typeof matches)[number]) => {
    close();
    go(item.id, item.line, item.title);
  };
  return (
    <dialog
      ref={dialog}
      className="zt-modal zt-quick"
      aria-label="转到章节"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDownCapture={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault();
          e.stopPropagation();
          close();
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <label className="zt-quick-field">
        <Search size={15} aria-hidden="true" />
        <input
          aria-label="搜索论文中的章节"
          autoFocus
          placeholder="搜索论文中的章节"
          value={query}
          onChange={(e) => {
            search(e.target.value);
            choose(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !matches.length) return;
            if (e.key === 'Enter' && matches[active]) {
              e.preventDefault();
              e.stopPropagation();
              select(matches[active]);
            }
            if (['ArrowUp', 'ArrowDown'].includes(e.key)) {
              e.preventDefault();
              choose((active + (e.key === 'ArrowUp' ? -1 : 1) + matches.length) % matches.length);
            }
          }}
        />
      </label>
      <div role="listbox" className="zt-scroll">
        {matches.map((s, i) => (
          <button
            key={i}
            data-heading={s.title}
            role="option"
            aria-selected={i === active}
            onClick={() => select(s)}
          >
            <Icon name={s.depth === 1 ? 'markdown' : 'symbol-key'} />
            <span className="zt-truncate">{s.label}</span>
            {s.depth > 1 && <small className="zt-truncate">{s.chapter}</small>}
          </button>
        ))}
        {!matches.length && <p className="zt-empty">没有匹配的标题</p>}
      </div>
    </dialog>
  );
}
