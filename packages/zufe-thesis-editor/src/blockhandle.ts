// The upstream six-dot handle, adapted to article blocks inside thesis sections.
import type { Editor } from '@tiptap/core';
import { NodeSelection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Fragment, Slice, type Node as PMNode } from '@tiptap/pm/model';
import { remapClipboard } from './workbench/extensions';

export interface BlockLocation { pos: number; index: number; parentPos: number | null; node: PMNode }
interface BlockInfo extends BlockLocation { dom: HTMLElement }

/** Section containers are structural: the handle always operates on their children. */
export function editorBlocks(doc: PMNode): BlockLocation[] {
  const blocks: BlockLocation[] = [];
  doc.forEach((node, pos, index) => {
    if (node.type.name === 'thesisSection') {
      node.forEach((child, offset, childIndex) => blocks.push({ pos: pos + 1 + offset, index: childIndex, parentPos: pos, node: child }));
    } else blocks.push({ pos, index, parentPos: null, node });
  });
  return blocks;
}

function selectMovedBlock(tr: Transaction, pos: number, node: PMNode): Transaction {
  return tr.setSelection(node.isAtom && NodeSelection.isSelectable(node)
    ? NodeSelection.create(tr.doc, pos)
    : TextSelection.near(tr.doc.resolve(pos + 1))).scrollIntoView();
}

/** Moving preserves all IDs, including references inside the moved subtree. */
export function moveEditorBlock(state: EditorState, from: number, to: number): Transaction | null {
  const blocks = editorBlocks(state.doc);
  const source = blocks.find(block => block.pos === from);
  if (!source || (to >= from && to <= from + source.node.nodeSize)) return null;
  if (!blocks.some(block => to === block.pos || to === block.pos + block.node.nodeSize)) return null;
  const parent = source.parentPos === null ? state.doc : state.doc.nodeAt(source.parentPos)!;
  const tr = state.tr;
  // A section must retain at least one editable block when its last block moves away.
  if (parent.childCount === 1) tr.replaceWith(from, from + source.node.nodeSize, state.schema.nodes.paragraph.create());
  else tr.delete(from, from + source.node.nodeSize);
  const mapped = tr.mapping.map(to);
  tr.insert(mapped, source.node);
  return selectMovedBlock(tr, mapped, source.node);
}

export function duplicateEditorBlock(state: EditorState, pos: number): Transaction | null {
  const source = editorBlocks(state.doc).find(block => block.pos === pos);
  if (!source) return null;
  const copy = remapClipboard(new Slice(Fragment.from(source.node), 0, 0), state.doc).content.firstChild!;
  const at = pos + source.node.nodeSize;
  return selectMovedBlock(state.tr.insert(at, copy), at, copy);
}

export function deleteEditorBlock(state: EditorState, pos: number): Transaction | null {
  const source = editorBlocks(state.doc).find(block => block.pos === pos);
  if (!source) return null;
  const parent = source.parentPos === null ? state.doc : state.doc.nodeAt(source.parentPos)!;
  return parent.childCount === 1
    ? state.tr.replaceWith(pos, pos + source.node.nodeSize, state.schema.nodes.paragraph.create()).scrollIntoView()
    : state.tr.delete(pos, pos + source.node.nodeSize).scrollIntoView();
}

