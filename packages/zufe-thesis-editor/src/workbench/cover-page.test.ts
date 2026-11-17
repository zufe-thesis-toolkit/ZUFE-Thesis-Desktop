// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '../thesis/model';
import type { Compilation } from './native';
import { createCoverPage, type CoverPage, type CoverPageOptions } from './cover-page';
const mounted: CoverPage[] = [];
afterEach(() => { mounted.splice(0).forEach(page => page.destroy()); document.body.replaceChildren(); });
function setup(options: Pick<CoverPageOptions, 'onHistory'> = {}) {
  const info = createProject().info;
  const onChange = vi.fn(patch => Object.assign(info, patch));
  const page = document.createElement('div'); document.body.append(page);
  const controller = createCoverPage({ getInfo: () => info, onChange, ...options }); mounted.push(controller);
  const compilation: Compilation = { revision: 0, pages: [''], diagnostics: [], compilerVersion: '', compatibility: true, references: [], citations: [], mappings: [
    { 'zufe-editor': 'field:title', role: 'start', page: 1, x: 100, y: 180 },
    { 'zufe-editor': 'field:title', role: 'end', page: 1, x: 400, y: 220 },
    { 'zufe-editor': 'field:author', role: 'start', page: 1, x: 180, y: 300 },
    { 'zufe-editor': 'field:author', role: 'end', page: 1, x: 380, y: 324 },
    { 'zufe-editor': 'field:date', role: 'start', page: 1, x: 180, y: 600 },
    { 'zufe-editor': 'field:date', role: 'end', page: 1, x: 380, y: 624 },
    { 'zufe-editor': 'field:keywords-cn', role: 'caret', page: 1, x: 140, y: 400, height: 12 },
  ] };
  controller.update({ compilation, pages: [page], scale: 1 });
  const input = document.querySelector<HTMLInputElement>('.zufe-cover-input')!;
  const activate = (id: string) => page.querySelector<HTMLElement>(`[data-cover-field="${id}"]`)!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
  const type = (value: string) => { input.value = value; input.setSelectionRange(value.length, value.length); input.dispatchEvent(new InputEvent('input', { bubbles: true })); };
  return { info, onChange, controller, page, input, activate, type };
}
describe('cover-only page input', () => {
  it('places the caret in the cover title on a single click and edits it without a metadata dialog', () => {
    const { input, activate, type, info, onChange } = setup();
    activate('title'); expect(document.activeElement).toBe(input); expect(input.getAttribute('aria-label')).toBe('论文题目');
    type('封面上直接填写的题目'); expect(info.title).toBe('封面上直接填写的题目'); expect(onChange).toHaveBeenCalledOnce();
  });
  it('does not expose keyword input targets on abstract pages', () => {
    const { page, controller } = setup();
    expect(page.querySelector('[data-cover-field="keywords-cn"]')).toBeNull();
    expect(controller.activate('keywords-cn')).toBe(false);
  });
  it('opens the date picker at the current local date instead of an empty field', () => {
    const { activate, info } = setup(); activate('date');
    expect(document.querySelector<HTMLInputElement>('.zufe-cover-date-popover input')!.value).toBe(info.date);
    expect(info.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
  it('commits Chinese title composition once and keeps its native input focused', () => {
    const { input, activate, type, onChange, info, controller } = setup(); activate('title');
    input.dispatchEvent(new CompositionEvent('compositionstart')); type('数字经济');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true })); expect(onChange).not.toHaveBeenCalled();
    input.dispatchEvent(new CompositionEvent('compositionend', { data: '数字经济' }));
    input.dispatchEvent(new InputEvent('input', { data: '数字经济' }));
    expect(onChange).toHaveBeenCalledTimes(1); expect(info.title).toBe('数字经济'); expect(controller.isEditing).toBe(true);
  });
  it('clears a cancelled cover preedit without committing candidate text', () => {
    const { input, activate, page, onChange } = setup(); activate('author');
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    const event = new CompositionEvent('compositionupdate'); Object.defineProperty(event, 'data', { value: 'zhong' }); input.dispatchEvent(event);
    expect(page.querySelector<HTMLElement>('.zufe-cover-preedit')!.hidden).toBe(false);
    input.dispatchEvent(new CompositionEvent('compositionend', { data: '' }));
    expect(page.querySelector<HTMLElement>('.zufe-cover-preedit')!.hidden).toBe(true); expect(onChange).not.toHaveBeenCalled();
  });
  it('routes title undo through document history without recommitting the reverted field', () => {
    const onHistory = vi.fn((redo: boolean) => { info.title = redo ? '重做' : '撤销'; });
    const { input, activate, info, onChange, controller } = setup({ onHistory }); info.title = '原来'; activate('title');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, cancelable: true }));
    expect(onHistory).toHaveBeenLastCalledWith(false); expect(input.value).toBe('撤销');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, cancelable: true }));
    expect(input.value).toBe('重做'); controller.flush(); expect(onChange).not.toHaveBeenCalled();
  });
});
