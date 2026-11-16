// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProject } from '../thesis/model';
import type { Compilation } from './native';
import { createCoverPage, type CoverPage, type CoverPageOptions } from './cover-page';

const mounted: CoverPage[] = [];
afterEach(() => { mounted.splice(0).forEach(page => page.destroy()); document.body.replaceChildren(); });
function composition(input: HTMLInputElement, type: string, data = '') {
  const event = new CompositionEvent(type, { data, bubbles: true });
  // Happy DOM currently drops CompositionEventInit.data.
  Object.defineProperty(event, 'data', { value: data }); input.dispatchEvent(event);
}

function setup(options: Pick<CoverPageOptions, 'onHistory'> = {}) {
  const info = createProject().info;
  const onChange = vi.fn(patch => Object.assign(info, patch));
  const page = document.createElement('div'); document.body.append(page);
  const controller = createCoverPage({ getInfo: () => info, onChange, ...options }); mounted.push(controller);
  const compilation: Compilation = {
    revision: 0, pages: [''], diagnostics: [], mappings: [
      { 'zufe-editor': 'field:keywords-cn', role: 'caret', page: 1, x: 140, y: 200, height: 12, fontSize: 12, fontFamily: 'KaiTi', baselineOffset: 10.3125 },
      { 'zufe-editor': 'field:keywords-en', role: 'caret', page: 1, x: 150, y: 400, height: 12 },
    ], compilerVersion: '', compatibility: true, references: [], citations: [],
  };
  controller.update({ compilation, pages: [page], scale: 1 });
  const input = document.querySelector<HTMLInputElement>('.zufe-cover-input')!;
  const activate = (id: string) => page.querySelector<HTMLElement>(`[data-cover-field="${id}"]`)!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }));
  const type = (value: string) => { input.value = value; input.setSelectionRange(value.length, value.length); input.dispatchEvent(new InputEvent('input', { bubbles: true })); };
  return { info, onChange, controller, page, input, activate, type, compilation };
}

