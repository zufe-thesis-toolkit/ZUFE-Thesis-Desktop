// NodeView for inline math: shows the compiled Typst math at text size, and a
// popover to edit the source. Serializes to `$…$` (inline math).

import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { renderFragmentSvg, type MathRenderer } from './typst';
import { isSaveShortcut } from './footnoteview';

interface NodeViewProps {
  node: PMNode;
  editor: Editor;
  getPos: () => number | undefined;
  renderMath?: MathRenderer;
}

export function createMathInlineView({ node, editor, getPos, renderMath = renderFragmentSvg }: NodeViewProps) {
  const dom = document.createElement('span');
  dom.className = 'math-inline';
  const events = new AbortController();
  let popEvents: AbortController | null = null;
  let destroyed = false;
  let drawGeneration = 0;

  let content: string = node.attrs.src;
  let timer: number | undefined;

  const draw = async (src: string) => {
    const generation = ++drawGeneration;
    if (!src.trim()) { dom.innerHTML = '<span class="math-empty">f(x)</span>'; return; }
    try {
      const svg = await renderMath(`$${src}$`);
      if (!destroyed && generation === drawGeneration) dom.innerHTML = svg;
    } catch { if (!destroyed && generation === drawGeneration) dom.textContent = '⚠'; }
  };
  void draw(content);

  let pop: HTMLDivElement | null = null;
  const commit = () => {
    if (destroyed || editor.isDestroyed) return;
    window.clearTimeout(timer);
    content = pop?.querySelector('textarea')?.value ?? content;
    const pos = getPos();
    if (typeof pos === 'number') {
      const live = editor.state.doc.nodeAt(pos);
      if (!live || live.type !== node.type || (node.attrs.id && live.attrs.id !== node.attrs.id)) return;
      void draw(content);
      if (content === live.attrs.src) return;
      editor.view.dispatch(editor.view.state.tr.setNodeMarkup(pos, undefined, { ...live.attrs, src: content }));
    }
  };
  const onDocDown = (e: MouseEvent) => {
    if (pop && !pop.contains(e.target as Node) && e.target !== dom && !dom.contains(e.target as Node)) close();
  };
  const close = (save = true) => {
    if (!pop) return;
    if (save) commit();
    window.clearTimeout(timer);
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
    label.textContent = '行内公式';
    const ta = document.createElement('textarea');
    ta.value = content;
    ta.rows = 2;
    ta.spellcheck = false;
    ta.placeholder = 'Typst 公式，例如 x^2';
    ta.addEventListener('input', () => {
      content = ta.value;
      drawGeneration++;
      window.clearTimeout(timer);
      timer = window.setTimeout(commit, 200);
    }, { signal: popEvents.signal });
    ta.addEventListener('blur', commit, { signal: popEvents.signal });
    ta.addEventListener('zufe:commit-pending', commit, { signal: popEvents.signal });
    ta.addEventListener('keydown', (e) => {
      if (isSaveShortcut(e)) { commit(); return; } // let the app's Ctrl/Cmd+S see the latest source
      e.stopPropagation();
      if (e.key === 'Escape') close();
    }, { signal: popEvents.signal });
    pop.append(label, ta);
    document.body.appendChild(pop);
    const r = dom.getBoundingClientRect();
    pop.style.left = `${Math.min(r.left, window.innerWidth - 300)}px`;
    pop.style.top = `${r.bottom + 5}px`;
    document.addEventListener('mousedown', onDocDown, true);
    ta.focus();
  };
  dom.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); open(); }, { signal: events.signal });

  return {
    dom,
    update(updated: PMNode) {
      if (updated.type.name !== 'mathInline') return false;
      const changed = updated.attrs.src !== node.attrs.src || updated.attrs.id !== node.attrs.id;
      node = updated;
      if (changed && updated.attrs.src !== content) {
        window.clearTimeout(timer); content = updated.attrs.src;
        const field = pop?.querySelector('textarea'); if (field) field.value = content;
        void draw(content);
      }
      return true;
    },
    selectNode() { dom.classList.add('sel'); },
    deselectNode() { dom.classList.remove('sel'); },
    stopEvent() { return true; },
    ignoreMutation() { return true; },
    destroy() { destroyed = true; drawGeneration++; window.clearTimeout(timer); close(false); events.abort(); },
  };
}
