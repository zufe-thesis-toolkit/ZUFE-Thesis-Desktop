import * as React from 'react';
import '../../src/browser/outline.css';
import { newChapter, visibleChapters } from '../common/document';
import type { Chapter, Info, Issue, Paper, Target } from '../common/protocol';
import { Confirm, Degree, IconButton, Modal, TagField, Toggle, useStored } from './ui';

export interface Navigator {
  go: (id: string, line?: number, titleHint?: string) => void;
  active: string;
}

interface OutlineProps extends Navigator {
  cursorLine?: number;
  search?: () => void;
  paper: Paper;
  targets: Target[];
  issues: Issue[];
  change: (next: Paper) => void;
}

type ChapterAction = { kind: 'body' | 'appendix'; chapter?: Chapter };

function ChapterForm({
  action,
  close,
  apply,
}: {
  action: ChapterAction;
  close: () => void;
  apply: (title: string) => void;
}) {
  const [value, edit] = React.useState(action.chapter?.title || '');
  const noun = action.kind === 'body' ? '章节' : '附录';
  const title = value.trim();
  return (
    <Modal title={(action.chapter ? '重命名' : '新建') + noun} onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (title) apply(title);
        }}
      >
        <div className="zt-modal-body">
          <label className="zt-field">
            {noun}名称
            <input
              required
              data-focus
              value={value}
              onChange={(e) => edit(e.currentTarget.value)}
              placeholder="无需填写编号"
            />
          </label>
          {!action.chapter && action.kind === 'body' && (
            <p className="zt-chapter-tip">新章节先放在「未进入文章」。拖到正文中的位置后，章节会自动编号。</p>
          )}
        </div>
        <footer>
          <button type="button" onClick={close}>
            取消
          </button>
          <button type="submit" className="zt-primary" disabled={!title}>
            {action.chapter ? '确定' : '创建'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

export interface Heading {
  line: number;
  depth: number;
  title: string;
}

/** The source buffer omits its chapter heading. Keep physical line numbers for
 * editor jumps and skip heading-like text in fenced code and display math. */
export function headingList(text: string): Heading[] {
  const result: Heading[] = [];
  let fence = '';
  for (const [index, line] of text.split('\n').entries()) {
    if (fence) {
      if (fence === '$$' ? line.includes(fence) : line.trimStart().startsWith(fence)) fence = '';
      continue;
    }
    const opening = /^\s*(`{3,}|~{3,}|\$\$)/.exec(line)?.[1];
    if (opening) {
      if (opening !== '$$' || !line.trimStart().slice(2).includes('$$')) fence = opening;
      continue;
    }
    const match = /^(#{2,})[ \t]+(.+)/.exec(line);
    if (!match) continue;
    const title = match[2].replace(/\s*\{#[\p{L}\p{N}_.:-]+\}\s*$/u, '').trim();
    if (title) result.push({ line: index + 1, depth: match[1].length, title });
  }
  return result;
}

interface Item extends Heading {
  id: string;
  chapter?: Chapter;
  number: string;
  parent?: Item;
  children: Item[];
}

const appendixId = 'appendices';
const bibliography = 'references.bib';
type Bucket = 'body' | 'appendix' | 'detached';
type Landing = { bucket: Bucket; index: number };
const dragType = 'application/x-zufe-chapter';
const bucketOf = (c: Chapter): Bucket => (c.detached ? 'detached' : c.kind === 'appendix' ? 'appendix' : 'body');
const movable = (c?: Chapter): c is Chapter => !!c && !c.readonly && (c.kind === 'body' || c.kind === 'appendix');

function chapterTree(paper: Paper) {
  const chapters = visibleChapters(paper);
  const lists = {
    body: chapters.filter((c) => c.kind === 'body'),
    appendix: chapters.filter((c) => c.kind === 'appendix'),
    detached: paper.chapters.filter((c) => c.detached),
  };
  const fixed = (id: string, title: string): Item => ({
    id,
    title,
    line: 1,
    number: '',
    depth: 1,
    children: [],
  });
  const appendix = fixed(appendixId, '附录');
  const build = (chapter: Chapter, number = '', folder?: Item) => {
    const title =
      chapter.kind === 'abstract-cn' ? '摘要' : chapter.kind === 'abstract-en' ? 'Abstract' : chapter.title;
    const root: Item = { ...fixed(chapter.id, title || '未命名章节'), chapter, number, parent: folder };
    const stack = [root];
    // Typst only prints heading numbers down to level three. Special chapters
    // restart section numbering without a leading chapter number.
    const numbered = !!number || chapter.kind === 'conclusion' || chapter.kind === 'acknowledgements';
    const counters = [0, 0];
    for (const heading of headingList(chapter.text)) {
      while (stack.at(-1)!.depth >= heading.depth) stack.pop();
      const parent = stack.at(-1)!;
      let index = '';
      if (numbered && heading.depth <= 3) {
        if (heading.depth === 2) counters[1] = 0;
        counters[heading.depth - 2]++;
        index = [number, ...counters.slice(0, heading.depth - 1)].filter((n) => n !== '').join('.');
      }
      const item: Item = {
        ...heading,
        chapter,
        parent,
        children: [],
        number: index,
        id: parent.id + '/' + (parent.children.length + 1),
      };
      parent.children.push(item);
      stack.push(item);
    }
    return root;
  };
  const part = (kind: Chapter['kind']) => chapters.filter((c) => c.kind === kind).map((c) => build(c));
  appendix.children = lists.appendix.map((c, i) => build(c, String.fromCharCode(65 + i), appendix));
  const front = [...part('abstract-cn'), ...part('abstract-en')];
  const body = lists.body.map((c, i) => build(c, String(i + 1)));
  const back = [...part('conclusion'), fixed(bibliography, '参考文献'), appendix, ...part('acknowledgements')];
  const detached = lists.detached.map((c) => build(c));
  return { front, body, back, detached, lists, roots: [...front, ...body, ...back, ...detached] };
}

function walk(items: Item[], closed?: Set<string>): Item[] {
  return items.flatMap((item) => (closed?.has(item.id) ? [item] : [item, ...walk(item.children, closed)]));
}

function SymbolIcon({ name }: { name: string }) {
  return <span className={'codicon codicon-' + name} aria-hidden="true" />;
}

type Menu = { chapter: Chapter; x: number; y: number };
type Option = { label: string; icon: string; run: () => void };

function ChapterMenu({ menu, options, close }: { menu: Menu; options: Option[]; close: () => void }) {
  const ref = React.useRef<HTMLDialogElement>(null);
  React.useLayoutEffect(() => {
    const node = ref.current!;
    node.showModal();
    node.style.left = Math.max(4, Math.min(menu.x, window.innerWidth - node.offsetWidth - 4)) + 'px';
    node.style.top = Math.max(4, Math.min(menu.y, window.innerHeight - node.offsetHeight - 4)) + 'px';
    return () => node.close();
  }, [menu]);
  return (
    <dialog
      ref={ref}
      className="zt-chapter-menu"
      aria-label={'章节操作 ' + menu.chapter.title}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const buttons = [...e.currentTarget.querySelectorAll('button')];
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[(i + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
      }}
    >
      {options.map((option) => (
        <button
          type="button"
          key={option.label}
          onClick={() => {
            close();
            option.run();
          }}
        >
          <SymbolIcon name={option.icon} />
          {option.label}
        </button>
      ))}
    </dialog>
  );
}

const initialHeight = 68;

function SectionDivider({ height, resize }: { height: number; resize: (height: number) => void }) {
  const adjust = (value: number) => resize(Math.max(15, Math.min(85, Math.round(value))));
  return (
    <div
      role="separator"
      className="zt-outline-divider"
      aria-label="调整文章内外章节区域高度"
      aria-orientation="horizontal"
      aria-valuemin={15}
      aria-valuemax={85}
      aria-valuenow={height}
      title="拖动调整分区高度，双击恢复默认比例"
      tabIndex={0}
      onDoubleClick={() => resize(initialHeight)}
      onKeyDown={(event) => {
        switch (event.key) {
          case 'ArrowUp':
            adjust(height - 3);
            break;
          case 'ArrowDown':
            adjust(height + 3);
            break;
          case 'Home':
            adjust(15);
            break;
          case 'End':
            adjust(85);
            break;
          default:
            return;
        }
        event.preventDefault();
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.preventDefault();
      }}
      onPointerMove={(event) => {
        const target = event.currentTarget;
        if (!target.hasPointerCapture(event.pointerId)) return;
        const rect = target.parentElement!.getBoundingClientRect();
        adjust(((event.clientY - rect.top) / rect.height) * 100);
      }}
    />
  );
}

export function Outline({ paper, active, change, go, issues, targets, cursorLine, search }: OutlineProps) {
  const { chapters } = paper;
  const [action, edit] = React.useState<ChapterAction>();
  const [pending, remove] = React.useState<Chapter>();
  const [menu, setMenu] = React.useState<Menu>();
  const [height, resize] = useStored('zufe.outline.height', initialHeight);
  const [closed, setClosed] = React.useState(() => new Set<string>());
  const [focused, setFocused] = React.useState<string>();
  const [dragging, setDragging] = React.useState<Chapter>();
  const [drop, setDrop] = React.useState<Landing>();
  const tree = React.useRef<HTMLDivElement>(null);
  const restoreFocus = React.useRef<string | undefined>(undefined);
  const { roots, lists, front, body, back, detached } = React.useMemo(() => chapterTree(paper), [paper]);
  const all = React.useMemo(() => walk(roots), [roots]);
  const visible = React.useMemo(
    () =>
      walk(
        roots.filter((item) => !closed.has(item.chapter?.detached ? 'outside' : 'inside')),
        closed,
      ),
    [roots, closed],
  );
  const branches = all.filter((item) => item.children.length);
  const allClosed = branches.length > 0 && branches.every((item) => closed.has(item.id));
  let current = all.find((item) => item.id === active);
  while (current && cursorLine) {
    const child: Item | undefined = current.children.findLast((h) => h.line <= cursorLine);
    if (!child) break;
    current = child;
  }
  let selected = current;
  for (let parent = current?.parent; parent; parent = parent.parent) {
    if (closed.has(parent.id)) selected = parent;
  }
  const focusedItem =
    visible.find((item) => item.id === focused) ??
    (selected && visible.includes(selected) ? selected : visible[0]);
  const used =
    pending &&
    targets.some(
      (t) =>
        t.chapterId === pending.id && chapters.some((c) => c.id !== pending.id && c.text.includes('@' + t.key)),
    );

  const mark = (id: string, collapse: boolean) => {
    setClosed((prev) => {
      const next = new Set(prev);
      if (collapse) next.add(id);
      else next.delete(id);
      return next;
    });
  };
  const navigate = (item: Item) => {
    if (item.id === appendixId) {
      if (item.children.length) mark(item.id, !closed.has(item.id));
      else edit({ kind: 'appendix' });
      return;
    }
    if (closed.has(item.id)) mark(item.id, false);
    go(item.chapter?.id ?? item.id, item.line, item.title);
  };

  // Reorder only the draggable entries. Template-owned sections stay in place.
  // A drop index is measured in the list before removing the dragged item.
  const place = (chapter: Chapter, { bucket, index }: Landing, created = false) => {
    const siblings = lists[bucket];
    const old = siblings.indexOf(chapter);
    if (old >= 0 && (index === old || index === old + 1)) return;
    const next = chapters.filter((c) => c.id !== chapter.id);
    const remaining = siblings.filter((c) => c.id !== chapter.id);
    const before = remaining[index - (old >= 0 && old < index ? 1 : 0)];
    const last = remaining.at(-1);
    let at = before ? next.indexOf(before) : last ? next.indexOf(last) + 1 : -1;
    if (at === -1 && bucket !== 'detached') {
      at = next.findIndex(
        (c) =>
          c.kind === 'acknowledgements' ||
          (bucket === 'body' && (c.kind === 'conclusion' || c.kind === 'appendix')),
      );
    }
    const moved = chapter.kind === 'body' ? { ...chapter, detached: bucket === 'detached' } : chapter;
    next.splice(at === -1 ? next.length : at, 0, moved);
    mark(moved.detached ? 'outside' : 'inside', false);
    if (bucket === 'appendix') mark(appendixId, false);
    if (!created) restoreFocus.current = moved.id;
    change({ ...paper, chapters: next });
  };
  const transfer = (chapter: Chapter) => {
    const bucket = chapter.detached ? 'body' : 'detached';
    place(chapter, { bucket, index: lists[bucket].length });
  };
  const update = (title: string) => {
    if (!action) return;
    if (action.chapter) {
      change({
        ...paper,
        chapters: chapters.map((c) => (c.id === action.chapter?.id ? { ...c, title } : c)),
      });
    } else {
      const created = newChapter(title, action.kind, action.kind === 'body');
      const bucket = bucketOf(created);
      place(created, { bucket, index: lists[bucket].length }, true);
      go(created.id, 1, created.title);
    }
    edit(undefined);
  };

  const options = (chapter: Chapter): Option[] => {
    const kind = chapter.kind === 'body' ? 'body' : 'appendix';
    const bucket = bucketOf(chapter);
    const siblings = lists[bucket];
    const index = siblings.indexOf(chapter);
    const items: Option[] = [];
    if (kind === 'body')
      items.push({
        label: chapter.detached ? '加入文章' : '移出文章',
        icon: chapter.detached ? 'add' : 'remove',
        run: () => transfer(chapter),
      });
    if (index > 0)
      items.push({
        label: '上移',
        icon: 'arrow-up',
        run: () => place(chapter, { bucket, index: index - 1 }),
      });
    if (index < siblings.length - 1)
      items.push({
        label: '下移',
        icon: 'arrow-down',
        run: () => place(chapter, { bucket, index: index + 2 }),
      });
    items.push(
      { label: '重命名', icon: 'edit', run: () => edit({ kind, chapter }) },
      { label: '删除', icon: 'trash', run: () => remove(chapter) },
    );
    return items;
  };
  const openMenu = (chapter: Chapter, node: HTMLElement) => {
    const bounds = node.getBoundingClientRect();
    setMenu({ chapter, x: bounds.right - 20, y: bounds.bottom });
  };
  const focusItem = (item: Item) => {
    const node = tree.current?.querySelectorAll<HTMLElement>('[role=treeitem]')[visible.indexOf(item)];
    node?.focus({ preventScroll: true });
    node?.firstElementChild?.scrollIntoView({ block: 'nearest' });
  };

  // A manually collapsed section stays closed while typing in the same paragraph.
  React.useEffect(() => {
    if (!current) return;
    setClosed((prev) => {
      const next = new Set(prev);
      next.delete(current.chapter?.detached ? 'outside' : 'inside');
      for (let parent = current.parent; parent; parent = parent.parent) next.delete(parent.id);
      return next.size === prev.size ? prev : next;
    });
  }, [current?.id, current?.chapter?.detached]);
  React.useLayoutEffect(() => {
    const moved = visible.find((item) => item.id === restoreFocus.current);
    if (moved) {
      restoreFocus.current = undefined;
      focusItem(moved);
    } else {
      tree.current
        ?.querySelector<HTMLElement>('[aria-selected=true] > .zt-outline-row')
        ?.scrollIntoView({ block: 'nearest' });
    }
  }, [selected?.id, closed]);

  const keys = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!focusedItem || event.nativeEvent.isComposing || !(event.target as Element).matches('[role=treeitem]'))
      return;
    const item = focusedItem;
    const { chapter } = item;
    const canMove = chapter && item.id === chapter.id && movable(chapter);
    if (event.ctrlKey || event.metaKey) {
      if (canMove && chapter.kind === 'body' && event.key === 'Enter') {
        event.preventDefault();
        transfer(chapter);
      }
      return;
    }
    const index = visible.indexOf(item);
    let next: Item | undefined;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        const down = event.key === 'ArrowDown';
        if (event.altKey && canMove) {
          const bucket = bucketOf(chapter);
          const from = lists[bucket].indexOf(chapter);
          if (lists[bucket][from + (down ? 1 : -1)]) place(chapter, { bucket, index: from + (down ? 2 : -1) });
        } else next = visible[index + (down ? 1 : -1)];
        break;
      }
      case 'Home':
        next = visible[0];
        break;
      case 'End':
        next = visible.at(-1);
        break;
      case 'ArrowRight':
        if (closed.has(item.id)) mark(item.id, false);
        else next = item.children[0];
        break;
      case 'ArrowLeft':
        if (item.children.length && !closed.has(item.id)) mark(item.id, true);
        else next = item.parent;
        break;
      case 'Enter':
      case ' ':
        navigate(item);
        break;
      case 'ContextMenu':
      case 'F10':
        if (canMove && (event.key === 'ContextMenu' || event.shiftKey))
          openMenu(chapter, event.target as HTMLElement);
        else return;
        break;
      case 'Delete':
      case 'F2':
        if (canMove) {
          if (event.key === 'Delete') remove(chapter);
          else edit({ kind: chapter.kind === 'body' ? 'body' : 'appendix', chapter });
        }
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (next) focusItem(next);
  };

  // Dropping over a subsection targets its whole chapter. The marker is drawn
  // at the real insertion boundary, including when the last chapter is expanded.
  const landing = (event: React.DragEvent): Landing | undefined => {
    if (!dragging) return;
    const target = event.target as HTMLElement;
    const section = target.closest<HTMLElement>('[data-section]')?.dataset.section;
    if (!section) return;
    const row = target.closest<HTMLElement>('.zt-outline-row');
    const item = row && visible.find((i) => i.id === row.dataset.id);
    const chapter = item?.chapter;
    const outside = section === 'outside';
    if (dragging.kind === 'appendix' && (outside || (chapter?.kind !== 'appendix' && item?.id !== appendixId)))
      return;
    const bucket = dragging.kind === 'appendix' ? 'appendix' : outside ? 'detached' : 'body';
    const list = lists[bucket];
    if (row && chapter) {
      const i = list.indexOf(chapter);
      if (i >= 0) {
        const bounds = row.getBoundingClientRect();
        const before = item.id === chapter.id && event.clientY < bounds.top + bounds.height / 2;
        return { bucket, index: i + (before ? 0 : 1) };
      }
      if (chapter.kind === 'abstract-cn' || chapter.kind === 'abstract-en') return { bucket, index: 0 };
    }
    return { bucket, index: list.length };
  };
  const stopDrag = () => {
    setDragging(undefined);
    setDrop(undefined);
  };
  const destination = drop && lists[drop.bucket];
  const before = drop && destination?.[drop.index];
  const after = before ? undefined : destination?.at(-1);
  const marker = (id: string) => (before?.id === id ? 'before' : after?.id === id ? 'after' : undefined);

  const row = (item: Item, level: number): React.ReactElement => {
    const { id, title, number, chapter, children } = item;
    const root = chapter?.id === id;
    const editable = root && movable(chapter);
    const folder = id === appendixId;
    const locked = !editable && (root || folder || id === bibliography);
    const expanded = children.length > 0 ? !closed.has(id) : undefined;
    const label = number ? number + ' ' + title : title;
    const errors = issues.filter(
      (i) =>
        i.severity === 'error' &&
        (id === bibliography
          ? i.path === bibliography
          : chapter && i.chapterId === chapter.id && (root || i.line === item.line)),
    );
    return (
      <div
        role="treeitem"
        key={id}
        aria-label={label}
        aria-expanded={expanded}
        aria-level={level}
        data-drop={marker(id)}
        data-moving={dragging?.id === id}
        aria-selected={menu ? menu.chapter.id === id : selected === item}
        tabIndex={focusedItem === item ? 0 : -1}
        onFocus={(e) => {
          if (e.target === e.currentTarget) setFocused(id);
        }}
      >
        <div
          className="zt-outline-row"
          data-id={id}
          data-highlight={folder && !expanded && drop?.bucket === 'appendix'}
          data-error={!!errors.length}
          title={errors.length ? errors.map((i) => i.message).join('\n') : label}
          draggable={editable}
          onDragStart={(e) => {
            if (!editable) return;
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData(dragType, chapter.id);
            setDragging(chapter);
          }}
          onDragEnd={stopDrag}
          onContextMenu={(e) => {
            if (!editable) return;
            e.preventDefault();
            setMenu({ chapter, x: e.clientX, y: e.clientY });
          }}
          onClick={(e) => {
            e.currentTarget.parentElement?.focus({ preventScroll: true });
            navigate(item);
          }}
        >
          <span className="zt-outline-guides" aria-hidden="true">
            {Array.from({ length: level - 1 }, (_, i) => (
              <span key={i} />
            ))}
          </span>
          {expanded !== undefined ? (
            <IconButton
              className="zt-twist"
              tabIndex={-1}
              label={(expanded ? '折叠' : '展开') + title}
              onClick={(e) => {
                e.stopPropagation();
                e.currentTarget.closest<HTMLElement>('[role=treeitem]')?.focus({ preventScroll: true });
                mark(item.id, expanded);
              }}
            >
              <SymbolIcon name={expanded ? 'chevron-down' : 'chevron-right'} />
            </IconButton>
          ) : (
            <span className="zt-twist">{editable && <SymbolIcon name="gripper" />}</span>
          )}
          {locked && (
            <span className="zt-outline-lock" title="模板固定，不能移动或删除">
              <SymbolIcon name="lock" />
            </span>
          )}
          <span className="zt-outline-label">
            {number && <span className="zt-outline-index">{number}</span>}
            {title}
          </span>
          {folder && (
            <IconButton
              label="添加附录"
              disabled={lists.appendix.length >= 26}
              onClick={(e) => {
                e.stopPropagation();
                edit({ kind: 'appendix' });
              }}
            >
              <SymbolIcon name="add" />
            </IconButton>
          )}
          {editable && (
            <>
              {chapter.detached && (
                <>
                  <button
                    type="button"
                    className="zt-join"
                    aria-label={'加入文章 ' + title}
                    title="加入正文末尾"
                    onClick={(e) => {
                      e.stopPropagation();
                      transfer(chapter);
                    }}
                  >
                    加入
                  </button>
                  <span
                    className="zt-detached"
                    role="img"
                    aria-label="未进入文章"
                    title="未进入文章，不参与排版。拖动到正文中即可加入。"
                  >
                    !
                  </span>
                </>
              )}
              <IconButton
                label={'章节操作 ' + title}
                className="zt-icon zt-more"
                onClick={(e) => {
                  e.stopPropagation();
                  openMenu(chapter, e.currentTarget);
                }}
              >
                <SymbolIcon name="ellipsis" />
              </IconButton>
            </>
          )}
        </div>
        {expanded && <div role="group">{children.map((child) => row(child, level + 1))}</div>}
      </div>
    );
  };
  const split = !closed.has('inside') && !closed.has('outside');
  const section = (id: 'inside' | 'outside', title: string, content: React.ReactNode) => {
    const over = drop && (drop.bucket === 'detached') === (id === 'outside');
    return (
      <div
        data-section={id}
        role="group"
        aria-label={title}
        style={{ flex: closed.has(id) ? 'none' : id === 'inside' && split ? '0 0 ' + height + '%' : 1 }}
      >
        <button
          type="button"
          className="zt-outline-section"
          aria-expanded={!closed.has(id)}
          data-highlight={over && closed.has(id)}
          onClick={() => mark(id, !closed.has(id))}
        >
          <SymbolIcon name={closed.has(id) ? 'chevron-right' : 'chevron-down'} />
          {title}
          {id === 'outside' && detached.length > 0 && (
            <span className="zt-outline-count" aria-hidden="true">
              {detached.length}
            </span>
          )}
        </button>
        {!closed.has(id) && <div className="zt-scroll zt-section-scroll">{content}</div>}
      </div>
    );
  };

  return (
    <div className="zt-tree-view">
      <div className="zt-outline-bar">
        <button type="button" className="zt-new-chapter" onClick={() => edit({ kind: 'body' })}>
          <SymbolIcon name="add" />
          新建章节
        </button>
        <span className="zt-spacer" />
        {search && (
          <IconButton label="搜索章节" onClick={search}>
            <SymbolIcon name="search" />
          </IconButton>
        )}
        <IconButton
          label={allClosed ? '全部展开' : '全部折叠'}
          disabled={!branches.length}
          onClick={() => setClosed(allClosed ? new Set() : new Set(branches.map((item) => item.id)))}
        >
          <SymbolIcon name={allClosed ? 'expand-all' : 'collapse-all'} />
        </IconButton>
      </div>
      <div
        className="zt-outline-tree"
        ref={tree}
        role="tree"
        aria-label="论文大纲"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(undefined);
        }}
        onKeyDown={keys}
        onDragOver={(e) => {
          const next = landing(e);
          if (next) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
          }
          if (next?.bucket !== drop?.bucket || next?.index !== drop?.index) setDrop(next);
        }}
        onDragLeave={(e) => {
          if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDrop(undefined);
        }}
        onDrop={(e) => {
          const next = landing(e);
          if (next && dragging && e.dataTransfer.getData(dragType) === dragging.id) {
            e.preventDefault();
            place(dragging, next);
          }
          stopDrag();
        }}
      >
        {section(
          'inside',
          '已在文章内',
          <>
            {front.map((item) => row(item, 1))}
            {body.length ? (
              body.map((item) => row(item, 1))
            ) : (
              <div className="zt-outline-hint" data-highlight={drop?.bucket === 'body'}>
                拖到此处加入正文
              </div>
            )}
            {back.map((item) => row(item, 1))}
          </>,
        )}
        {split && <SectionDivider height={height} resize={resize} />}
        {section(
          'outside',
          '未进入文章',
          <>
            {detached.map((item) => row(item, 1))}
            <div className="zt-outline-hint" data-highlight={!detached.length && drop?.bucket === 'detached'}>
              {detached.length ? '拖入正文，或点击「加入」' : '新建或移出的章节会放在这里'}
            </div>
          </>,
        )}
      </div>
      {menu && <ChapterMenu menu={menu} options={options(menu.chapter)} close={() => setMenu(undefined)} />}
      {action && <ChapterForm action={action} apply={update} close={() => edit(undefined)} />}
      {pending && (
        <Confirm
          title={'删除「' + pending.title + '」？'}
          message={
            used ? '其他章节仍引用这里的内容。请先修改引用，再删除本章。' : '保存后将删除本章及其全部内容。'
          }
          action={used ? '返回修改' : '删除'}
          danger={!used}
          onClose={() => remove(undefined)}
          onAction={() => {
            if (!used) {
              const next = chapters.filter((c) => c.id !== pending.id);
              change({ ...paper, chapters: next });
              if (active === pending.id) {
                const available = visibleChapters({ ...paper, chapters: next });
                const nextActive = available.find((c) => c.kind === 'body') ?? available[0] ?? next[0];
                if (nextActive) go(nextActive.id, 1, nextActive.title);
              }
            }
            remove(undefined);
          }}
        />
      )}
    </div>
  );
}

export function Properties({ info, update }: { info: Info; update: (patch: Info) => void }) {
  const isBachelor = info.degree === 'bachelor';
  const field = (key: string, label: string, type = 'text', placeholder = '') => (
    <label className="zt-field" key={key}>
      {label}
      <input
        type={type}
        value={String(info[key] ?? '')}
        placeholder={placeholder}
        onChange={(e) => update({ [key]: e.currentTarget.value })}
      />
    </label>
  );
  const list = (key: string, label: string) => (
    <TagField
      label={label}
      values={
        Array.isArray(info[key])
          ? info[key]
          : String(info[key] ?? '')
              .split(/[;；]/)
              .filter(Boolean)
      }
      update={(values) => update({ [key]: values })}
    />
  );
  const toggle = (key: string, label: string, fallback = false) => (
    <Toggle label={label} checked={Boolean(info[key] ?? fallback)} onChange={(flag) => update({ [key]: flag })} />
  );
  return (
    <>
      <div className="zt-side-title">
        <h2>论文属性</h2>
      </div>
      <div className="zt-scroll zt-properties">
        <h3>基本信息</h3>
        <Degree info={info} onChange={update} />
        {field('title', '中文题目')}
        {field('title-en', '英文题目')}
        {field('subtitle', '中文副标题')}
        {field('subtitle-en', '英文副标题')}
        {field('date', '撰写日期', 'date')}
        <h3>提交设置</h3>
        {toggle('anonymous', '匿名稿')}
        <label className="zt-field">
          评阅表
          <select
            value={String(info['review-form'] ?? 'append')}
            onChange={(e) => update({ 'review-form': e.currentTarget.value })}
          >
            <option value="append">{info.anonymous ? '单独导出（匿名稿）' : '附在文末'}</option>
            <option value="separate">单独导出</option>
            <option value="none">省略</option>
          </select>
        </label>
        {Boolean(info.anonymous) && info['review-form'] !== 'none' && (
          <p className="zt-warning">单独导出的评阅表包含真实信息，盲审请只提交主 PDF。</p>
        )}
        <h3>个人信息</h3>
        {field('author', '姓名')}
        {field('student-id', '学号')}
        {field('department', '学院')}
        {field('major', '专业')}
        {isBachelor && field('class', '班级')}
        {field('supervisor', '指导教师')}
        <h3>关键词</h3>
        {list('keywords-cn', '中文关键词')}
        {list('keywords-en', '英文关键词')}
        <details>
          <summary>高级属性</summary>
          {field('abstract-title', '摘要页题目', 'text', '默认使用中文题目')}
          {field('date-cn', '自定义中文日期', 'text', '默认自动生成')}
          {field('date-en', '自定义英文日期', 'text', '默认自动生成')}
          {toggle('toc', '显示目录', true)}
          {info.toc !== false && (
            <label className="zt-field">
              目录深度
              <select
                value={Number(info['toc-depth'] ?? 3)}
                onChange={(e) => update({ 'toc-depth': Number(e.currentTarget.value) })}
              >
                {Array.from({ length: 9 }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1} 级
                  </option>
                ))}
              </select>
            </label>
          )}
          {list('nocite', '补充文献键')}
          {!info.anonymous && toggle('provenance', '标注模板来源', true)}
        </details>
      </div>
    </>
  );
}
