// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountThesisEditor } from './host';
import { createProject, createResource, normalizeDocument } from './thesis';
import type { ThesisCommand, ThesisEditorHandle } from './host-types';

const handles: ThesisEditorHandle[] = [];
afterEach(() => { handles.splice(0).forEach(handle => handle.destroy()); document.body.replaceChildren(); });
function mount() {
  const project = createProject();
  project.sections.forEach((section, index) => { section.content = normalizeDocument({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: `p${index}` }, content: [{ type: 'text', text: `共同文字 ${section.title}` }] }] }); });
  const container = document.createElement('div'); document.body.append(container);
  const onError = vi.fn();
  const handle = mountThesisEditor(container, { project, onError }); handles.push(handle);
  const at = (id: string) => { let found = -1; handle.editor.state.doc.descendants((node, pos) => { if (node.attrs.id === id) found = pos; }); return found; };
  const select = (id: string) => handle.editor.commands.setTextSelection({ from: at(id) + 1, to: at(id) + 3 });
  return { handle, onError, select, at };
}
describe('abstracts are edited only through their dedicated window', () => {
  it('starts article commands in the body and rejects inline edits if a stale selection enters an abstract', () => {
    const { handle, select, onError } = mount();
    expect(handle.editor.state.selection.$head.node(1).attrs.kind).toBe('body');
    select('p0'); const before = handle.getProject();
    const commands: ThesisCommand[] = [
      { type: 'bold' }, { type: 'heading', level: 2 }, { type: 'insertReference', target: 'target' },
      { type: 'insertResource', resourceId: 'missing' }, { type: 'insertCode', source: 'code' },
      { type: 'insertFootnote', content: 'note' }, { type: 'setLink', href: 'https://example.com' },
      { type: 'color', value: '#ff0000' }, { type: 'deleteBlock' }, { type: 'duplicateBlock' },
    ];
    for (const command of commands) expect(handle.dispatch(command), command.type).toBe(false);
    expect(handle.getProject()).toEqual(before);
    expect(onError).toHaveBeenLastCalledWith(expect.objectContaining({ message: '摘要请在“摘要”窗口中编辑' }));
  });
  it('checks explicit block sources and destinations even when the current selection is in the body', () => {
    const { handle, select, at } = mount(); select('p2');
    const before = handle.getProject();
    for (const command of [
      { type: 'deleteBlock', id: 'p0' }, { type: 'duplicateBlock', id: 'p1' },
      { type: 'moveBlock', id: 'p2', before: 'p0' }, { type: 'moveBlock', id: 'p0', before: 'p2' },
      { type: 'moveBlockToSection', id: 'p2', sectionId: before.sections[0].id },
      { type: 'moveBlockToSection', id: 'p0', sectionId: before.sections[2].id },
    ] satisfies ThesisCommand[]) expect(handle.dispatch(command)).toBe(false);
    handle.editor.commands.setTextSelection({ from: at('p1') + 1, to: at('p2') + 2 });
    expect(handle.dispatch({ type: 'italic' })).toBe(false);
    expect(handle.getProject()).toEqual(before);
  });
  it('prevents replace-all from mutating abstracts through matches outside the current selection', () => {
    const { handle, select } = mount();
    handle.dispatch({ type: 'find', query: '共同文字' }); select('p2');
    const before = handle.getProject();
    expect(handle.dispatch({ type: 'replace', replacement: '替换', all: true })).toBe(false);
    expect(handle.getProject()).toEqual(before);
    handle.dispatch({ type: 'find', query: '绪论' });
    expect(handle.dispatch({ type: 'replace', replacement: '正文内容', all: true })).toBe(true);
    expect(handle.getProject().sections[2].content.content![0].content![0].text).toContain('正文内容');
  });
  it('allows abstract-window saves, metadata, libraries and inclusion switches from an abstract selection', () => {
    const { handle, select } = mount(); select('p0');
    const before = handle.getProject();
    const beforeDocument = handle.editor.getJSON();
    const content = normalizeDocument({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'p0' }, content: [{ type: 'text', text: '专窗中的摘要' }] }] });
    expect(handle.dispatch({ type: 'setAbstracts', abstractCn: content, abstractEn: before.sections[1].content, keywordsCn: ['关键词'], keywordsEn: [] })).toBe(true);
    expect(handle.getProject().sections[0].content.content![0].content![0].text).toBe('专窗中的摘要');
    expect(handle.dispatch({ type: 'undo' })).toBe(true);
    expect(handle.editor.getJSON()).toEqual(beforeDocument);
    expect(handle.dispatch({ type: 'updateInfo', patch: { title: '论文标题' } })).toBe(true);
    expect(handle.dispatch({ type: 'setBibliography', entries: [] })).toBe(true);
    expect(handle.dispatch({ type: 'upsertResource', resource: { ...createResource('equation'), name: '公式' } })).toBe(true);
    expect(handle.dispatch({ type: 'updateSection', id: before.sections[0].id, patch: { enabled: false } })).toBe(true);
  });
});
