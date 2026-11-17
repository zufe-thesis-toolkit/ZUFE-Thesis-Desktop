// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { mountThesisEditor } from './host';
import { createProject, generateMappedProject, normalizeDocument } from './thesis';
import type { Compilation, ThesisEditorHandle } from './index';
import type { LayoutGlyph } from './workbench/layout-types';

const handles: ThesisEditorHandle[] = [];
afterEach(() => { handles.splice(0).forEach(handle => handle.destroy()); document.body.replaceChildren(); });

/** Matching compiler-shaped SVG + source spans; no timing or fake-font shortcut. */
function nativeFrame(handle: ThesisEditorHandle): Compilation {
  const project = handle.getProject(), generated = generateMappedProject(project);
  const body = project.sections.find(section => section.kind === 'body')!;
  const glyphs: LayoutGlyph[] = [], mappings: Record<string, unknown>[] = [], uses: string[] = [], symbols: string[] = [];
  for (const [row, block] of body.content.content!.entries()) {
    const id = String(block.attrs!.id), y = 100 + row * 22.032;
    const text = block.content?.map(node => node.text ?? '').join('') ?? '';
    const entries = generated.sourceMap.filter(entry => entry.blockId === id);
    mappings.push({ 'zufe-editor': id, role: 'start', page: 1, x: 70.866, y });
    mappings.push({ 'zufe-editor': id, role: 'caret', page: 1, x: 94.866, y, height: 12, fontSize: 12, fontFamily: 'SimSun', baselineOffset: 10 });
    mappings.push({ 'zufe-editor': id, role: 'end', page: 1, x: 70.866, y: y + 12 });
    for (const [index, entry] of entries.entries()) {
      const x = 94.866 + index * 12, serial = glyphs.length;
      glyphs.push({ text: [...text][index], blockId: id, font: 0, fontSize: 12,
        x, y, width: 12, height: 12, baselineX: x, baselineY: y + 10, advanceX: 12, advanceY: 0,
        source: { file: entry.file, start: entry.start, end: entry.end, kind: 'text' } });
      uses.push(`<g transform="matrix(1 0 0 -1 ${x} ${y + 10})"><use href="#g${serial}"/></g>`);
      symbols.push(`<symbol id="g${serial}"><path d="M0 0h10v10z"/></symbol>`);
    }
  }
  return { revision: project.revision, pages: [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 595.28 841.89">${uses.join('')}<defs>${symbols.join('')}</defs></svg>`],
    compilerVersion: 'fixture', compatibility: true, diagnostics: [], references: [], citations: [], sourceMap: generated.sourceMap, mappings,
    layout: { version: 1, units: 'pt', fonts: [{ id: 0, family: 'SimSun', style: 'normal', weight: 400, stretch: 1000, index: 0 }], anchors: [], pages: [{ number: 1, width: 595.28, height: 841.89, glyphs }] } };
}
function setup() {
  const project = createProject();
  project.sections.find(section => section.kind === 'body')!.content = normalizeDocument({ type: 'doc', content: [{ type: 'paragraph', attrs: { id: 'live-paragraph' }, content: [{ type: 'text', text: '甲乙丙' }] }] });
  const container = document.createElement('div'); document.body.append(container);
  const handle = mountThesisEditor(container, { project }); handles.push(handle);
  const frame = nativeFrame(handle); handle.setCompilation(frame);
  const entries = frame.sourceMap!.filter(entry => entry.blockId === 'live-paragraph');
  handle.editor.commands.setTextSelection(entries.at(-1)!.to); handle.focus();
  const input = container.querySelector<HTMLTextAreaElement>('.zufe-page-input')!;
  const root = container.querySelector<HTMLElement>('.zufe-thesis-editor')!;
  const caret = container.querySelector<HTMLElement>('.zufe-page-caret')!;
  const type = (data: string) => input.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data, cancelable: true }));
  return { handle, container, frame, entries, input, root, caret, type };
}

describe('local feedback and native frame reconciliation', () => {
  it('projects 20 consecutive inputs and hit-tests the new glyphs without waiting for compilation', () => {
    const { handle, container, input, root, caret, type } = setup(); root.scrollTop = 40;
    for (let index = 0; index < 20; index++) {
      type('甲');
      expect(root.dataset.localInputRevision).toBe(String(handle.getProject().revision));
      expect(parseFloat(caret.style.left)).toBeCloseTo((94.866 + (4 + index) * 12) * 4 / 3);
    }
    expect(container.querySelectorAll('[data-live-text]')).toHaveLength(20);
    expect(root.scrollTop).toBe(40); expect(document.activeElement).toBe(input);
    const latest = nativeFrame(handle); handle.setCompilation(latest);
    expect(container.querySelector('[data-live-text]')).toBeNull();
    expect(root.dataset.localInputRevision).toBeUndefined();
    expect(parseFloat(caret.style.left)).toBeCloseTo((94.866 + 23 * 12) * 4 / 3);
    expect(root.scrollTop).toBe(40); expect(document.activeElement).toBe(input);
  });

  it('does not flash an older native frame over local input and clears every projection after undo', () => {
    const { handle, container, frame, root, type } = setup();
    type('甲'); const revision = root.dataset.localInputRevision;
    handle.setCompilation(frame);
    expect(root.dataset.localInputRevision).toBe(revision); expect(container.querySelectorAll('[data-live-text]')).toHaveLength(1);
    handle.dispatch({ type: 'undo' });
    handle.setCompilation(nativeFrame(handle));
    expect(container.querySelector('[data-live-text]')).toBeNull();
    expect(container.querySelector('[style*="visibility: hidden"]')).toBeNull();
    expect(handle.getProject().sections.find(section => section.kind === 'body')!.content.content![0].content![0].text).toBe('甲乙丙');
  });

  it('commits composition once, matches the native caret and keeps Enter in the new block', () => {
    const { handle, container, input, caret, type } = setup();
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    const event = new CompositionEvent('compositionend'); Object.defineProperty(event, 'data', { value: '乙' }); input.dispatchEvent(event);
    input.dispatchEvent(new InputEvent('input', { inputType: 'insertFromComposition', data: '乙' }));
    expect(container.querySelectorAll('[data-live-text]')).toHaveLength(1);
    const before = caret.style.left; handle.setCompilation(nativeFrame(handle)); expect(caret.style.left).toBe(before);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    const blockId = handle.editor.state.selection.$head.parent.attrs.id;
    expect(blockId).not.toBe('live-paragraph');
    type('甲'); handle.setCompilation(nativeFrame(handle));
    const grip = container.querySelector<HTMLElement>(`.zufe-block-grip[data-block-id="${blockId}"]`)!;
    expect(handle.editor.state.selection.$head.parent.textContent).toBe('甲');
    expect(parseFloat(caret.style.top) + parseFloat(caret.style.height) / 2).toBeCloseTo(parseFloat(grip.style.top) + parseFloat(grip.style.height) / 2);
    expect(container.querySelector('[data-live-text]')).toBeNull(); expect(document.activeElement).toBe(input);
  });
});
