// NodeView for the block equation: shows the live-compiled Typst math (SVG)
// with an editable source field beneath it, so editing is WYSIWYG.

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

export function createMathNodeView({ node, editor, getPos, renderMath = renderFragmentSvg }: NodeViewProps) {
  const dom = document.createElement('div');
  dom.className = 'math-block';
  const events = new AbortController();
  let destroyed = false;
  let drawGeneration = 0;

  const render = document.createElement('div');
  render.className = 'math-render';

  const srcRow = document.createElement('div');
  srcRow.className = 'math-src';
  const ta = document.createElement('textarea');
  ta.rows = 1;
  ta.spellcheck = false;
  ta.placeholder = 'Typst 公式，例如 x^2 + y^2 = z^2';
  ta.value = node.attrs.src;
  srcRow.appendChild(ta);

  dom.append(render, srcRow);

  let current: string = node.attrs.src;
  let timer: number | undefined;

  const draw = async (src: string) => {
    const generation = ++drawGeneration;
    try {
      const svg = await renderMath(`$ ${src} $`);
      if (destroyed || generation !== drawGeneration) return;
      render.innerHTML = svg;
      render.classList.remove('err');
    } catch {
      if (destroyed || generation !== drawGeneration) return;
      render.textContent = '⚠ 公式语法有误';
      render.classList.add('err');
    }
  };
  void draw(current);

  const commit = () => {
    if (destroyed || editor.isDestroyed) return;
    window.clearTimeout(timer);
    current = ta.value;
    const pos = getPos();
    if (typeof pos !== 'number') return;
    const live = editor.state.doc.nodeAt(pos);
    if (!live || live.type !== node.type || (node.attrs.id && live.attrs.id !== node.attrs.id)) return;
    void draw(current);
    if (current === live.attrs.src) return;
    editor.view.dispatch(editor.view.state.tr.setNodeMarkup(pos, undefined, { ...live.attrs, src: current }));
  };
  // Commit while typing (debounced), not only on blur, so the preview and the
  // autosave follow along.
  ta.addEventListener('input', () => {
    current = ta.value;
    drawGeneration++;
    window.clearTimeout(timer);
    timer = window.setTimeout(commit, 200);
  }, { signal: events.signal });
  ta.addEventListener('blur', commit, { signal: events.signal });
  ta.addEventListener('zufe:commit-pending', commit, { signal: events.signal });
  // Keep ProseMirror from hijacking editing inside the textarea.
  ta.addEventListener('keydown', (e) => {
    if (isSaveShortcut(e)) { commit(); return; } // let the app's Ctrl/Cmd+S see the latest source
    e.stopPropagation();
  }, { signal: events.signal });
  ta.addEventListener('mousedown', (e) => e.stopPropagation(), { signal: events.signal });

  return {
    dom,
    update(updated: PMNode) {
      if (updated.type.name !== 'mathBlock') return false;
      const changed = updated.attrs.src !== node.attrs.src || updated.attrs.id !== node.attrs.id;
      node = updated;
      if (changed && updated.attrs.src !== current) {
        window.clearTimeout(timer);
        current = updated.attrs.src;
        ta.value = current;
        void draw(current);
      }
      return true;
    },
    selectNode() { dom.classList.add('selected'); },
    deselectNode() { dom.classList.remove('selected'); },
    stopEvent(e: Event) { return e.target === ta; },
    ignoreMutation() { return true; },
    destroy() { destroyed = true; drawGeneration++; window.clearTimeout(timer); events.abort(); },
  };
}
