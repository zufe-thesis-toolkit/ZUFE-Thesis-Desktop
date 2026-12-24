import * as monaco from '@theia/monaco-editor-core';
import type { EditorProps } from './props';
import { render } from './math';
import { queryAt, referenceChoices, referenceText, types, type Choice } from './reference-hover';

const transfer = 'application/x-zufe-reference';
type Payload = { text: string } | { key: string; block?: boolean };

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
    items: Choice[] = [],
    composing = false,
    applying = false,
    scheduled = false,
    disposed = false;
  let displayed: string | undefined;
  function querying(line: number, text?: string) {
    const key = text !== undefined ? line + ':' + text : undefined;
    if (displayed === key) return;
    displayed = key;
    props().onQuery(text !== undefined ? { chapterId: props().chapterId, line, text } : undefined);
  }
  function close() {
    querying(0);
    picker.hidden = true;
    scheduled = false;
    start = undefined;
    items = [];
    picker.replaceChildren();
  }
  function apply(range: monaco.Range, payload: Payload) {
    const line = model.getLineContent(range.startLineNumber);
    const text =
      'text' in payload
        ? payload.text
        : referenceText(
            props().names.displayName(payload.key),
            !!payload.block,
            line.slice(0, range.startColumn - 1),
            line.slice(range.endColumn - 1),
          );
    if (typeof text !== 'string' || props().readOnly) return;
    close();
    applying = true;
    try {
      editor.focus();
      editor.pushUndoStop();
      editor.executeEdits('zufe.reference', [{ range, text, forceMoveMarkers: true }]);
      editor.pushUndoStop();
    } finally {
      applying = false;
    }
  }
  function select(i: number) {
    const item = items[i],
      end = editor.getPosition();
    if (!start || !end || !item) return;
    const line = model.getLineContent(start.lineNumber);
    const braced = !!item.insert && line[start.column - 2] === '{';
    const from = braced ? start.delta(0, -1) : start;
    const to = braced && line[end.column - 1] === '}' ? end.delta(0, 1) : end;
    apply(monaco.Range.fromPositions(from, to), { key: item.key, block: item.insert });
  }
  // Layout and editor scrolling only reposition the panel. Neither changes the
  // active query, highlighted row, scroll position or composition session.
  function place() {
    if (!start || picker.hidden || disposed) return;
    const point = editor.getScrolledVisiblePosition(start);
    if (!point) return;
    const box = host.getBoundingClientRect();
    const y = Math.min(box.bottom - point.height, Math.max(box.top, box.top + point.top));
    const h = picker.offsetHeight;
    const x = Math.max(box.left, Math.min(box.right - picker.offsetWidth, box.left + point.left));
    picker.style.left = Math.max(4, Math.min(window.innerWidth - picker.offsetWidth - 6, x)) + 'px';
    picker.style.top =
      (y + h + point.height + 4 < window.innerHeight ? y + point.height + 2 : Math.max(4, y - h - 2)) + 'px';
  }
  function rows() {
    const fragment = document.createDocumentFragment();
    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'zt-refs-empty';
      empty.setAttribute('role', 'status');
      empty.textContent = '没有匹配的引用，试试其他名称。';
      fragment.append(empty);
    }
    for (const [index, item] of items.entries()) {
      const row = document.createElement('div');
      const [label, icon, color] = types[item.kind];
      row.dataset.key = item.key;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(index === active));
      const action = (item.insert ? '插入' : '引用') + label;
      row.setAttribute('aria-label', action + ' @' + item.displayName);
      const glyph = document.createElement('i');
      glyph.className = 'codicon codicon-' + icon;
      glyph.style.color = color;
      const title = document.createElement('span');
      title.className = 'zt-ref-text zt-truncate';
      if (item.kind !== 'equation' || !render(title, { latex: item.title, start: 0, end: 0, display: false }))
        title.textContent = item.kind === 'section' || item.kind === 'bib' ? item.title : item.displayName!;
      const key = document.createElement('small');
      key.className = 'zt-truncate';
      key.textContent = item.kind === 'bib' ? '@' + item.displayName : action;
      row.title =
        item.kind === 'bib'
          ? '引用文献 @' + item.displayName
          : item.kind === 'section'
            ? '引用章节“' + item.title + '”'
            : item.insert
              ? '在正文中插入' + label + '“' + item.displayName + '”'
              : '引用“' + item.displayName + '”的' + label + '编号';
      key.dataset.action = item.insert ? 'insert' : 'reference';
      row.append(glyph, title, key);
      row.onmousedown = (e) => {
        e.preventDefault();
        if (e.button === 0) select(index);
      };
      fragment.append(row);
    }
    picker.replaceChildren(fragment);
    picker.scrollTop = 0;
  }
  function update() {
    if (!scheduled || disposed) return;
    scheduled = false;
    const pos = editor.getPosition();
    if (!pos || props().readOnly || (!composing && (!editor.hasTextFocus() || !editor.getSelection()?.isEmpty())))
      return close();
    const query = queryAt(model.getLineContent(pos.lineNumber), pos.column - 1);
    if (!query) {
      if (composing && start) return;
      return close();
    }
    const at = new monaco.Position(pos.lineNumber, query.offset + 1);
    if (start ? !at.equals(start) : fenced(model, pos.lineNumber)) return close();
    start = at;
    const next = referenceChoices(props(), query.text, query.blank, query.block);
    const changed =
      picker.hidden ||
      items.length !== next.length ||
      next.some(
        (item, i) =>
          item.insert !== items[i].insert ||
          item.displayName !== items[i].displayName ||
          item.key !== items[i].key ||
          item.title !== items[i].title ||
          item.kind !== items[i].kind,
      );
    items = next;
    if (changed) {
      active = 0;
      rows();
    }
    picker.hidden = false;
    querying(pos.lineNumber, items.length || !query.text ? query.text : undefined);
    place();
  }
  // Monaco emits content and cursor events separately, in both orders across
  // IMEs. Inspect the resulting buffer and final caret together.
  function schedule() {
    if (disposed || scheduled || applying) return;
    scheduled = true;
    queueMicrotask(update);
  }
  const refresh = () => {
    if (start) schedule();
  };
  const keydown = (e: KeyboardEvent) => {
    if (picker.hidden || composing || e.isComposing || e.keyCode === 229) return;
    if (e.key === ' ') return close();
    if (!['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(e.key)) return;
    if (!items.length && e.key !== 'Escape') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === 'Escape') return close();
    if (e.key === 'Enter' || e.key === 'Tab') return select(active);
    picker.children[active].setAttribute('aria-selected', 'false');
    active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
    const selected = picker.children[active] as HTMLElement;
    selected.setAttribute('aria-selected', 'true');
    if (selected.offsetTop < picker.scrollTop) picker.scrollTop = selected.offsetTop;
    else if (selected.offsetTop + selected.offsetHeight > picker.scrollTop + picker.clientHeight)
      picker.scrollTop = selected.offsetTop + selected.offsetHeight - picker.clientHeight;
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
  picker.onmousedown = (e) => e.preventDefault();
  const events = [
    editor.onDidBlurEditorText(close),
    editor.onDidScrollChange(place),
    editor.onDidLayoutChange(place),
    editor.onMouseDown(close),
    editor.onDidChangeCursorSelection(refresh),
    editor.onDidCompositionStart(() => {
      composing = true;
    }),
    editor.onDidCompositionEnd(() => {
      composing = false;
      refresh();
    }),
    editor.onDidChangeModelContent((e) => {
      if (applying) return;
      if (e.isUndoing || e.isRedoing || e.isFlush || e.changes.length !== 1) return close();
      if (/^\{?@[^@{}\s]*$/u.test(e.changes[0].text)) {
        start = undefined;
        schedule();
      } else refresh();
    }),
  ];
  return {
    refresh,
    get active() {
      return !picker.hidden;
    },
    dispose() {
      disposed = true;
      events.forEach((event) => event.dispose());
      host.removeEventListener('keydown', keydown, true);
      host.removeEventListener('dragover', allow, true);
      host.removeEventListener('drop', drop, true);
      querying(0);
      picker.remove();
    },
  };
}
