// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountThesisEditor } from './host';
import { createProject, normalizeDocument } from './thesis';
import type { Compilation, ThesisEditorHandle } from './index';

const handles: ThesisEditorHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); });
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 595.28 841.89"><text x="70" y="140">编译后的正文</text></svg>';
function mapped(revision: number, { endPage = 1, y = 140, id = 'a', fields = false } = {}): Compilation {
  return { revision, pages: [svg, svg], compilerVersion: 'test', compatibility: true, diagnostics: [], references: [], citations: [], mappings: [
    { 'zufe-editor': id, role: 'start', page: 1, x: 70, y }, { 'zufe-editor': id, role: 'end', page: endPage, x: 70, y: y + 44 },
    { 'zufe-editor': 'b', role: 'start', page: 1, x: 70, y: 220 }, { 'zufe-editor': 'b', role: 'end', page: 1, x: 70, y: 242 },
    ...(fields ? [{ 'zufe-editor': 'field:author', role: 'start', page: 1, x: 100, y: 300 }, { 'zufe-editor': 'field:author', role: 'end', page: 1, x: 200, y: 330 }] : []),
  ] };
}
function mount(empty = false, secondEmpty = false) {
  const project = createProject();
  project.sections[2].content = normalizeDocument({ type: 'doc', content: [
    { type: 'paragraph', attrs: { id: 'a' }, content: empty ? [] : [{ type: 'text', text: '第一段正文' }] },
    { type: 'paragraph', attrs: { id: 'b' }, content: secondEmpty ? [] : [{ type: 'text', text: '第二段正文' }] },
  ] });
  const container = document.createElement('div'); Object.defineProperty(container, 'clientWidth', { value: 500, configurable: true }); document.body.append(container);
  const onRequest = vi.fn();
  const handle = mountThesisEditor(container, { project, onRequest, renderMath: async () => '<svg/>' }); handles.push(handle);
  return { handle, container, onRequest };
}
function hit(container: HTMLElement, id: string) { return container.querySelector<HTMLButtonElement>(`.zufe-block-hit[data-block-id="${id}"]`)!; }

