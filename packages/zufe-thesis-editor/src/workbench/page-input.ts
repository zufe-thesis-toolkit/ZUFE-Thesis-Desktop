import type { Editor } from '@tiptap/core';
import { Fragment, Slice, DOMParser as PMDOMParser, type Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Selection, TextSelection, type SelectionBookmark, type Transaction } from '@tiptap/pm/state';
import { chainCommands, createParagraphNear, deleteSelection, joinBackward, joinForward, liftEmptyBlock, newlineInCode, selectNodeBackward, selectNodeForward, splitBlockKeepMarks } from '@tiptap/pm/commands';
import { closeHistory } from '@tiptap/pm/history';
import { shouldOpenReference } from './reference-trigger';

export interface PageComposition {
  active: boolean;
  text: string;
  from: number;
  to: number;
}
export interface PageInputCallbacks {
  onSelectionChanged: (change: { preserveVerticalColumn: boolean; affinity?: -1 | 1; revealCaret?: boolean }) => void;
  onTextChanged?: () => void;
  onComposition?: (composition: PageComposition) => void;
  onMoveVertical?: (direction: -1 | 1, extend: boolean) => void;
  onHomeEnd?: (edge: 'start' | 'end', extend: boolean) => boolean | void;
  onRequestReference?: () => void;
}
export interface PageInputHandle {
  readonly element: HTMLTextAreaElement;
  readonly isComposing: boolean;
  focus(): void;
  setPosition(left: number, top: number, height: number): void;
  destroy(): void;
}

const SLICE_MIME = 'application/x-zufe-thesis-slice+json';
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const words = new Intl.Segmenter(undefined, { granularity: 'word' });

/** Native keyboard/IME transport for Typst pages. The textarea never supplies
 * document layout or cursor coordinates; ProseMirror remains the editing model.
 * Mount element in the page overlay and place it at the compiler-derived caret
 * so the operating system can position its IME candidate window there. */
