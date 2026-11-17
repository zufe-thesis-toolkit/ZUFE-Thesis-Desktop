// NodeView for an inline footnote: a superscript number that opens a small
// popover to edit the footnote text. Serializes to `#footnote[...]`.
//
// The number itself is drawn by a CSS counter (see styles.css): ProseMirror
// only updates the node views a change touches, so a number written here would
// go stale whenever a footnote is added or removed earlier in the document.

import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';

/** Ctrl/Cmd+S — handled by the app, so node-view fields must let it through. */
export function isSaveShortcut(e: KeyboardEvent): boolean {
  return (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's';
}

interface NodeViewProps {
  node: PMNode;
  editor: Editor;
  getPos: () => number | undefined;
}

export function createFootnoteView({ node, editor, getPos }: NodeViewProps) {
  const dom = document.createElement('sup');
  dom.className = 'footnote-marker';
  const events = new AbortController();
  let popEvents: AbortController | null = null;
  let destroyed = false;

  let content: string = node.attrs.content;

  const number = (): number => {
    const pos = getPos();
    if (typeof pos !== 'number') return 1;
    let n = 0;
    editor.state.doc.descendants((nd, p) => {
      if (p < pos && nd.type.name === 'footnote') n += 1;
      return true;
    });
    return n + 1;
  };
  let pop: HTMLDivElement | null = null;
  const commit = () => {
    if (destroyed || editor.isDestroyed) return;
    content = pop?.querySelector('textarea')?.value ?? content;
    const pos = getPos();
    if (typeof pos === 'number') {
      const live = editor.state.doc.nodeAt(pos);
      if (!live || live.type !== node.type || (node.attrs.id && live.attrs.id !== node.attrs.id)) return;
      if (content === live.attrs.content) return;
      editor.view.dispatch(editor.view.state.tr.setNodeMarkup(pos, undefined, { ...live.attrs, content }));
    }
  };
  const onDocDown = (e: MouseEvent) => {
    if (pop && !pop.contains(e.target as Node) && e.target !== dom) close();
  };
  const close = (save = true) => {
    if (!pop) return;
    if (save) commit();
    popEvents?.abort(); popEvents = null;
    pop.remove();
    pop = null;
    document.removeEventListener('mousedown', onDocDown, true);
  };
  const open = () => {
    if (pop || destroyed) return;
    popEvents = new AbortController();
    pop = document.createElement('div');
    pop.className = 'footnote-pop zufe-popup';
    pop.dataset.zufeEditor = editor.view.dom.dataset.zufeEditor ?? '';
    const label = document.createElement('div');
    label.className = 'footnote-pop-label';
    label.textContent = `脚注 ${number()}`;
    const ta = document.createElement('textarea');
    ta.value = content;
    ta.rows = 3;
    ta.placeholder = '填写脚注内容…';
    ta.addEventListener('input', () => { content = ta.value; }, { signal: popEvents.signal });
    ta.addEventListener('blur', commit, { signal: popEvents.signal });
    ta.addEventListener('zufe:commit-pending', commit, { signal: popEvents.signal });
    ta.addEventListener('keydown', (e) => {
      if (e.isComposing) { e.stopPropagation(); return; }
      if (isSaveShortcut(e)) { commit(); return; } // let the app's Ctrl/Cmd+S see the latest text
      e.stopPropagation();
      if (e.key === 'Escape') close();
    }, { signal: popEvents.signal });
    pop.append(label, ta);
    const dialog = editor.view.dom.closest<HTMLElement>('[role="dialog"]');
    (dialog ?? document.body).appendChild(pop);
    const r = dom.getBoundingClientRect();
    if (dialog) {
      // A dialog owns focus and can establish a transformed containing block.
      // Keep the node-view editor inside it and position in its own coordinates.
      const bounds = dialog.getBoundingClientRect();
      pop.style.position = 'absolute';
      pop.style.left = `${Math.max(8, Math.min(r.left - bounds.left, bounds.width - 300))}px`;
      const below = r.bottom - bounds.top + 5;
      pop.style.top = `${Math.max(8, below + pop.offsetHeight < bounds.height ? below : r.top - bounds.top - pop.offsetHeight - 5)}px`;
    } else {
      pop.style.left = `${Math.min(r.left, window.innerWidth - 300)}px`;
      pop.style.top = `${r.bottom + 5}px`;
    }
    document.addEventListener('mousedown', onDocDown, true);
    ta.focus();
  };
  dom.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); open(); }, { signal: events.signal });

  return {
    dom,
    update(updated: PMNode) {
      if (updated.type.name !== 'footnote') return false;
      const changed = updated.attrs.content !== node.attrs.content || updated.attrs.id !== node.attrs.id;
      node = updated;
      if (changed) {
        content = updated.attrs.content;
        const field = pop?.querySelector('textarea'); if (field) field.value = content;
      }
      return true;
    },
    selectNode() { dom.classList.add('sel'); },
    deselectNode() { dom.classList.remove('sel'); },
    stopEvent() { return true; },
    ignoreMutation() { return true; },
    destroy() { destroyed = true; close(false); events.abort(); },
  };
}
