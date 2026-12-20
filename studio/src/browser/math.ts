import * as monaco from '@theia/monaco-editor-core';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import '../../src/browser/math.css';
import { formulas, type Formula } from '../common/inline-math';

export function render(node: HTMLElement, f: Formula) {
  try {
    katex.render(f.latex, node, {
      displayMode: f.display,
      throwOnError: true,
      trust: false,
      strict: 'ignore',
      maxSize: 12,
      maxExpand: 500,
    });
    return true;
  } catch {
    return false;
  }
}

// The editor always owns the original text. Only the popover is typeset.
export function mathHover(editor: monaco.editor.IStandaloneCodeEditor) {
  const model = editor.getModel()!;
  const host = editor.getDomNode()!;
  const tip = document.createElement('div');
  tip.className = 'zt-formula-popup';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  (host.closest('.zt-workspace') || host).append(tip);
  let current: Formula | undefined;
  let version = -1,
    ranges: Formula[] = [];
  const hide = () => {
    current = undefined;
    tip.hidden = true;
  };
  const events = [
    editor.onDidChangeModelContent(hide),
    editor.onDidScrollChange(hide),
    editor.onMouseLeave(hide),
    editor.onMouseDown(hide),
    editor.onKeyDown(hide),
    editor.onMouseMove((e) => {
      const pos = e.target.position;
      if (!pos || e.target.type !== monaco.editor.MouseTargetType.CONTENT_TEXT) return hide();
      if (version !== model.getVersionId()) {
        version = model.getVersionId();
        ranges = formulas(model.getValue());
      }
      const offset = model.getOffsetAt(pos);
      const found = ranges.find((f) => offset >= f.start && offset < f.end);
      if (!found) return hide();
      if (current === found) return;
      hide();
      if (!render(tip, found)) return;
      tip.hidden = false;
      current = found;
      const { clientX: x, clientY: y } = e.event.browserEvent;
      tip.style.left = Math.max(6, Math.min(x - 12, window.innerWidth - tip.offsetWidth - 10)) + 'px';
      tip.style.top =
        Math.max(
          6,
          y > tip.offsetHeight + 24
            ? y - tip.offsetHeight - 16
            : Math.min(y + 22, window.innerHeight - tip.offsetHeight - 8),
        ) + 'px';
    }),
  ];
  return () => {
    events.forEach((e) => e.dispose());
    tip.remove();
  };
}