export function createPageInput(editor: Editor, callbacks: PageInputCallbacks): PageInputHandle {
  const element = document.createElement('textarea');
  element.className = 'zufe-page-input';
  element.setAttribute('aria-label', '论文正文输入');
  element.setAttribute('autocomplete', 'off');
  element.setAttribute('autocorrect', 'off');
  element.setAttribute('autocapitalize', 'off');
  element.spellcheck = false;
  element.wrap = 'off';
  element.rows = 1;
  element.style.cssText = 'position:absolute;left:0;top:0;width:2px;height:20px;padding:0;margin:0;border:0;outline:0;resize:none;overflow:hidden;opacity:0;color:transparent;caret-color:transparent;background:transparent;pointer-events:none;white-space:pre;';
  const events = new AbortController();
  let destroyed = false;
  let composition: { bookmark: SelectionBookmark; text: string } | null = null;
  let compositionTail: string | null = null;
  let tailTimer: ReturnType<typeof setTimeout> | null = null;
  let handledBeforeInput: { type: string; data: string | null } | null = null;
  let preserveVerticalColumn = false;
  let navigationAffinity: -1 | 1 | undefined;
  let userInput = false;
  const navigationBoundaries = new WeakMap<PMNode, { graphemes: number[]; wordStarts: number[]; wordEnds: number[] }>();

  // Keep provenance synchronous: appended input-rule/history transactions are
  // part of this user action, but later programmatic changes are not.
  function onUserEvent<K extends keyof HTMLElementEventMap>(type: K, listener: (event: HTMLElementEventMap[K]) => void): void {
    element.addEventListener(type, event => {
      const previous = userInput; userInput = true;
      try { listener(event); } finally { userInput = previous; }
    }, { signal: events.signal });
  }

  function resetNative(): void {
    element.value = '';
    element.setSelectionRange(0, 0);
  }
  function clearTail(): void {
    compositionTail = null;
    if (tailTimer !== null) clearTimeout(tailTimer);
    tailTimer = null;
  }
  function compositionRange() {
    const selection = composition?.bookmark.resolve(editor.state.doc) ?? editor.state.selection;
    return { from: selection.from, to: selection.to };
  }
  function notifyComposition(active: boolean, text: string): void {
    callbacks.onComposition?.({ active, text, ...compositionRange() });
  }
  function editable(): boolean { return !destroyed && !editor.isDestroyed && editor.isEditable; }
  const dispatch = (transaction: Transaction) => editor.view.dispatch(transaction);
  function onTransaction({ transaction }: { transaction: Transaction }): void {
    if (destroyed) return;
    if (composition && transaction.docChanged) composition.bookmark = composition.bookmark.map(transaction.mapping);
    if (transaction.docChanged) callbacks.onTextChanged?.();
    if (transaction.docChanged || transaction.selectionSet || transaction.storedMarksSet) callbacks.onSelectionChanged({ preserveVerticalColumn, ...(userInput && (transaction.docChanged || transaction.selectionSet) ? { revealCaret: true } : {}), ...(navigationAffinity === undefined ? {} : { affinity: navigationAffinity }) });
  }
  editor.on('transaction', onTransaction);

  function insertText(text: string, allowReference = true): void {
    if (!editable() || !text) return;
    const { state, view } = editor;
    const { from, to } = state.selection;
    if (allowReference && callbacks.onRequestReference && shouldOpenReference(state, from, text, false)) {
      callbacks.onRequestReference();
      return;
    }
    // Preserve existing input rules without asking the hidden DOM for layout.
    if (allowReference && view.someProp('handleTextInput', handler => handler(view, from, to, text, () => state.tr.insertText(text, from, to)))) return;
    dispatch(state.tr.insertText(text, from, to));
  }
  function select(anchor: number, head = anchor, bias: -1 | 1 = 1): void {
    const { doc } = editor.state;
    const low = Math.max(0, Math.min(doc.content.size, anchor));
    const high = Math.max(0, Math.min(doc.content.size, head));
    dispatch(editor.state.tr.setSelection(TextSelection.between(doc.resolve(low), doc.resolve(high), bias)));
  }
  function withAffinity(affinity: -1 | 1, action: () => void): void {
    navigationAffinity = affinity;
    try { action(); } finally { navigationAffinity = undefined; }
  }
  function sectionSelection(): void {
    const point = editor.state.selection.$head;
    if (point.depth < 1 || point.node(1).type.name !== 'thesisSection') return;
    const from = point.start(1), to = point.end(1);
    select(from, to);
  }
  function homeEnd(edge: 'start' | 'end', extend: boolean): void {
    if (callbacks.onHomeEnd && callbacks.onHomeEnd(edge, extend) !== false) return;
    const selection = editor.state.selection;
    if (!selection.$head.parent.isTextblock) {
      const direction = edge === 'start' ? -1 : 1;
      const target = Selection.findFrom(direction < 0 ? selection.$from : selection.$to, direction, true);
      if (target) select(extend ? selection.anchor : target.head, target.head, direction);
      return;
    }
    const point = selection.$head;
    let start = point.start(), end = point.end();
    point.parent.forEach((node, offset) => {
      if (node.type.name !== 'hardBreak') return;
      if (offset < point.parentOffset) start = point.start() + offset + node.nodeSize;
      else end = Math.min(end, point.start() + offset);
    });
    const position = edge === 'start' ? start : end;
    select(extend ? selection.anchor : position, position);
  }
  function textAdjacent(direction: -1 | 1, word = false): number | null {
    const point = editor.state.selection.$head;
    if (point.parent.isTextblock) {
      let stops = navigationBoundaries.get(point.parent);
      if (!stops) {
        const text = point.parent.textBetween(0, point.parent.content.size, '', '\uFFFC');
        const wordSegments = [...words.segment(text)].filter(segment => segment.isWordLike || /[\p{Extended_Pictographic}\p{Regional_Indicator}\uFFFC]/u.test(segment.segment));
        stops = { graphemes: [0, ...Array.from(graphemes.segment(text), part => part.index + part.segment.length)], wordStarts: wordSegments.map(part => part.index), wordEnds: wordSegments.map(part => part.index + part.segment.length) };
        navigationBoundaries.set(point.parent, stops);
      }
      const offset = point.parentOffset;
      const candidates = word ? direction < 0 ? stops.wordStarts : stops.wordEnds : stops.graphemes;
      let low = 0, high = candidates.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (candidates[middle] < offset || (direction > 0 && candidates[middle] === offset)) low = middle + 1;
        else high = middle;
      }
      const target = candidates[direction < 0 ? low - 1 : low];
      if (target !== undefined) return point.start() + target;
      if (direction < 0 && offset > 0) return point.start();
      if (direction > 0 && offset < point.parent.content.size) return point.end();
    }
    return null;
  }
  function nextHorizontal(direction: -1 | 1, word: boolean): Selection {
    const { doc, selection } = editor.state;
    if (selection instanceof NodeSelection) return Selection.findFrom(direction < 0 ? selection.$from : selection.$to, direction) ?? selection;
    const position = textAdjacent(direction, word);
    if (position !== null) return TextSelection.create(doc, position);
    const probe = Math.max(0, Math.min(doc.content.size, selection.head + direction));
    return Selection.findFrom(doc.resolve(probe), direction) ?? selection;
  }
  function moveHorizontal(direction: -1 | 1, extend: boolean, word = false): void {
    const selection = editor.state.selection;
    if (!extend && !(selection instanceof NodeSelection) && !selection.empty) {
      select(direction < 0 ? selection.from : selection.to, undefined, direction); return;
    }
    const target = nextHorizontal(direction, word);
    if (!extend) { dispatch(editor.state.tr.setSelection(target)); return; }
    const head = target instanceof NodeSelection
      ? Selection.findFrom(direction < 0 ? target.$from : target.$to, direction, true)?.head
      : target.head;
    const anchor = selection instanceof NodeSelection
      ? Selection.findFrom(direction < 0 ? selection.$to : selection.$from, -direction, true)?.head
      : selection.anchor;
    if (head !== undefined && anchor !== undefined) select(anchor, head, direction);
  }
  function documentEdge(direction: -1 | 1, extend: boolean): void {
    const { doc, selection } = editor.state;
    const target = direction < 0 ? Selection.atStart(doc) : Selection.atEnd(doc);
    if (extend) select(selection.anchor, target.head, direction);
    else dispatch(editor.state.tr.setSelection(target));
  }
  function remove(direction: -1 | 1, word = false): void {
    if (!editable()) return;
    const { state } = editor;
    if (!state.selection.empty) { deleteSelection(state, dispatch); return; }
    const point = state.selection.$head;
    const inside = point.parent.isTextblock && (direction < 0 ? point.parentOffset > 0 : point.parentOffset < point.parent.content.size);
    if (inside) {
      const target = textAdjacent(direction, word) ?? state.selection.head;
      dispatch(state.tr.delete(Math.min(target, state.selection.head), Math.max(target, state.selection.head)));
    } else {
      // No EditorView argument: its DOM end-of-line test is not the Typst layout.
      (direction < 0 ? chainCommands(joinBackward, selectNodeBackward) : chainCommands(joinForward, selectNodeForward))(state, dispatch);
    }
  }
  function enter(hardBreak = false): void {
    if (!editable()) return;
    if (hardBreak) { editor.commands.setHardBreak(); return; }
    if (editor.isActive('listItem') && editor.commands.splitListItem('listItem')) return;
    chainCommands(newlineInCode, createParagraphNear, liftEmptyBlock, splitBlockKeepMarks)(editor.state, dispatch);
  }
  function history(redo = false): void { if (editable()) redo ? editor.commands.redo() : editor.commands.undo(); }

  onUserEvent('keydown', event => {
    if (destroyed || composition || event.isComposing || event.keyCode === 229) return;
    clearTail(); handledBeforeInput = null;
    const mod = (event.metaKey || event.ctrlKey) && !event.altKey;
    const key = event.key.toLowerCase();
    const handled = () => { event.preventDefault(); event.stopPropagation(); };
    if (mod && key === 'a') { handled(); sectionSelection(); return; }
    if (mod && key === 'z') { handled(); history(event.shiftKey); return; }
    if (mod && key === 'y') { handled(); history(true); return; }
    if (mod && ['b', 'i', 'u'].includes(key)) {
      handled();
      if (editable()) ({ b: () => editor.commands.toggleBold(), i: () => editor.commands.toggleItalic(), u: () => editor.commands.toggleUnderline() })[key as 'b' | 'i' | 'u']();
      return;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      handled();
      const direction = event.key === 'ArrowLeft' ? -1 : 1;
      withAffinity(direction < 0 ? 1 : -1, () => {
        if (event.metaKey) homeEnd(direction < 0 ? 'start' : 'end', event.shiftKey);
        else moveHorizontal(direction, event.shiftKey, event.altKey || event.ctrlKey);
      });
      return;
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      handled();
      if (event.metaKey) { withAffinity(event.key === 'ArrowUp' ? 1 : -1, () => documentEdge(event.key === 'ArrowUp' ? -1 : 1, event.shiftKey)); return; }
      preserveVerticalColumn = true;
      try { callbacks.onMoveVertical?.(event.key === 'ArrowUp' ? -1 : 1, event.shiftKey); }
      finally { preserveVerticalColumn = false; }
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      handled();
      withAffinity(event.key === 'Home' ? 1 : -1, () => {
        if (mod) documentEdge(event.key === 'Home' ? -1 : 1, event.shiftKey);
        else homeEnd(event.key === 'Home' ? 'start' : 'end', event.shiftKey);
      });
      return;
    }
    if (event.key === 'Enter') { handled(); enter(event.shiftKey); resetNative(); return; }
    if (event.key === 'Backspace' || event.key === 'Delete') {
      handled();
      const direction = event.key === 'Backspace' ? -1 : 1;
      if (event.metaKey && editor.state.selection.empty) { withAffinity(direction < 0 ? 1 : -1, () => homeEnd(direction < 0 ? 'start' : 'end', true)); if (editable()) deleteSelection(editor.state, dispatch); }
      else remove(direction, event.ctrlKey || event.altKey);
      resetNative(); return;
    }
    if (event.key === 'Tab' && editor.isActive('table') && (event.shiftKey ? editor.commands.goToPreviousCell() : editor.commands.goToNextCell())) { handled(); return; }
    if (mod && ['c', 'x', 'v', 's'].includes(key)) return;
    if (editor.view.someProp('handleKeyDown', handler => handler(editor.view, event))) handled();
  });

  function duplicateComposition(type: string, data: string | null): boolean {
    return compositionTail !== null && (type === 'insertFromComposition' || type === 'insertCompositionText' || (type === 'insertText' && data === compositionTail));
  }
  function nativeEdit(type: string, data: string | null): boolean {
    if (type === 'insertParagraph' || type === 'insertLineBreak') { enter(type === 'insertLineBreak'); return true; }
    if (type === 'deleteContentBackward' || type === 'deleteWordBackward') { remove(-1, type === 'deleteWordBackward'); return true; }
    if (type === 'deleteContentForward' || type === 'deleteWordForward') { remove(1, type === 'deleteWordForward'); return true; }
    if (type === 'deleteByCut') { if (editable()) deleteSelection(editor.state, dispatch); return true; }
    if (type === 'historyUndo' || type === 'historyRedo') { history(type === 'historyRedo'); return true; }
    if (['insertText', 'insertReplacementText', 'insertFromComposition'].includes(type) && data !== null) { insertText(data); return true; }
    return false;
  }
  onUserEvent('beforeinput', event => {
    const input = event as InputEvent;
    handledBeforeInput = null;
    if (composition || input.isComposing) return;
    if (duplicateComposition(input.inputType, input.data)) { input.preventDefault(); resetNative(); return; }
    if (!input.cancelable) return;
    if (nativeEdit(input.inputType, input.data)) {
      input.preventDefault(); handledBeforeInput = { type: input.inputType, data: input.data }; resetNative();
    }
  });
  onUserEvent('input', event => {
    const input = event as InputEvent;
    if (composition || input.isComposing) {
      if (composition) { composition.text = element.value || input.data || ''; notifyComposition(true, composition.text); }
      return;
    }
    if (duplicateComposition(input.inputType, input.data) || (handledBeforeInput?.type === input.inputType && handledBeforeInput.data === input.data)) {
      handledBeforeInput = null; resetNative(); return;
    }
    handledBeforeInput = null;
    if (!nativeEdit(input.inputType, input.data)) {
      const value = element.value || input.data || '';
      if (value) pasteText(value);
    }
    resetNative();
  });

  onUserEvent('compositionstart', () => {
    if (!editable()) return;
    clearTail(); handledBeforeInput = null; resetNative();
    composition = { bookmark: editor.state.selection.getBookmark(), text: '' };
    notifyComposition(true, '');
  });
  onUserEvent('compositionupdate', event => {
    if (!composition) return;
    composition.text = event.data;
    notifyComposition(true, event.data);
  });
  onUserEvent('compositionend', event => {
    if (!composition) return;
    const current = composition;
    const text = event.data ?? current.text;
    const range = current.bookmark.resolve(editor.state.doc);
    composition = null;
    if (editable() && text) dispatch(closeHistory(editor.state.tr.setSelection(range).insertText(text)));
    callbacks.onComposition?.({ active: false, text, from: range.from, to: range.to });
    resetNative();
    if (text) {
      compositionTail = text;
      tailTimer = setTimeout(clearTail, 250);
    }
  });

  function pasteText(text: string): void {
    if (!editable()) return;
    const clean = text.replace(/\r\n?/g, '\n');
    if (!clean) return;
    const { state } = editor;
    if (state.selection.$from.parent.type.spec.code || !clean.includes('\n')) { dispatch(closeHistory(state.tr.insertText(clean))); return; }
    const marks = state.storedMarks ?? state.selection.$from.marks();
    const paragraphs = clean.split('\n').map(line => state.schema.nodes.paragraph.create(null, line ? state.schema.text(line, marks) : null));
    dispatch(closeHistory(state.tr.replaceSelection(new Slice(Fragment.fromArray(paragraphs), 1, 1))));
  }
  for (const eventType of ['copy', 'cut'] as const) onUserEvent(eventType, event => {
    if (editor.state.selection.empty || !event.clipboardData) return;
    const slice = editor.state.selection.content();
    const serialized = editor.view.serializeForClipboard(slice);
    event.clipboardData.setData('text/plain', serialized.text);
    event.clipboardData.setData('text/html', serialized.dom.innerHTML);
    event.clipboardData.setData(SLICE_MIME, JSON.stringify(slice.toJSON()));
    event.preventDefault();
    if (eventType === 'cut' && editable()) dispatch(closeHistory(editor.state.tr.deleteSelection()));
    resetNative();
  });
  onUserEvent('paste', event => {
    if (!editable() || !event.clipboardData) return;
    clearTail(); handledBeforeInput = null;
    const data = event.clipboardData;
    let slice: Slice | null = null;
    const raw = data.getData(SLICE_MIME);
    if (raw) { try { slice = Slice.fromJSON(editor.schema, JSON.parse(raw)); } catch { /* Use standard clipboard formats below. */ } }
    const html = data.getData('text/html');
    if (!slice && html && !editor.state.selection.$from.parent.type.spec.code) {
      const document = element.ownerDocument.implementation.createHTMLDocument();
      document.body.innerHTML = html;
      slice = PMDOMParser.fromSchema(editor.schema).parseSlice(document.body, { preserveWhitespace: true });
    }
    if (editor.view.someProp('handlePaste', handler => handler(editor.view, event, slice ?? Slice.empty))) { event.preventDefault(); resetNative(); return; }
    event.preventDefault();
    if (slice) {
      let transformed = slice;
      editor.view.someProp('transformPasted', handler => { transformed = handler(transformed, editor.view, false); });
      dispatch(closeHistory(editor.state.tr.replaceSelection(transformed)));
    } else pasteText(data.getData('text/plain'));
    resetNative();
  });

  return {
    element,
    get isComposing() { return !!composition; },
    focus() { if (!destroyed) element.focus({ preventScroll: true }); },
    setPosition(left, top, height) {
      if (destroyed) return;
      element.style.left = `${Number.isFinite(left) ? left : 0}px`;
      element.style.top = `${Number.isFinite(top) ? top : 0}px`;
      element.style.height = `${Math.max(1, Number.isFinite(height) ? height : 20)}px`;
      element.style.fontSize = element.style.height;
      element.style.lineHeight = element.style.height;
    },
    destroy() {
      if (destroyed) return;
      destroyed = true; clearTail(); events.abort(); editor.off('transaction', onTransaction); composition = null; element.remove();
    },
  };
}