describe('page-backed editing preserves the live block document', () => {
  it('defaults to real pages and fits A4 output into a narrow writing panel', () => {
    const { handle, container } = mount();
    expect(handle.getState().mode).toBe('accurate');
    expect(container.querySelector<HTMLElement>('.zufe-sheet')!.hidden).toBe(true);
    handle.setCompilation(mapped(0));
    expect(container.querySelector('.zufe-paper-render svg')).not.toBeNull();
    expect(container.querySelector('.zufe-paper-render')!.getAttribute('aria-hidden')).toBe('true');
    expect(Number.parseFloat(container.querySelector<HTMLElement>('.zufe-paper')!.style.width)).toBeLessThanOrEqual(452);
    expect(container.querySelector<HTMLElement>('.zufe-pages')!.hidden).toBe(false);
  });

  it('keeps the same page and page-relative reading position when the writing panel changes width', () => {
    const { handle, container } = mount(); handle.setCompilation(mapped(0));
    const root = container.querySelector<HTMLElement>('.zufe-thesis-editor')!;
    const papers = [...container.querySelectorAll<HTMLElement>('.zufe-paper')];
    papers.forEach((paper, index) => {
      Object.defineProperty(paper, 'offsetHeight', { get: () => Number.parseFloat(paper.style.height) });
      Object.defineProperty(paper, 'offsetTop', { get: () => 16 + index * (Number.parseFloat(paper.style.height) + 20) });
    });
    root.scrollTop = papers[1].offsetTop + .4 * papers[1].offsetHeight;
    Object.defineProperty(container, 'clientWidth', { value: 800 }); handle.setCompilation(mapped(0));
    expect(root.scrollTop).toBeCloseTo(papers[1].offsetTop + .4 * papers[1].offsetHeight);
  });

  it('opens template-owned cover fields without changing the document or exposing field IDs', () => {
    const { handle, container, onRequest } = mount(); handle.setCompilation(mapped(0, { fields: true }));
    const button = hit(container, 'field:author');
    expect(button.getAttribute('aria-label')).toBe('填写姓名'); button.click();
    expect(onRequest).toHaveBeenCalledWith('metadata'); expect(handle.getProject().revision).toBe(0);
  });

  it('lets a mapped empty paragraph accept input while retaining its stable identity', () => {
    const { handle, container } = mount(true); handle.setCompilation(mapped(0));
    expect(hit(container, 'a').textContent).toBe('点击开始输入'); hit(container, 'a').click();
    expect(container.querySelector('.zufe-projection')).not.toBeNull();
    handle.editor.commands.insertContent('新增摘要文字');
    const first = handle.getProject().sections[2].content.content![0];
    expect(first.attrs!.id).toBe('a'); expect(first.content![0].text).toBe('新增摘要文字');
  });

  it('keeps one insertion hotspot for coincident empty paragraphs without changing their IDs', () => {
    const { handle, container } = mount(true, true); const result = mapped(0);
    result.mappings.forEach(mapping => { if (mapping['zufe-editor'] === 'b') mapping.y = 140; });
    handle.setCompilation(result);
    expect(container.querySelectorAll('.zufe-empty-hit')).toHaveLength(1);
    expect(handle.getProject().sections[2].content.content!.map(node => node.attrs!.id)).toEqual(['a', 'b']);
    hit(container, 'a').click(); handle.editor.commands.insertContent('真实文字');
    expect(handle.getProject().sections[2].content.content![1].attrs!.id).toBe('b');
  });

  it('rebuilds SVG and its mask without remounting TipTap, losing the caret or duplicating overlays', () => {
    const { handle, container } = mount(); handle.setCompilation(mapped(0)); hit(container, 'a').click();
    const dom = handle.editor.view.dom; handle.editor.commands.insertContent('新增');
    const selection = handle.editor.state.selection.toJSON(); const revision = handle.getProject().revision;
    handle.setCompilation(mapped(revision, { y: 160 }));
    expect(handle.editor.view.dom).toBe(dom); expect(handle.editor.state.selection.toJSON()).toEqual(selection);
    expect(container.querySelectorAll('.zufe-block-mask')).toHaveLength(1);
    expect(container.querySelectorAll('.zufe-projection')).toHaveLength(1);
    expect(container.querySelectorAll('.zufe-paper-render')).toHaveLength(2);
    expect(container.querySelector<HTMLElement>('.zufe-block-mask')!.dataset.blockId).toBe('a');
    expect(handle.getState().canUndo).toBe(true);
    container.querySelector('.zufe-paper-render')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(container.querySelectorAll('.zufe-block-mask')).toHaveLength(0);
    expect(container.querySelector<HTMLElement>('.zufe-sheet')!.hidden).toBe(true);
  });

  it('keeps the active content visible through focus decorations, DOM observation and typing', async () => {
    const { handle, container } = mount(); handle.setCompilation(mapped(0)); hit(container, 'a').click();
    const active = () => container.querySelector('.zufe-active-section > .zufe-active-block');
    expect(active()?.textContent).toBe('第一段正文');
    handle.editor.view.dom.blur(); handle.editor.view.focus();
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(active()?.textContent).toBe('第一段正文');
    handle.editor.commands.insertContent('输入');
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(active()?.textContent).toContain('输入'); expect(active()?.textContent).toContain('第一段正文');
    expect(document.activeElement).toBe(handle.editor.view.dom);
    expect(container.querySelectorAll('.zufe-active-section')).toHaveLength(1);
    expect(container.querySelectorAll('.zufe-active-block')).toHaveLength(1);
  });

  it('uses a local input surface for a cross-page block and resumes pages after fresh layout', () => {
    const { handle, container } = mount(); handle.setCompilation(mapped(0, { endPage: 2 })); hit(container, 'a').click();
    expect(handle.getState().mode).toBe('continuous'); expect(handle.getState().fallbackReason).toContain('跨越多页');
    expect(container.querySelector('.zufe-local-input')).not.toBeNull(); expect(container.querySelector<HTMLElement>('.zufe-pages')!.hidden).toBe(false);
    expect(container.querySelectorAll('.zufe-block-mask')).toHaveLength(0);
    const dom = handle.editor.view.dom; handle.editor.commands.insertContent('新的文字');
    const selection = handle.editor.state.selection.toJSON(); handle.setCompilation(mapped(handle.getProject().revision));
    expect(handle.getState().mode).toBe('accurate'); expect(handle.editor.view.dom).toBe(dom);
    expect(handle.editor.state.selection.toJSON()).toEqual(selection);
  });

  it('reveals the active block on its compiled page after Enter without scrolling on ordinary refresh', async () => {
    const { handle, container } = mount(true); handle.setCompilation(mapped(0)); hit(container, 'a').click();
    handle.editor.commands.insertContent('块编辑第一段。'); handle.editor.commands.splitBlock();
    handle.editor.commands.insertContent('回车后的第二段仍可继续输入。');
    const selected = handle.getState().selectedBlockId!;
    const selection = handle.editor.state.selection.toJSON();
    const sheet = container.querySelector<HTMLElement>('.zufe-sheet')!;
    const reveal = vi.fn(() => {
      expect(sheet.parentElement).toBe(container.querySelectorAll('.zufe-paper')[1]);
      expect(sheet.style.top).not.toBe('');
      expect(sheet.dataset.blockId).toBe(selected);
    });
    sheet.scrollIntoView = reveal;
    const compilation = mapped(handle.getProject().revision, { id: selected });
    compilation.mappings.forEach(point => { if (point['zufe-editor'] === selected) point.page = 2; });
    handle.setCompilation(compilation); await Promise.resolve();
    expect(reveal).toHaveBeenCalledExactlyOnceWith({ block: 'nearest', inline: 'nearest' });
    expect(handle.editor.state.selection.toJSON()).toEqual(selection);
    expect(document.activeElement).toBe(handle.editor.view.dom);
    expect(container.querySelector('.zufe-active-block')?.textContent).toBe('回车后的第二段仍可继续输入。');
    reveal.mockClear(); handle.setCompilation(compilation); await Promise.resolve();
    expect(reveal).not.toHaveBeenCalled();
  });

  it('exposes a new paragraph after Enter and projects that same block when compilation catches up', () => {
    const { handle, container } = mount(); handle.setCompilation(mapped(0)); hit(container, 'a').click();
    expect(document.activeElement).toBe(handle.editor.view.dom);
    handle.editor.commands.splitBlock();
    expect(document.activeElement).toBe(handle.editor.view.dom);
    const selected = handle.getState().selectedBlockId!; expect(selected).not.toBe('a');
    expect(handle.getState().mode).toBe('continuous'); expect(container.querySelector('.zufe-local-input')).not.toBeNull();
    const selection = handle.editor.state.selection.toJSON(); handle.setCompilation(mapped(handle.getProject().revision, { id: selected }));
    expect(handle.getState().mode).toBe('accurate'); expect(handle.editor.state.selection.toJSON()).toEqual(selection);
    expect(document.activeElement).toBe(handle.editor.view.dom);
    expect(container.querySelector<HTMLElement>('.zufe-projection')!.dataset.blockId).toBe(selected);
    expect(handle.dispatch({ type: 'undo' })).toBe(true);
    expect(handle.getProject().sections[2].content.content).toHaveLength(2);
  });
});