describe('keyword page input', () => {
  it('activates blank keyword values with one click at the template insertion point', () => {
    const { input, activate, page } = setup();
    activate('keywords-cn');
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('aria-label')).toBe('中文关键词');
    expect(page.querySelector<HTMLElement>('.zufe-cover-caret')?.style.left).toBe('140px');
    expect(page.querySelector<HTMLElement>('.zufe-cover-caret')?.style.height).toBe('12px');
    expect(page.querySelector<HTMLElement>('.zufe-cover-caret')?.style.top).toBe('200px');
  });

  it('keeps separators, selection and model offsets synchronized without creating abstract blocks on Enter', () => {
    const { input, activate, type, info, controller } = setup();
    activate('keywords-en'); type('digital economy；');
    expect(input.value).toBe('digital economy; ');
    expect(input.selectionStart).toBe(input.value.length);
    expect(info.keywordsEn).toEqual(['digital economy', '']);
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    expect(controller.isEditing).toBe(true);
    expect(document.activeElement).toBe(input);
    type('digital economy; writing');
    expect(info.keywordsEn).toEqual(['digital economy', 'writing']);
  });

  it('commits Chinese composition once without turning a candidate-confirmation Enter into a block action', () => {
    const { input, activate, type, onChange, info, controller } = setup();
    activate('keywords-cn');
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    type('数字经济');
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true }));
    expect(onChange).not.toHaveBeenCalled();
    input.dispatchEvent(new CompositionEvent('compositionend', { data: '数字经济' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(info.keywordsCn).toEqual(['数字经济']);
    expect(controller.isEditing).toBe(true);
  });

  it('normalizes a separator in the middle without moving the caret to the end', () => {
    const { input, activate, info } = setup();
    activate('keywords-en');
    input.value = 'economy；writing'; input.setSelectionRange(8, 8);
    input.dispatchEvent(new InputEvent('input', { bubbles: true }));
    expect(input.value).toBe('economy; writing');
    expect(input.selectionStart).toBe(9);
    expect(input.selectionEnd).toBe(9);
    expect(info.keywordsEn).toEqual(['economy', 'writing']);
  });

  it('keeps an initially empty field active after typing a separator before any keyword', () => {
    const { input, activate, type, controller, page, compilation } = setup();
    activate('keywords-en'); type(';');
    controller.update({ pages: [page], scale: 1, compilation: { ...compilation, mappings: [], sourceMap: [], layout: {
      version: 1, units: 'pt', fonts: [], anchors: [], pages: [{ number: 1, width: 595.28, height: 841.89, glyphs: [{
        text: ';', field: { id: 'keywords-en', from: 0, to: 1 }, blockId: null, font: 0, fontSize: 12,
        x: 150, y: 400, width: 3, height: 12, baselineX: 150, baselineY: 410, advanceX: 3, advanceY: 0, source: null,
      }] }],
    } } });
    expect(controller.isEditing).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('; ');
    type('; writing');
    expect(input.value).toBe('; writing');
  });

  it('shows unfinished Chinese input at its original native insertion point and removes it after one commit', () => {
    const { input, activate, type, page, onChange, info } = setup();
    activate('keywords-cn');
    expect(page.querySelector('.zufe-cover-preedit')).toBeNull();
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    composition(input, 'compositionupdate', 'shuzi');
    const preedit = page.querySelector<HTMLElement>('.zufe-cover-preedit')!;
    expect(preedit.hidden).toBe(false); expect(preedit.textContent).toBe('shuzi');
    expect(preedit.style.left).toBe('140px'); expect(preedit.style.top).toBe('200px');
    expect(preedit.style.fontSize).toBe('12px'); expect(preedit.style.fontFamily).toContain('KaiTi');
    expect(preedit.querySelector('svg text')?.getAttribute('y')).toBe('10.3125');
    type('shuzi');
    expect(preedit.style.left).toBe('140px');
    expect(onChange).not.toHaveBeenCalled();
    type('数字'); input.dispatchEvent(new CompositionEvent('compositionend', { data: '数字' }));
    input.dispatchEvent(new InputEvent('input', { bubbles: true, data: '数字' }));
    expect(preedit.hidden).toBe(true);
    expect(info.keywordsCn).toEqual(['数字']); expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('clears cancelled preedit without committing candidate text', () => {
    const { input, activate, page, onChange } = setup();
    activate('keywords-cn'); input.dispatchEvent(new CompositionEvent('compositionstart'));
    composition(input, 'compositionupdate', 'zhong');
    input.dispatchEvent(new CompositionEvent('compositionend', { data: '' }));
    expect(page.querySelector<HTMLElement>('.zufe-cover-preedit')!.hidden).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('routes keyboard and native-menu undo through document history without recommitting the reverted field', () => {
    const onHistory = vi.fn((redo: boolean) => { info.keywordsCn = [redo ? '重做' : '撤销']; });
    const { input, activate, info, onChange, controller } = setup({ onHistory });
    info.keywordsCn = ['原来']; activate('keywords-cn');
    const undo = new KeyboardEvent('keydown', { key: 'z', metaKey: true, cancelable: true }); input.dispatchEvent(undo);
    expect(undo.defaultPrevented).toBe(true); expect(onHistory).toHaveBeenLastCalledWith(false);
    expect(input.value).toBe('撤销'); expect(document.activeElement).toBe(input);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, cancelable: true }));
    expect(onHistory).toHaveBeenLastCalledWith(true); expect(input.value).toBe('重做');
    const nativeUndo = new InputEvent('beforeinput', { inputType: 'historyUndo', cancelable: true }); input.dispatchEvent(nativeUndo);
    expect(nativeUndo.defaultPrevented).toBe(true); expect(onHistory).toHaveBeenLastCalledWith(false);
    controller.flush(); expect(onChange).not.toHaveBeenCalled();
  });
});