export function installBlockHandle(editor: Editor, pageEl: HTMLElement): void {
  const events = new AbortController();
  let dragEvents: AbortController | null = null;
  const handle = document.createElement('div');
  handle.className = 'pm-handle';
  handle.textContent = '⠿';
  handle.title = '拖动排序，点击打开内容块菜单';
  handle.setAttribute('role', 'button');
  handle.setAttribute('aria-label', '内容块菜单');
  handle.tabIndex = 0;
  handle.style.display = 'none';
  pageEl.appendChild(handle);
  const indicator = document.createElement('div');
  indicator.className = 'drop-indicator';
  indicator.style.display = 'none';
  pageEl.appendChild(indicator);

  let menu: HTMLElement | null = null;
  let activeInfo: BlockInfo | null = null;
  let hoverY: number | null = null;
  let dropPosition: number | null = null;
  const closeMenu = () => { menu?.remove(); menu = null; };

  function blockInfo(block: BlockLocation): BlockInfo | null {
    const dom = editor.view.nodeDOM(block.pos);
    return dom instanceof HTMLElement ? { ...block, dom } : null;
  }
  function visibleBlocks(): BlockInfo[] {
    return editorBlocks(editor.state.doc).map(blockInfo).filter((info): info is BlockInfo => !!info && info.dom.getClientRects().length > 0 && info.dom.getBoundingClientRect().height > 0);
  }
  function currentBlock(): BlockInfo | null {
    const pos = editor.state.selection.from;
    const block = editorBlocks(editor.state.doc).find(item => pos >= item.pos && pos < item.pos + item.node.nodeSize);
    return block ? blockInfo(block) : null;
  }
  function blockUnder(clientY: number): BlockInfo | null {
    return visibleBlocks().find(info => { const r = info.dom.getBoundingClientRect(); return clientY >= r.top && clientY <= r.bottom; }) ?? null;
  }
  function localPoint(x: number, y: number): { x: number; y: number } {
    const rect = pageEl.getBoundingClientRect();
    const scaleX = pageEl.offsetWidth ? rect.width / pageEl.offsetWidth : 1;
    const scaleY = pageEl.offsetHeight ? rect.height / pageEl.offsetHeight : 1;
    return { x: (x - rect.left) / (scaleX || 1) + pageEl.scrollLeft, y: (y - rect.top) / (scaleY || 1) + pageEl.scrollTop };
  }
  function reposition(): void {
    if (menu || dragEvents || editor.isDestroyed) return;
    activeInfo = (hoverY !== null ? blockUnder(hoverY) : null) ?? (editor.isFocused ? currentBlock() : null);
    if (!activeInfo || !editor.isEditable || !activeInfo.dom.getClientRects().length) { handle.style.display = 'none'; return; }
    const rect = activeInfo.dom.getBoundingClientRect();
    const point = localPoint(rect.left, rect.top);
    handle.style.display = 'flex';
    handle.style.top = `${point.y + 2}px`;
    handle.style.left = `${point.x - 28}px`;
  }
  function onTransaction(): void { closeMenu(); reposition(); }
  editor.on('selectionUpdate', reposition);
  editor.on('transaction', onTransaction);
  editor.on('focus', reposition);
  editor.on('blur', reposition);
  editor.on('create', reposition);
  pageEl.addEventListener('mousemove', event => {
    if (menu || !blockUnder(event.clientY)) return;
    hoverY = event.clientY; reposition();
  }, { signal: events.signal });
  pageEl.addEventListener('mouseleave', () => { hoverY = null; reposition(); }, { signal: events.signal });
  window.addEventListener('resize', reposition, { signal: events.signal });
  window.addEventListener('scroll', reposition, { capture: true, signal: events.signal });

  function computeDrop(clientY: number): void {
    const blocks = visibleBlocks();
    if (!blocks.length) { dropPosition = null; indicator.style.display = 'none'; return; }
    const before = blocks.find(block => { const r = block.dom.getBoundingClientRect(); return clientY < r.top + r.height / 2; });
    const last = blocks[blocks.length - 1];
    dropPosition = before ? before.pos : last.pos + last.node.nodeSize;
    const rect = (before ?? last).dom.getBoundingClientRect();
    indicator.style.display = 'block';
    indicator.style.top = `${localPoint(rect.left, before ? rect.top : rect.bottom).y - 1}px`;
  }
  function selectBlock(info: BlockInfo): void {
    editor.view.dispatch(selectMovedBlock(editor.state.tr, info.pos, info.node));
    editor.view.focus();
  }
  function apply(tr: Transaction | null): void {
    closeMenu();
    if (tr) editor.view.dispatch(tr);
    editor.view.focus(); hoverY = null; reposition();
  }
  function locateOriginal(info: BlockInfo): BlockLocation | undefined {
    return editorBlocks(editor.state.doc).find(block => info.node.attrs.id ? block.node.attrs.id === info.node.attrs.id : block.pos === info.pos);
  }

  handle.addEventListener('mousedown', event => {
    if (event.button !== 0 || editor.view.composing) return;
    event.preventDefault(); event.stopPropagation(); closeMenu();
    const info = activeInfo;
    if (!info) return;
    const startY = event.clientY;
    let dragging = false;
    dragEvents?.abort(); dragEvents = new AbortController();
    document.addEventListener('mousemove', move => {
      if (!dragging && Math.abs(move.clientY - startY) < 4) return;
      dragging = true; handle.classList.add('dragging'); computeDrop(move.clientY);
    }, { signal: dragEvents.signal });
    document.addEventListener('mouseup', up => {
      dragEvents?.abort(); dragEvents = null;
      indicator.style.display = 'none'; handle.classList.remove('dragging');
      const source = locateOriginal(info);
      if (!source) { reposition(); return; }
      if (dragging) {
        computeDrop(up.clientY); indicator.style.display = 'none';
        if (dropPosition !== null) apply(moveEditorBlock(editor.state, source.pos, dropPosition));
      } else { const current = blockInfo(source); if (current) { selectBlock(current); openMenu(); } }
    }, { signal: dragEvents.signal });
  }, { signal: events.signal });
  handle.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && activeInfo) { event.preventDefault(); selectBlock(activeInfo); openMenu(); }
  }, { signal: events.signal });
  document.addEventListener('click', event => { if (menu && !menu.contains(event.target as Node) && event.target !== handle) closeMenu(); }, { signal: events.signal });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') closeMenu(); }, { signal: events.signal });

  function setType(run: () => unknown): void { closeMenu(); run(); editor.view.focus(); reposition(); }
  function insertBelow(): void {
    const info = currentBlock(); if (!info) return;
    const at = info.pos + info.node.nodeSize;
    closeMenu(); editor.chain().insertContentAt(at, { type: 'paragraph' }).setTextSelection(at + 1).focus().run();
  }
  function moveBlock(direction: -1 | 1): void {
    const info = currentBlock(); if (!info) return;
    const blocks = editorBlocks(editor.state.doc);
    const index = blocks.findIndex(block => block.pos === info.pos);
    const target = blocks[index + direction]; if (!target) return;
    apply(moveEditorBlock(editor.state, info.pos, direction < 0 ? target.pos : target.pos + target.node.nodeSize));
  }
  function openMenu(): void {
    closeMenu();
    const m = document.createElement('div'); m.className = 'block-menu zufe-popup'; m.setAttribute('role', 'menu');
    m.dataset.zufeEditor = editor.view.dom.dataset.zufeEditor ?? '';
    const item = (key: string, label: string, run: () => void, danger = false) => {
      const element = document.createElement('div'); element.className = 'mi' + (danger ? ' danger' : '');
      element.setAttribute('role', 'menuitem'); element.tabIndex = 0;
      const icon = document.createElement('span'); icon.className = 'k'; icon.textContent = key;
      element.append(icon, document.createTextNode(label));
      element.addEventListener('mousedown', event => event.preventDefault());
      element.addEventListener('click', event => { event.stopPropagation(); run(); });
      element.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); run(); } });
      return element;
    };
    const sep = () => { const element = document.createElement('div'); element.className = 'sep'; return element; };
    m.append(
      item('H1', '一级标题', () => setType(() => editor.chain().focus().setHeading({ level: 1 }).run())),
      item('H2', '二级标题', () => setType(() => editor.chain().focus().setHeading({ level: 2 }).run())),
      item('H3', '三级标题', () => setType(() => editor.chain().focus().setHeading({ level: 3 }).run())),
      item('¶', '正文', () => setType(() => editor.chain().focus().setParagraph().run())),
      item('•', '无序列表', () => setType(() => editor.chain().focus().toggleBulletList().run())),
      item('1.', '有序列表', () => setType(() => editor.chain().focus().toggleOrderedList().run())),
      item('❝', '引用段落', () => setType(() => editor.chain().focus().toggleBlockquote().run())),
      item('</>', '代码块', () => setType(() => editor.chain().focus().setNode('codeListing', { language: 'text' }).run())),
      sep(), item('+', '在下方插入', insertBelow),
      item('⧉', '复制内容块', () => { const info = currentBlock(); if (info) apply(duplicateEditorBlock(editor.state, info.pos)); }),
      item('↑', '向上移动', () => moveBlock(-1)), item('↓', '向下移动', () => moveBlock(1)),
      sep(), item('✕', '删除内容块', () => { const info = currentBlock(); if (info) apply(deleteEditorBlock(editor.state, info.pos)); }, true),
    );
    document.body.appendChild(m);
    const rect = handle.getBoundingClientRect();
    m.style.left = `${rect.right + 6}px`; m.style.top = `${rect.top}px`;
    const menuRect = m.getBoundingClientRect();
    if (menuRect.bottom > window.innerHeight) m.style.top = `${Math.max(8, window.innerHeight - menuRect.height - 8)}px`;
    if (menuRect.right > window.innerWidth) m.style.left = `${Math.max(8, window.innerWidth - menuRect.width - 8)}px`;
    menu = m;
  }
  editor.on('destroy', () => {
    events.abort(); dragEvents?.abort(); closeMenu(); handle.remove(); indicator.remove();
    editor.off('selectionUpdate', reposition); editor.off('transaction', onTransaction);
    editor.off('focus', reposition); editor.off('blur', reposition); editor.off('create', reposition);
  });
  reposition();
}