describe('page input composition and domain guards', () => {
  it('defers SVG relocation during Chinese composition and preserves the editor and selection afterwards', async () => {
    const { handle, container } = mount(); handle.setCompilation(mapped(0)); hit(container, 'a').click();
    const dom = handle.editor.view.dom; const selection = handle.editor.state.selection.toJSON();
    let composing = true; Object.defineProperty(handle.editor.view, 'composing', { configurable: true, get: () => composing });
    const previousTop = container.querySelector<HTMLElement>('.zufe-projection')!.style.top;
    handle.setCompilation(mapped(0, { y: 200 }));
    expect(container.querySelector<HTMLElement>('.zufe-projection')!.style.top).toBe(previousTop);
    composing = false; dom.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    await vi.waitFor(() => expect(container.querySelector<HTMLElement>('.zufe-projection')!.style.top).not.toBe(previousTop));
    expect(handle.editor.view.dom).toBe(dom); expect(handle.editor.state.selection.toJSON()).toEqual(selection);
    expect(container.querySelectorAll('.zufe-block-mask')).toHaveLength(1);
  });
  it('keeps template-owned sections fixed and gives a new chapter a real numbered heading', () => {
    const { handle } = mount(); const fixed = handle.getProject().sections[0];
    expect(handle.dispatch({ type: 'deleteSection', id: fixed.id })).toBe(false);
    expect(handle.dispatch({ type: 'updateSection', id: fixed.id, patch: { title: '改名' } })).toBe(false);
    expect(handle.dispatch({ type: 'addSection', kind: 'abstract-cn' })).toBe(false);
    expect(handle.dispatch({ type: 'addSection', kind: 'body', title: '研究结果' })).toBe(true);
    const added = handle.getProject().sections.find(section => section.title === '研究结果')!;
    expect(added.content.content?.[0]).toMatchObject({ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: '研究结果' }] });
  });
});
