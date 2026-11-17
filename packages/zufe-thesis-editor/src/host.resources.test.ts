// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountThesisEditor } from './host';
import { createProject, createResource } from './thesis';
import type { ThesisEditorHandle } from './host-types';
const handles: ThesisEditorHandle[] = [];
afterEach(() => { handles.splice(0).forEach(handle => handle.destroy()); document.body.replaceChildren(); });
function mount() {
  const container = document.createElement('div'); document.body.append(container);
  const onError = vi.fn(), onChange = vi.fn(), onRequest = vi.fn();
  const handle = mountThesisEditor(container, { project: createProject(), onError, onChange, onRequest });
  handles.push(handle); return { handle, onError, onChange, onRequest };
}
describe('resource transactions in the article host', () => {
  it('allows management then insertion, protects in-use resources, and supports undo', () => {
    const { handle, onError } = mount();
    const resource = { ...createResource('equation'), name: '平方' };
    expect(handle.dispatch({ type: 'insertResource', resourceId: resource.id })).toBe(false);
    expect(handle.dispatch({ type: 'upsertResource', resource })).toBe(true);
    expect(handle.dispatch({ type: 'insertResource', resourceId: resource.id })).toBe(true);
    const placement = handle.getState().object!;
    expect(placement).toMatchObject({ type: 'resourceBlock', attrs: { resourceId: resource.id } });
    expect(handle.dispatch({ type: 'updateObject', id: placement.id, attrs: { src: 'changed in article' } })).toBe(false);
    expect(handle.dispatch({ type: 'deleteResource', id: resource.id })).toBe(false);
    expect(String(onError.mock.lastCall?.[0])).toContain('仍在正文');
    expect(handle.dispatch({ type: 'deleteBlock', id: placement.id })).toBe(true);
    expect(handle.dispatch({ type: 'deleteResource', id: resource.id })).toBe(true);
    expect(handle.getProject().resources).toEqual([]);
    expect(handle.dispatch({ type: 'undo' })).toBe(true);
    expect(handle.getProject().resources).toEqual([resource]);
  });
  it('has no inline editable image, table or formula nodes in the article schema', () => {
    const { handle } = mount();
    for (const kind of ['image', 'table', 'mathBlock', 'mathInline']) expect(handle.editor.schema.nodes[kind]).toBeUndefined();
    handle.editor.view.pasteHTML('<div data-resource-id="another-paper">foreign</div>');
    expect(handle.getProject().sections.some(section => section.content.content?.some(node => node.type === 'resourceBlock'))).toBe(false);
  });
  it('retains resource and byte-buffer identity across ordinary text input without duplicating image data', () => {
    const { handle, onChange } = mount();
    const image = { ...createResource('image'), name: '样本图', caption: '样本', content: { type: 'image', attrs: { path: 'assets/sample.png', src: 'data:image/png;base64,AA==', width: 80 } } };
    expect(handle.dispatch({ type: 'upsertResource', resource: image, assets: { 'assets/sample.png': 'AA==' } })).toBe(true);
    const before = onChange.mock.lastCall![0];
    expect(before.resources[0].content.attrs.src).toBeUndefined();
    handle.editor.commands.insertContent('普通输入');
    const after = onChange.mock.lastCall![0];
    expect(after.resources).toBe(before.resources); expect(after.assets).toBe(before.assets);
    expect(after.sections[0]).toBe(before.sections[0]);
    expect(after).not.toBe(before);
    expect(handle.flush({ snapshot: false })).toBe(after);
    expect(handle.flush()).not.toBe(after);
  });
  it('releases unused image bytes while preserving shared files and undo', () => {
    const { handle } = mount();
    const image = { ...createResource('image'), name: '样本图', caption: '样本', content: { type: 'image', attrs: { path: 'assets/shared.png', width: 80 } } };
    const copy = { ...image, id: crypto.randomUUID(), name: '另一种题注', caption: '另一种题注' };
    expect(handle.dispatch({ type: 'upsertResource', resource: image, assets: { 'assets/shared.png': 'AA==' } })).toBe(true);
    expect(handle.dispatch({ type: 'upsertResource', resource: copy })).toBe(true);
    expect(handle.dispatch({ type: 'deleteResource', id: copy.id })).toBe(true);
    expect(handle.getProject().assets).toEqual({ 'assets/shared.png': 'AA==' });
    const replacement = { ...image, content: { type: 'image', attrs: { path: 'assets/replacement.png', width: 80 } } };
    expect(handle.dispatch({ type: 'upsertResource', resource: replacement, assets: { 'assets/replacement.png': 'AQ==' } })).toBe(true);
    expect(handle.getProject().assets).toEqual({ 'assets/replacement.png': 'AQ==' });
    expect(handle.dispatch({ type: 'deleteResource', id: image.id })).toBe(true);
    expect(handle.getProject().assets).toEqual({});
    expect(handle.dispatch({ type: 'undo' })).toBe(true);
    expect(handle.getProject().resources).toEqual([replacement]);
    expect(handle.getProject().assets).toEqual({ 'assets/replacement.png': 'AQ==' });
  });
  it('appends successive resource insertions without replacing selected placements or their reference targets', () => {
    const { handle } = mount();
    const equation = { ...createResource('equation'), name: '公式' };
    const table = { ...createResource('table'), name: '统计表', caption: '统计结果' };
    const image = { ...createResource('image'), name: '样本图', caption: '样本', content: { type: 'image', attrs: { path: 'assets/sample.png', width: 80 } } };
    for (const resource of [equation, table, image]) expect(handle.dispatch({ type: 'upsertResource', resource, ...(resource === image ? { assets: { 'assets/sample.png': 'AA==' } } : {}) })).toBe(true);
    const ids: string[] = [];
    for (const resource of [equation, table, image]) {
      expect(handle.dispatch({ type: 'insertResource', resourceId: resource.id })).toBe(true);
      ids.push(handle.getState().object!.id);
    }
    const placements = () => handle.getProject().sections.flatMap(section => section.content.content ?? []).filter(node => node.type === 'resourceBlock');
    expect(placements().map(node => node.attrs?.resourceId)).toEqual([equation.id, table.id, image.id]);
    expect(placements().map(node => node.attrs?.id)).toEqual(ids);
    expect(handle.getState().references.map(target => target.id)).toEqual(expect.arrayContaining(ids));
    expect(handle.dispatch({ type: 'undo' })).toBe(true);
    expect(placements().map(node => node.attrs?.id)).toEqual(ids.slice(0, 2));
    expect(handle.dispatch({ type: 'redo' })).toBe(true);
    expect(placements().map(node => node.attrs?.id)).toEqual(ids);
  });
});
