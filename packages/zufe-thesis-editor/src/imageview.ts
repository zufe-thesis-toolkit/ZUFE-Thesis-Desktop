// NodeView for images: renders <figure><img><figcaption> so the caption is
// edited inline (WYSIWYG) and maps to `#figure(image(..), caption: [..])`.
// Width/border attributes (set from the Image ribbon tab) apply to the img.

import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { isSaveShortcut } from './footnoteview';

interface NodeViewProps {
  node: PMNode;
  editor: Editor;
  getPos: () => number | undefined;
}

export function createImageNodeView({ node, editor, getPos }: NodeViewProps) {
  const figure = document.createElement('figure');
  figure.className = 'doc-figure';
  const events = new AbortController();
  let destroyed = false;

  const img = document.createElement('img');
  const caption = document.createElement('figcaption');
  caption.className = 'doc-figcaption';
  caption.contentEditable = 'true';
  caption.setAttribute('data-placeholder', '填写图片题注…');

  figure.append(img, caption);

  const apply = (n: PMNode, forceCaption = false) => {
    img.src = n.attrs.src ?? '';
    img.alt = n.attrs.caption || n.attrs.alt || '';
    img.style.width = `${n.attrs.width ?? 80}%`;
    if (n.attrs.border) img.setAttribute('data-border', 'true');
    else img.removeAttribute('data-border');
    if (forceCaption || document.activeElement !== caption) {
      caption.textContent = n.attrs.caption || n.attrs.alt || '';
    }
    figure.classList.toggle('has-caption', !!(caption.textContent ?? '').trim());
  };
  apply(node);

  const commit = () => {
    if (destroyed || editor.isDestroyed) return;
    const pos = getPos();
    if (typeof pos === 'number') {
      const live = editor.state.doc.nodeAt(pos);
      if (!live || live.type !== node.type || (node.attrs.id && live.attrs.id !== node.attrs.id)) return;
      const text = caption.textContent ?? '';
      if (text === live.attrs.alt && text === live.attrs.caption) return;
      editor.view.dispatch(editor.view.state.tr.setNodeMarkup(pos, undefined, { ...live.attrs, alt: text, caption: text }));
    }
  };
  caption.addEventListener('input', () => { figure.classList.toggle('has-caption', !!(caption.textContent ?? '').trim()); }, { signal: events.signal });
  caption.addEventListener('blur', commit, { signal: events.signal });
  caption.addEventListener('zufe:commit-pending', commit, { signal: events.signal });
  caption.addEventListener('keydown', (e) => {
    if (isSaveShortcut(e)) { commit(); return; }
    e.stopPropagation(); if ((e.key === 'Enter' || e.key === 'Escape') && !e.isComposing) { e.preventDefault(); caption.blur(); }
  }, { signal: events.signal });
  caption.addEventListener('mousedown', (e) => e.stopPropagation(), { signal: events.signal });

  return {
    dom: figure,
    update(updated: PMNode) {
      if (updated.type.name !== 'image') return false;
      const changed = updated.attrs.id !== node.attrs.id || (updated.attrs.caption || updated.attrs.alt || '') !== (node.attrs.caption || node.attrs.alt || '');
      node = updated;
      apply(updated, changed);
      return true;
    },
    selectNode() { figure.classList.add('selected'); },
    deselectNode() { figure.classList.remove('selected'); },
    stopEvent(e: Event) { return e.target === caption || caption.contains(e.target as Node); },
    // The caption is a contentEditable we manage ourselves; ignore its mutations.
    ignoreMutation(m: { type: string }) { return m.type !== 'selection'; },
    destroy() { destroyed = true; events.abort(); },
  };
}
