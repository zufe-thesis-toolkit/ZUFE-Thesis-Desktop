// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor, type JSONContent } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { buildExtensions } from '../editor';
import { createPageInput, type PageInputCallbacks, type PageInputHandle } from './page-input';

const mounted: { editor: Editor; input: PageInputHandle }[] = [];
afterEach(() => { for (const item of mounted.splice(0)) { item.input.destroy(); item.editor.destroy(); } document.body.replaceChildren(); });
function setup(text = '原有内容', callbacks: Partial<PageInputCallbacks> = {}, blocks?: JSONContent[]) {
  const element = document.createElement('div'); element.style.display = 'none'; document.body.append(element);
  const paragraph = (text: string, id: string) => ({ type: 'paragraph', attrs: { id }, content: text ? [{ type: 'text', text }] : undefined });
  const resources = blocks?.filter(block => block.type === 'resourceBlock').map(block => ({ id: block.attrs?.resourceId })) ?? [];
  const editor = new Editor({ element, extensions: buildExtensions([], true), editorProps: { handleScrollToSelection: () => true }, content: { type: 'doc', attrs: { resources }, content: [
    { type: 'thesisSection', attrs: { id: 'abstract', kind: 'abstract-cn', title: '中文摘要' }, content: [paragraph('固定摘要', 'abstract-p')] },
    { type: 'thesisSection', attrs: { id: 'body', kind: 'body', title: '正文' }, content: blocks ?? [paragraph(text, 'body-p')] },
    { type: 'thesisSection', attrs: { id: 'conclusion', kind: 'conclusion', title: '结论' }, content: [paragraph('固定结论', 'conclusion-p')] },
  ] } });
  const selectionChanged = vi.fn();
  const input = createPageInput(editor, { onSelectionChanged: selectionChanged, ...callbacks });
  document.body.append(input.element); input.focus();
  const body = () => { let node = editor.state.doc.firstChild!; editor.state.doc.forEach(item => { if (item.attrs.id === 'body') node = item; }); return node; };
  const start = () => { let position = -1; editor.state.doc.descendants((node, pos) => { if (node.attrs.id === 'body') { position = pos + 2; return false; } }); return position; };
  const select = (from: number, to = from) => editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, start() + from, start() + to)));
  select(0); mounted.push({ editor, input });
  return { editor, input, body, start, select, selectionChanged };
}
function key(input: PageInputHandle, key: string, options: KeyboardEventInit = {}) { const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }); input.element.dispatchEvent(event); return event; }
function native(input: PageInputHandle, inputType: string, data: string | null, type = 'beforeinput', cancelable = true) {
  const event = new InputEvent(type, { inputType, data, bubbles: true, cancelable }); input.element.dispatchEvent(event); return event;
}
function composition(input: PageInputHandle, type: string, data = '') {
  const event = new CompositionEvent(type, { data, bubbles: true });
  // Happy DOM currently drops CompositionEventInit.data.
  Object.defineProperty(event, 'data', { value: data });
  input.element.dispatchEvent(event);
}
function clipboard(input: PageInputHandle, type: string, values: Record<string, string> = {}) {
  const data = new Map(Object.entries(values));
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { getData: (type: string) => data.get(type) ?? '', setData: (type: string, text: string) => data.set(type, text), files: [], items: [] } });
  input.element.dispatchEvent(event); return { data, event };
}

