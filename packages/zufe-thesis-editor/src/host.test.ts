// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountThesisEditor } from './host';
import { createProject, generateProject, normalizeDocument, type Project } from './thesis';
import type { ThesisEditorHandle } from './host-types';

const handles: ThesisEditorHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); });
function mount(project = createProject(), onChange = vi.fn()) {
  const container = document.createElement('div'); document.body.append(container);
  const handle = mountThesisEditor(container, { project, onChange, renderMath: async () => '<svg></svg>' });
  handles.push(handle); return { handle, onChange, container };
}
function findNode(project: Project, id: string) {
  for (const section of project.sections) for (const node of section.content.content ?? []) if (node.attrs?.id === id) return node;
  throw new Error(`Missing fixture ${id}`);
}

describe('mounted thesis editor public contract', () => {
  it('uses actual editor transactions for metadata and undo, preserving the portable project envelope', () => {
    const project = createProject(); project.assets['assets/sample.png'] = 'AA==';
    const { handle, onChange, container } = mount(project);
    expect(container.querySelectorAll('.zufe-thesis-editor')).toHaveLength(1);
    expect(handle.dispatch({ type: 'updateInfo', patch: { title: '事务中的论文题目' } })).toBe(true);
    const changed = handle.getProject();
    expect(changed).toMatchObject({ id: project.id, schemaVersion: 2, revision: project.revision + 1, assets: project.assets });
    expect(changed.info.title).toBe('事务中的论文题目');
    expect(onChange).toHaveBeenCalledTimes(1); expect(handle.getState().canUndo).toBe(true);
    expect(handle.dispatch({ type: 'undo' })).toBe(true);
    expect(handle.getProject().info.title).toBe(project.info.title);
    expect(handle.getProject().revision).toBe(project.revision + 2);
    changed.info.author = '外部修改副本';
    expect(handle.getProject().info.author).toBe(project.info.author);
  });
  it('keeps formula content in the resource library and renders atomic placements', () => {
    const project = createProject();
    project.resources = [{ id: 'formula', kind: 'equation', name: '平方', caption: '', note: '', content: { type: 'mathBlock', attrs: { src: 'x' } } }];
    project.sections[2].content = normalizeDocument({ type: 'doc', content: [{ type: 'resourceBlock', attrs: { id: 'equation', resourceId: 'formula' } }] });
    const { handle, container } = mount(project);
    expect(container.querySelector('.math-src textarea')).toBeNull();
    expect(handle.dispatch({ type: 'upsertResource', resource: { ...project.resources[0], content: { type: 'mathBlock', attrs: { src: 'x^2' } } } })).toBe(true);
    const saved = handle.flush();
    expect(findNode(saved, 'equation').attrs).toMatchObject({ id: 'equation', resourceId: 'formula' });
    expect(Object.values(generateProject(saved)).join('\n')).toContain('x^2');
    expect(handle.dispatch({ type: 'undo' })).toBe(true);
    expect(handle.getProject().resources[0].content.attrs?.src).toBe('x');
  });
  it('flushes the owning editor popover and does not mix two editor projects', () => {
    const project = createProject(); project.sections[2].content = normalizeDocument({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'paragraph' }, content: [{ type: 'footnote', attrs: { id: 'note', content: 'original' } }] }] });
    const first = mount(project), second = mount();
    first.container.querySelector('.footnote-marker')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    const field = document.querySelector<HTMLTextAreaElement>('.footnote-pop textarea')!;
    field.value = 'pending'; field.dispatchEvent(new Event('input', { bubbles: true }));
    second.handle.flush();
    expect(findNode(first.handle.getProject(), 'paragraph').content![0].attrs!.content).toBe('original');
    first.handle.flush();
    expect(findNode(first.handle.getProject(), 'paragraph').content![0].attrs!.content).toBe('pending');
  });
  it('preserves clipboard identities through a real ProseMirror paste and undo', () => {
    const project = createProject(); project.sections[2].content = normalizeDocument({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'original' }, content: [{ type: 'text', text: '可复制正文' }] }] });
    const { handle } = mount(project);
    handle.focusBlock('original');
    handle.editor.commands.setTextSelection(1);
    handle.editor.view.pasteHTML('<p data-block-id="original">复制的正文</p>');
    const ids: string[] = []; handle.editor.state.doc.descendants(node => { if (node.attrs.id) ids.push(String(node.attrs.id)); });
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter(id => id === 'original')).toHaveLength(1);
    expect(handle.getProject().sections.some(section => section.content.content?.some(node => node.content?.some(child => child.text === '复制的正文')))).toBe(true);
    expect(handle.dispatch({ type: 'undo' })).toBe(true);
    expect(findNode(handle.getProject(), 'original').content![0].text).toBe('可复制正文');
  });
  it('cleans owned menus and mounts when the host is destroyed', () => {
    const { handle, container } = mount();
    expect(document.querySelector('.zufe-cover-input')).not.toBeNull();
    handle.destroy(); handles.splice(handles.indexOf(handle), 1);
    expect(container.children).toHaveLength(0);
    expect(document.querySelectorAll('.zufe-popup')).toHaveLength(0);
    expect(document.querySelectorAll('.zufe-cover-input,.zufe-cover-date-popover')).toHaveLength(0);
  });
});

describe('section placement in the thesis workspace', () => {
  it('inserts appendices before acknowledgements and new chapters before the conclusion', () => {
    const { handle } = mount();
    expect(handle.dispatch({ type: 'addSection', kind: 'appendix', title: '问卷' })).toBe(true);
    expect(handle.dispatch({ type: 'addSection', kind: 'body', title: '结果' })).toBe(true);
    expect(handle.getProject().sections.map(section => section.kind)).toEqual(['abstract-cn', 'abstract-en', 'body', 'body', 'conclusion', 'appendix', 'acknowledgements']);
    expect(handle.dispatch({ type: 'undo' })).toBe(true);
    expect(handle.getProject().sections.filter(section => section.kind === 'body')).toHaveLength(1);
  });
});
