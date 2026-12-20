import * as monaco from '@theia/monaco-editor-core';
import type { Target } from '../common/protocol';
import type { EditorProps } from './props';
import { render } from './math';

const types = {
  image: ['插入图片', 'file-media', '#4ec9b0'],
  figure: ['插图', 'file-media', '#4ec9b0'],
  section: ['章节', 'file-text', '#6aaff6'],
  table: ['表格', 'table', '#cca0e9'],
  equation: ['公式', 'symbol-operator', '#d7ba7d'],
  code: ['代码', 'code', '#9cdcfe'],
  algorithm: ['算法', 'list-ordered', '#c586c0'],
  bib: ['文献', 'book', '#e69068'],
};
type Choice = { key: string; kind: Target['kind'] | 'image'; title: string };
const transfer = 'application/x-zufe-reference';
function reference(key: string, image: boolean, before: string, after: string) {
  if (image) return (before.trim() ? '\n\n' : '') + '@' + key + (after.trim() ? '\n\n' : '');
  const gap = before && !/[\s\[]$/.test(before) ? ' ' : '';
  return gap + '@' + key + (/^[\w.:-]/.test(after) ? ' ' : '');
}

export function referenceMenu(
  editor: monaco.editor.IStandaloneCodeEditor,
  props: () => EditorProps,
  fenced: (model: monaco.editor.ITextModel, line: number) => boolean,
) {
  const model = editor.getModel()!;
  const host = editor.getDomNode()!;
  const picker = document.createElement('div');
  picker.className = 'zt-refs zt-scroll';
  picker.hidden = true;
  picker.setAttribute('role', 'listbox');
  picker.setAttribute('aria-label', '插入引用');
  (host.closest('.zt-workspace') || host).append(picker);
  let active = 0,
    start: monaco.Position | undefined,
    items: Choice[] = [];
  const close = () => {
    picker.hidden = true;
    start = undefined;
    items = [];
    picker.replaceChildren();
  };
  function apply(range: monaco.Range, payload: { text: string } | { key: string; image: boolean }) {
    const line = model.getLineContent(range.startLineNumber);
    const text =
      'text' in payload
        ? payload.text
        : reference(
            payload.key,
            payload.image,
            line.slice(0, range.startColumn - 1),
            line.slice(range.endColumn - 1),
          );
    if (typeof text !== 'string') return;
    close();
    editor.focus();
    editor.pushUndoStop();
    editor.executeEdits('zufe.reference', [{ range, text, forceMoveMarkers: true }]);
    editor.pushUndoStop();
  }
  function select(i: number) {
    const item = items[i],
      end = editor.getPosition();
    if (start && end && item)
      apply(monaco.Range.fromPositions(start, end), { key: item.key, image: item.kind === 'image' });
  }
  function show() {
    const pos = editor.getPosition();
    if (!pos || !editor.hasTextFocus() || props().readOnly || fenced(model, pos.lineNumber)) return close();
    const line = model.getLineContent(pos.lineNumber).slice(0, pos.column - 1);
    const query = line.match(/@([^@\s]*)$/u);
    if (!query || /\\$/.test(line.slice(0, query.index))) return close();
    start = new monaco.Position(pos.lineNumber, pos.column - query[0].length);
    const point = editor.getScrolledVisiblePosition(start);
    if (!point) return close();
    const { targets, assets } = props();
    const images: Choice[] = assets.map((a) => ({ key: 'fig-' + a.reference, kind: 'image', title: a.name }));
    const blank = !line.slice(0, query.index).trim();
    const existing = new Set(targets.map((t) => t.key));
    const names = new Set(images.map((t) => t.key));
    const list = blank
      ? [...images, ...targets.filter((t) => !names.has(t.key))]
      : [...targets, ...images.filter((t) => !existing.has(t.key))];
    const search = query[1].toLowerCase();
    items = list.filter((i) => (types[i.kind][0] + i.title + i.key).toLowerCase().includes(search));
    if (!items.length) return close();
    active = 0;
    const rows = document.createDocumentFragment();
    for (const [index, item] of items.entries()) {
      const row = document.createElement('div');
      const [label, icon, color] = types[item.kind];
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(index === 0));
      row.setAttribute('aria-label', label + ' ' + item.title + ' @' + item.key);
      const glyph = document.createElement('i');
      glyph.className = 'codicon codicon-' + icon;
      glyph.style.color = color;
      glyph.title = label;
      const title = document.createElement('span');
      title.className = 'zt-ref-text zt-truncate';
      if (item.kind !== 'equation' || !render(title, { latex: item.title, start: 0, end: 0, display: false }))
        title.textContent = item.title;
      const key = document.createElement('small');
      key.className = 'zt-truncate';
      key.textContent = '@' + item.key;
      row.append(glyph, title, key);
      row.onmousedown = (e) => {
        e.preventDefault();
        select(index);
      };
      rows.append(row);
    }
    picker.replaceChildren(rows);
    picker.hidden = false;
    picker.scrollTop = 0;
    const box = host.getBoundingClientRect();
    const y = box.top + point.top,
      h = picker.offsetHeight;
    picker.style.left =
      Math.max(4, Math.min(window.innerWidth - picker.offsetWidth - 6, box.left + point.left)) + 'px';
    picker.style.top =
      (y + h + point.height + 4 < window.innerHeight ? y + point.height + 2 : Math.max(4, y - h - 2)) + 'px';
  }
  const keydown = (e: KeyboardEvent) => {
    if (picker.hidden || e.isComposing) return;
    if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'Escape') return close();
    if (e.key === 'Enter' || e.key === 'Tab') return select(active);
    picker.children[active].setAttribute('aria-selected', 'false');
    active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    picker.children[active].setAttribute('aria-selected', 'true');
    picker.children[active].scrollIntoView({ block: 'nearest' });
  };
  const allow = (e: DragEvent) => {
    if (!e.dataTransfer?.types.includes(transfer) || props().readOnly) return false;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = 'copy';
    return true;
  };
  const drop = (e: DragEvent) => {
    if (!allow(e)) return;
    const pos = editor.getTargetAtClientPoint(e.clientX, e.clientY)?.position;
    if (!pos || fenced(model, pos.lineNumber)) return;
    let value;
    try {
      value = JSON.parse(e.dataTransfer!.getData(transfer));
    } catch {
      return;
    }
    if (value && (typeof value.text === 'string' || typeof value.key === 'string')) {
      editor.focus();
      editor.setPosition(pos);
      apply(monaco.Range.fromPositions(pos), value);
    }
  };
  host.addEventListener('dragover', allow, true);
  host.addEventListener('drop', drop, true);
  host.addEventListener('keydown', keydown, true);
  const events = [
    editor.onDidBlurEditorText(close),
    editor.onDidScrollChange(close),
    editor.onMouseDown(close),
    editor.onDidChangeCursorPosition((e) => {
      if (e.reason === monaco.editor.CursorChangeReason.Explicit) close();
    }),
    editor.onDidChangeModelContent((e) => {
      const text = e.changes[0]?.text;
      if (e.changes.length === 1 && (text === '@' || !picker.hidden))
        queueMicrotask(() => {
          if (!editor.getModel()) return;
          show();
        });
      else close();
    }),
  ];
  return () => {
    events.forEach((e) => e.dispose());
    host.removeEventListener('keydown', keydown, true);
    host.removeEventListener('dragover', allow, true);
    host.removeEventListener('drop', drop, true);
    picker.remove();
  };
}