describe('Typst page native input transport', () => {
  it('replaces the model selection once and never focuses the hidden editor', () => {
    const { editor, input, body, select, selectionChanged } = setup(); select(1, 3);
    expect(native(input, 'insertText', '新').defaultPrevented).toBe(true);
    native(input, 'insertText', '新', 'input');
    expect(body().textContent).toBe('原新容');
    expect(editor.state.selection.from).toBe(editor.state.selection.to);
    expect(selectionChanged).toHaveBeenCalled();
    expect(document.activeElement).toBe(input.element);
    expect(input.element.value).toBe('');
  });
  it('supports non-cancelable native input without reusing the previous beforeinput token', () => {
    const { input, body } = setup('');
    native(input, 'insertText', 'a');
    native(input, 'insertText', 'a', 'beforeinput', false);
    input.element.value = 'a'; native(input, 'insertText', 'a', 'input', false);
    input.element.value = 'b'; native(input, '', null, 'input', false);
    expect(body().textContent).toBe('aab');
  });
  it('commits Chinese IME once, preserves its replacement range, and undoes as one edit', () => {
    const onComposition = vi.fn();
    const { editor, input, body, select } = setup('你好世界', { onComposition }); select(0, 2);
    composition(input, 'compositionstart');
    for (const value of ['n', 'ni', '新']) { input.element.value = value; composition(input, 'compositionupdate', value); native(input, 'insertCompositionText', value, 'input'); }
    expect(body().textContent).toBe('你好世界'); expect(input.isComposing).toBe(true);
    composition(input, 'compositionend', '新'); composition(input, 'compositionend', '新');
    native(input, 'insertFromComposition', '新'); native(input, 'insertFromComposition', '新', 'input'); native(input, 'insertText', '新', 'input');
    expect(body().textContent).toBe('新世界'); expect(input.isComposing).toBe(false);
    expect(onComposition).toHaveBeenLastCalledWith(expect.objectContaining({ active: false, text: '新' }));
    key(input, 'z', { metaKey: true }); expect(body().textContent).toBe('你好世界');
    expect(document.activeElement).toBe(input.element); expect(editor.view.hasFocus()).toBe(false);
  });
  it('maps a composing replacement over intervening document transactions', () => {
    const onComposition = vi.fn();
    const { editor, input, body, select, start } = setup('前旧后', { onComposition }); select(1, 2);
    composition(input, 'compositionstart'); composition(input, 'compositionupdate', 'xin');
    editor.view.dispatch(editor.state.tr.insertText('新增', start()));
    composition(input, 'compositionend', '新');
    expect(onComposition).toHaveBeenLastCalledWith({ active: false, text: '新', from: start() + 3, to: start() + 4 });
    expect(body().textContent).toBe('新增前新后');
    key(input, '新'); native(input, 'insertText', '新');
    expect(body().textContent).toBe('新增前新新后');
  });
  it('cancels composition without deleting the original selection', () => {
    const { input, body, select } = setup('原内容'); select(0, 1);
    composition(input, 'compositionstart'); composition(input, 'compositionupdate', 'yuan'); composition(input, 'compositionend', '');
    expect(body().textContent).toBe('原内容');
  });
  it('writes continuously across Enter, including a second Enter and a blank paragraph', () => {
    const { input, body } = setup('');
    native(input, 'insertText', '第一段'); key(input, 'Enter'); native(input, 'insertText', '第二段'); key(input, 'Enter'); key(input, 'Enter'); native(input, 'insertText', '第四段');
    expect(body().toJSON().content?.map((node: JSONContent) => node.content?.[0]?.text ?? '')).toEqual(['第一段', '第二段', '', '第四段']);
    expect(document.activeElement).toBe(input.element);
  });
  it('pastes multiple paragraphs in one undo step while retaining prefix and suffix', () => {
    const { input, body, select } = setup('前后'); select(1);
    expect(clipboard(input, 'paste', { 'text/plain': '一\r\n二\n\n三' }).event.defaultPrevented).toBe(true);
    expect(body().toJSON().content?.map((node: JSONContent) => node.content?.[0]?.text ?? '')).toEqual(['前一', '二', '', '三后']);
    key(input, 'z', { ctrlKey: true }); expect(body().textContent).toBe('前后');
  });
  it('moves and deletes complete graphemes and keeps a Shift selection anchor', () => {
    const emoji = '👨‍👩‍👧‍👦', combined = 'e\u0301';
    const { editor, input, body, select, start } = setup(`A${emoji}${combined}Z`); select(1 + emoji.length + combined.length);
    key(input, 'ArrowLeft', { shiftKey: true });
    expect(editor.state.selection.anchor).toBe(start() + 1 + emoji.length + combined.length);
    expect(editor.state.selection.head).toBe(start() + 1 + emoji.length);
    key(input, 'Backspace'); expect(body().textContent).toBe(`A${emoji}Z`);
    key(input, 'Backspace'); expect(body().textContent).toBe('AZ');
    select(1); key(input, 'Delete'); expect(body().textContent).toBe('A');
  });
  it('selects and replaces only the current section with Cmd+A', () => {
    const { editor, input, body } = setup('正文');
    key(input, 'a', { metaKey: true }); native(input, 'insertText', '替换正文');
    expect(body().textContent).toBe('替换正文');
    expect(editor.state.doc.childCount).toBe(3); expect(editor.state.doc.firstChild!.textContent).toBe('固定摘要'); expect(editor.state.doc.lastChild!.textContent).toBe('固定结论');
  });
  it('copies rich content, cuts it once, and restores its marks when pasted', () => {
    const { editor, input, body, select } = setup('粗体'); select(0, 2); key(input, 'b', { metaKey: true });
    const copy = clipboard(input, 'copy');
    expect(copy.data.get('text/plain')).toBe('粗体'); expect(copy.data.get('text/html')).toContain('strong');
    clipboard(input, 'cut'); expect(body().textContent).toBe('');
    clipboard(input, 'paste', Object.fromEntries(copy.data)); expect(body().textContent).toBe('粗体');
    expect(body().firstChild!.firstChild!.marks.map(mark => mark.type.name)).toContain('bold');
    expect(document.activeElement).toBe(input.element); expect(editor.view.hasFocus()).toBe(false);
  });
  it('delegates visual vertical and line navigation without querying hidden DOM positions', () => {
    const onMoveVertical = vi.fn(), onHomeEnd = vi.fn();
    const { editor, input } = setup('正文', { onMoveVertical, onHomeEnd });
    const coords = vi.spyOn(editor.view, 'coordsAtPos').mockImplementation(() => { throw new Error('No hidden DOM geometry'); });
    key(input, 'ArrowUp', { shiftKey: true }); key(input, 'ArrowDown'); key(input, 'Home', { shiftKey: true }); key(input, 'ArrowRight', { metaKey: true });
    expect(onMoveVertical.mock.calls).toEqual([[-1, true], [1, false]]); expect(onHomeEnd.mock.calls).toEqual([['start', true], ['end', false]]); expect(coords).not.toHaveBeenCalled();
  });
  it('retains the vertical goal column only during consecutive vertical navigation', () => {
    let moveToNextLine: () => void = () => {};
    const { input, select, selectionChanged } = setup('第一行第二行', {
      onMoveVertical: () => moveToNextLine(),
    });
    // A renderer's vertical navigation changes the model selection synchronously.
    moveToNextLine = () => select(2);
    key(input, 'ArrowDown');
    expect(selectionChanged).toHaveBeenLastCalledWith({ preserveVerticalColumn: true, revealCaret: true });
    key(input, 'ArrowRight');
    expect(selectionChanged).toHaveBeenLastCalledWith({ preserveVerticalColumn: false, revealCaret: true, affinity: -1 });
    native(input, 'insertText', '字');
    expect(selectionChanged).toHaveBeenLastCalledWith({ preserveVerticalColumn: false, revealCaret: true });
  });
  it('routes references and removes all input listeners on destruction', () => {
    const onRequestReference = vi.fn(); const { input, body } = setup('', { onRequestReference });
    native(input, 'insertText', '@'); expect(onRequestReference).toHaveBeenCalledOnce(); expect(body().textContent).toBe('');
    input.destroy(); native(input, 'insertText', 'after destroy'); expect(body().textContent).toBe('');
  });
  it('requests caret visibility for native keyboard actions, never for a later programmatic selection', () => {
    const { input, select, selectionChanged } = setup('正文');
    key(input, 'ArrowRight');
    expect(selectionChanged).toHaveBeenLastCalledWith(expect.objectContaining({ revealCaret: true }));
    select(0);
    expect(selectionChanged).toHaveBeenLastCalledWith({ preserveVerticalColumn: false });
    native(input, 'insertText', '字');
    expect(selectionChanged).toHaveBeenLastCalledWith(expect.objectContaining({ revealCaret: true }));
    select(2);
    expect(selectionChanged).toHaveBeenLastCalledWith({ preserveVerticalColumn: false });
  });
  it('collapses a range toward the pressed arrow without moving one character beyond it', () => {
    const { editor, input, select, start } = setup('甲Ae\u0301👨‍👩‍👧‍👦乙');
    select(1, 4); key(input, 'ArrowRight');
    expect(editor.state.selection.head).toBe(start() + 4);
    select(4, 1); key(input, 'ArrowLeft');
    expect(editor.state.selection.head).toBe(start() + 1);
  });
  it('moves by whole words across punctuation and whitespace, preserving emoji and Shift anchors', () => {
    const text = '中文 Alpha,   beta e\u0301 👨‍👩‍👧‍👦 🇨🇳 end';
    const { editor, input, select, start } = setup(text);
    select(text.indexOf('beta')); key(input, 'ArrowLeft', { altKey: true });
    expect(editor.state.selection.head).toBe(start() + text.indexOf('Alpha'));
    select(text.indexOf('Alpha') + 5); key(input, 'ArrowRight', { altKey: true, shiftKey: true });
    expect(editor.state.selection.anchor).toBe(start() + text.indexOf('Alpha') + 5);
    expect(editor.state.selection.head).toBe(start() + text.indexOf('beta') + 4);
    select(text.indexOf('👨')); key(input, 'ArrowRight', { altKey: true });
    expect(editor.state.selection.head).toBe(start() + text.indexOf(' 🇨🇳'));
    key(input, 'ArrowRight', { altKey: true });
    expect(editor.state.selection.head).toBe(start() + text.indexOf(' end'));
    key(input, 'Backspace', { altKey: true });
    expect(editor.state.doc.textContent).toContain('👨‍👩‍👧‍👦  end');
  });
  it('walks inline references as one position and never splits marked grapheme clusters', () => {
    const emoji = '👨‍👩‍👧‍👦';
    const { editor, input, select, start, body } = setup('', {}, [{ type: 'paragraph', attrs: { id: 'body-p' }, content: [
      { type: 'text', text: 'A' }, { type: 'reference', attrs: { target: 'source' } },
      { type: 'text', text: emoji, marks: [{ type: 'bold' }] }, { type: 'text', text: 'e\u0301Z' },
    ] }]);
    select(1); key(input, 'ArrowRight'); expect(editor.state.selection.head).toBe(start() + 2);
    key(input, 'ArrowRight'); expect(editor.state.selection.head).toBe(start() + 2 + emoji.length);
    key(input, 'ArrowRight'); expect(editor.state.selection.head).toBe(start() + 4 + emoji.length);
    key(input, 'ArrowLeft', { shiftKey: true }); key(input, 'Backspace');
    expect(body().textContent).toBe(`A${emoji}Z`);
    select(2); key(input, 'Backspace'); expect(body().firstChild!.content.childCount).toBe(3);
    expect(body().firstChild!.firstChild!.text).toBe('A');
  });
  it('steps through block resources as node selections instead of skipping or replacing them', () => {
    const { editor, input, select, start, body } = setup('', {}, [
      { type: 'paragraph', attrs: { id: 'first-p' }, content: [{ type: 'text', text: '甲' }] },
      { type: 'resourceBlock', attrs: { id: 'first-resource', resourceId: 'image' } },
      { type: 'resourceBlock', attrs: { id: 'second-resource', resourceId: 'table' } },
      { type: 'paragraph', attrs: { id: 'last-p' }, content: [{ type: 'text', text: '乙' }] },
    ]);
    const initial = body().toJSON(); select(1);
    key(input, 'ArrowRight'); expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    expect((editor.state.selection as NodeSelection).node.attrs.id).toBe('first-resource');
    key(input, 'ArrowRight'); expect((editor.state.selection as NodeSelection).node.attrs.id).toBe('second-resource');
    key(input, 'ArrowRight'); expect(editor.state.selection).toBeInstanceOf(TextSelection);
    expect(editor.state.selection.$head.parent.attrs.id).toBe('last-p'); expect(editor.state.selection.$head.parentOffset).toBe(0);
    key(input, 'ArrowLeft'); expect((editor.state.selection as NodeSelection).node.attrs.id).toBe('second-resource');
    key(input, 'ArrowLeft'); expect((editor.state.selection as NodeSelection).node.attrs.id).toBe('first-resource');
    key(input, 'ArrowLeft'); expect(editor.state.selection.head).toBe(start() + 1);
    key(input, 'ArrowRight', { shiftKey: true });
    expect(editor.state.selection.anchor).toBe(start() + 1);
    expect(editor.state.selection.content().toJSON().content[0].content.filter((node: JSONContent) => node.type === 'resourceBlock')).toHaveLength(2);
    expect(body().toJSON()).toEqual(initial); expect(document.activeElement).toBe(input.element);
  });
  it('does not skip an empty paragraph between two nonempty paragraphs', () => {
    const { editor, input, select } = setup('', {}, [
      { type: 'paragraph', attrs: { id: 'first-p' }, content: [{ type: 'text', text: '甲' }] },
      { type: 'paragraph', attrs: { id: 'empty-p' } },
      { type: 'paragraph', attrs: { id: 'last-p' }, content: [{ type: 'text', text: '乙' }] },
    ]);
    select(1); key(input, 'ArrowRight'); expect(editor.state.selection.$head.parent.attrs.id).toBe('empty-p');
    key(input, 'ArrowRight'); expect(editor.state.selection.$head.parent.attrs.id).toBe('last-p');
    key(input, 'ArrowLeft'); expect(editor.state.selection.$head.parent.attrs.id).toBe('empty-p');
    key(input, 'ArrowLeft'); expect(editor.state.selection.$head.parent.attrs.id).toBe('first-p');
    expect(editor.state.selection.$head.parentOffset).toBe(1);
  });
  it('falls back to hard-break line edges when no compiled visual line is available', () => {
    const { editor, input, select, start, selectionChanged } = setup('', { onHomeEnd: () => false }, [{ type: 'paragraph', attrs: { id: 'body-p' }, content: [
      { type: 'text', text: '第一行' }, { type: 'hardBreak' }, { type: 'text', text: '第二行' },
    ] }]);
    select(5); key(input, 'ArrowLeft', { metaKey: true });
    expect(editor.state.selection.head).toBe(start() + 4);
    expect(selectionChanged).toHaveBeenLastCalledWith({ preserveVerticalColumn: false, revealCaret: true, affinity: 1 });
    key(input, 'ArrowRight', { metaKey: true, shiftKey: true });
    expect(editor.state.selection.anchor).toBe(start() + 4); expect(editor.state.selection.head).toBe(start() + 7);
    expect(selectionChanged).toHaveBeenLastCalledWith({ preserveVerticalColumn: false, revealCaret: true, affinity: -1 });
    select(2); key(input, 'End'); expect(editor.state.selection.head).toBe(start() + 3);
  });
  it('deletes an existing selection without expanding it to a line edge for Cmd+Backspace', () => {
    const onHomeEnd = vi.fn(); const { input, body, select } = setup('ABCD', { onHomeEnd });
    select(1, 3); key(input, 'Backspace', { metaKey: true });
    expect(body().textContent).toBe('AD'); expect(onHomeEnd).not.toHaveBeenCalled();
  });
  it('handles document-edge shortcuts separately from visual-line shortcuts', () => {
    const onHomeEnd = vi.fn(), onMoveVertical = vi.fn();
    const { editor, input } = setup('正文', { onHomeEnd, onMoveVertical });
    key(input, 'End', { ctrlKey: true });
    expect(editor.state.selection.$head.parent.attrs.id).toBe('conclusion-p');
    const anchor = editor.state.selection.head;
    key(input, 'ArrowUp', { metaKey: true, shiftKey: true });
    expect(editor.state.selection.anchor).toBe(anchor); expect(editor.state.selection.$head.parent.attrs.id).toBe('abstract-p');
    expect(editor.state.selection.$head.parentOffset).toBe(0);
    expect(onHomeEnd).not.toHaveBeenCalled(); expect(onMoveVertical).not.toHaveBeenCalled();
  });
});
