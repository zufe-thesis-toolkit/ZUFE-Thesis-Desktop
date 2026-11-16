// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TextSelection } from '@tiptap/pm/state';
import { mountThesisEditor } from './host';
import { createProject, normalizeDocument, type Project } from './thesis';
import type { ThesisEditorHandle } from './host-types';

const handles: ThesisEditorHandle[] = [];
afterEach(() => { handles.splice(0).forEach(handle => handle.destroy()); document.body.replaceChildren(); });
function mount(empty = false) {
  const project = createProject();
  project.sections.forEach((section, index) => { section.content = normalizeDocument({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: `p${index}` }, content: empty ? [] : [{ type: 'text', text: `${section.title}原有内容` }] }] }); });
  const container = document.createElement('div'); document.body.append(container);
  const onError = vi.fn(); const onChange = vi.fn();
  const handle = mountThesisEditor(container, { project, onError, onChange }); handles.push(handle);
  return { handle, onError, onChange };
}
function press(handle: ThesisEditorHandle, key: string, modifier = false) {
  const mac = /Mac/.test(navigator.platform);
  const event = new KeyboardEvent('keydown', { key, ctrlKey: modifier && !mac, metaKey: modifier && mac, bubbles: true, cancelable: true });
  handle.editor.view.someProp('handleKeyDown', callback => callback(handle.editor.view, event));
}
const wrappers = (project: Project) => project.sections.map(({ id, kind, title }) => ({ id, kind, title }));
function position(handle: ThesisEditorHandle, id: string) {
  let found = -1; handle.editor.state.doc.descendants((node, pos) => { if (node.attrs.id === id) found = pos; }); return found;
}

describe('template structure is protected by editor transactions', () => {
  it('rejects programmatic all-document deletion and typing without losing content or revision', () => {
    const { handle, onError, onChange } = mount(); const before = handle.getProject();
    handle.editor.commands.selectAll(); handle.editor.commands.deleteSelection();
    expect(handle.getProject()).toEqual(before);
    handle.editor.commands.insertContent('替换整篇');
    expect(handle.getProject()).toEqual(before); expect(onChange).not.toHaveBeenCalled();
    expect(onError).toHaveBeenLastCalledWith(expect.objectContaining({ message: expect.stringContaining('请在一个章节内编辑') }));
  });

  it('rejects cross-section Delete and native paste while retaining the original selection and undo history', () => {
    const { handle, onError } = mount(); const before = handle.getProject();
    handle.editor.commands.setTextSelection({ from: position(handle, 'p0') + 2, to: position(handle, 'p1') + 3 });
    const selection = handle.editor.state.selection.toJSON();
    handle.editor.commands.deleteSelection(); handle.editor.view.pasteText('跨章节粘贴');
    expect(handle.getProject()).toEqual(before); expect(handle.editor.state.selection.toJSON()).toEqual(selection);
    expect(handle.getState().canUndo).toBe(false); expect(onError).toHaveBeenCalledTimes(2);
  });

  it('Cmd/Ctrl+A selects only the current section, supports replacement, and undoes in one step', () => {
    const { handle, onError } = mount(); const before = handle.getProject(); const beforeDocument = handle.editor.getJSON();
    handle.focusBlock('p1'); press(handle, 'a', true);
    expect(handle.editor.state.selection).toBeInstanceOf(TextSelection);
    expect(handle.editor.state.selection.$from.node(1).attrs.kind).toBe('abstract-en');
    expect(handle.editor.state.selection.$to.node(1).attrs.kind).toBe('abstract-en');
    press(handle, 'a', true); handle.editor.commands.insertContent('New abstract');
    const after = handle.getProject(); expect(wrappers(after)).toEqual(wrappers(before));
    expect(after.sections[1].content.content![0].content![0].text).toBe('New abstract');
    expect(after.sections.filter((_, index) => index !== 1)).toMatchObject(before.sections.filter((_, index) => index !== 1));
    expect(handle.dispatch({ type: 'undo' })).toBe(true); expect(handle.editor.getJSON()).toEqual(beforeDocument);
    expect(handle.dispatch({ type: 'redo' })).toBe(true); expect(handle.getProject().sections).toEqual(after.sections);
    expect(onError).not.toHaveBeenCalled();
  });

  it('protects fixed names, IDs, kinds and positions from raw transactions and copied section wrappers', () => {
    const { handle, onError } = mount(); const before = handle.getProject();
    const { editor } = handle;
    for (const patch of [{ title: '自由摘要' }, { id: 'other-id' }, { kind: 'body' }]) {
      const node = editor.state.doc.firstChild!;
      editor.view.dispatch(editor.state.tr.setNodeMarkup(0, undefined, { ...node.attrs, ...patch }));
      expect(handle.getProject()).toEqual(before);
    }
    const first = editor.state.doc.firstChild!;
    const moved = editor.state.tr.delete(0, first.nodeSize); moved.insert(moved.doc.content.size, first); editor.view.dispatch(moved);
    expect(handle.getProject()).toEqual(before);
    editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size, first));
    expect(handle.getProject()).toEqual(before); expect(onError).toHaveBeenCalledTimes(5);
  });

  it('allows content and enabled edits, including undo, while keeping all fixed identities', () => {
    const { handle, onError } = mount(); const before = handle.getProject(); const conclusion = before.sections[3];
    expect(handle.dispatch({ type: 'updateSection', id: conclusion.id, patch: { enabled: false } })).toBe(true);
    expect(handle.getProject().sections[3].enabled).toBe(false);
    expect(handle.dispatch({ type: 'undo' })).toBe(true); expect(handle.getProject().sections[3].enabled).toBe(true);
    handle.focusBlock('p3'); handle.editor.commands.insertContent('新的结论');
    expect(wrappers(handle.getProject())).toEqual(wrappers(before)); expect(onError).not.toHaveBeenCalled();
  });

  it('does not merge empty fixed sections on Backspace at their first insertion point', () => {
    const { handle } = mount(true); const before = handle.getProject();
    for (const index of [1, 3, 4]) { handle.focusBlock(`p${index}`); press(handle, 'Backspace'); }
    expect(wrappers(handle.getProject())).toEqual(wrappers(before));
  });

  it('still allows body and appendix additions, internal reorder and undo', () => {
    const { handle, onError } = mount(); const before = handle.getProject();
    handle.dispatch({ type: 'addSection', kind: 'body', title: '第二章' });
    const added = handle.getProject().sections.find(section => section.title === '第二章')!;
    expect(handle.dispatch({ type: 'moveSection', id: added.id, before: before.sections[2].id })).toBe(true);
    expect(handle.getProject().sections[2].id).toBe(added.id);
    expect(handle.dispatch({ type: 'undo' })).toBe(true);
    handle.dispatch({ type: 'addSection', kind: 'appendix' });
    expect(handle.getProject().sections.at(-2)?.kind).toBe('appendix'); expect(onError).not.toHaveBeenCalled();
  });
});
