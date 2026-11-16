// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor, type JSONContent } from '@tiptap/core';
import { buildExtensions } from '../editor';
import { renderFragmentSvg } from '../typst';

vi.mock('../typst', () => ({ renderFragmentSvg: vi.fn(async () => '<svg></svg>') }));
const editors: Editor[] = [];
beforeEach(() => { vi.mocked(renderFragmentSvg).mockReset().mockResolvedValue('<svg></svg>'); });
afterEach(() => { for (const editor of editors.splice(0)) editor.destroy(); document.body.replaceChildren(); vi.useRealTimers(); });

function mount(blocks: JSONContent[]) {
  const element = document.createElement('div'); document.body.append(element);
  const editor = new Editor({ element, extensions: buildExtensions([], true), content: {
    type: 'doc', content: [{ type: 'thesisSection', attrs: { id: 'section', kind: 'body' }, content: blocks }],
  } });
  editors.push(editor); return editor;
}
function at(editor: Editor, id: string) {
  let found = -1; editor.state.doc.descendants((node, pos) => { if (node.attrs.id === id) found = pos; });
  if (found < 0) throw new Error(`Missing test node: ${id}`); return found;
}
function input(field: HTMLTextAreaElement, value: string) {
  field.focus(); field.value = value; field.dispatchEvent(new Event('input', { bubbles: true }));
}
function flush() { document.activeElement!.dispatchEvent(new Event('zufe:commit-pending', { bubbles: true })); }
function openPopover(selector: string): HTMLTextAreaElement {
  document.querySelector(selector)!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  return document.querySelector<HTMLTextAreaElement>('.footnote-pop textarea')!;
}

describe('node-view pending edits', () => {
  it('flushes a block equation before debounce while preserving its reference identity and extra attributes', () => {
    vi.useFakeTimers();
    const editor = mount([
      { type: 'mathBlock', attrs: { id: 'equation', src: 'x', label: 'custom-label', caption: '说明', note: '保留备注' } },
      { type: 'paragraph', attrs: { id: 'use' }, content: [{ type: 'reference', attrs: { id: 'ref', target: 'equation' } }] },
    ]);
    const field = document.querySelector<HTMLTextAreaElement>('.math-src textarea')!;
    input(field, 'x^2 + y^2'); flush();
    expect(editor.state.doc.nodeAt(at(editor, 'equation'))!.attrs).toMatchObject({ id: 'equation', src: 'x^2 + y^2', label: 'custom-label', caption: '说明', note: '保留备注' });
    expect(editor.state.doc.nodeAt(at(editor, 'ref'))!.attrs.target).toBe('equation');
    editor.commands.undo();
    expect(editor.state.doc.nodeAt(at(editor, 'equation'))!.attrs.src).toBe('x');
    expect(field.value).toBe('x');
    flush();
    vi.advanceTimersByTime(250);
    expect(editor.state.doc.nodeAt(at(editor, 'equation'))!.attrs.src).toBe('x');
  });

  it.each(['mathInline', 'footnote'] as const)('flushes %s popover data without losing stable attributes', type => {
    const fieldName = type === 'footnote' ? 'content' : 'src';
    const editor = mount([{ type: 'paragraph', attrs: { id: 'p' }, content: [
      { type, attrs: { id: 'inline', [fieldName]: 'old', note: '保留' } },
    ] }]);
    const field = openPopover(type === 'footnote' ? '.footnote-marker' : '.math-inline');
    input(field, 'updated'); flush();
    expect(editor.state.doc.nodeAt(at(editor, 'inline'))!.attrs).toMatchObject({ id: 'inline', [fieldName]: 'updated', note: '保留' });
    editor.commands.undo(); flush();
    expect(field.value).toBe('old');
    expect(editor.state.doc.nodeAt(at(editor, 'inline'))!.attrs[fieldName]).toBe('old');
  });

  it('updates both image caption fields and preserves attributes changed while editing', () => {
    const editor = mount([{ type: 'image', attrs: { id: 'figure', path: 'assets/a.png', src: 'data:image/png;base64,AA==', alt: '旧备用文本', caption: '工具栏题注', width: 80, note: '图注' } }]);
    const field = document.querySelector<HTMLElement>('.doc-figcaption')!;
    expect(field.textContent).toBe('工具栏题注');
    field.focus(); field.textContent = '新的行内题注'; field.dispatchEvent(new Event('input', { bubbles: true }));
    const pos = at(editor, 'figure'); const live = editor.state.doc.nodeAt(pos)!;
    editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...live.attrs, width: 50 }));
    flush();
    expect(editor.state.doc.nodeAt(at(editor, 'figure'))!.attrs).toMatchObject({ id: 'figure', caption: '新的行内题注', alt: '新的行内题注', width: 50, path: 'assets/a.png', note: '图注' });
  });

  it('lets Ctrl/Cmd+S reach the app after committing an image caption', () => {
    const editor = mount([{ type: 'image', attrs: { id: 'figure', src: '', alt: 'old', caption: 'old' } }]);
    const field = document.querySelector<HTMLElement>('.doc-figcaption')!;
    field.focus(); field.textContent = 'new';
    const onSave = vi.fn(); document.addEventListener('keydown', onSave, { once: true });
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 's', metaKey: true, bubbles: true }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(editor.state.doc.nodeAt(at(editor, 'figure'))!.attrs.caption).toBe('new');
  });

  it.each(['mathInline', 'footnote'] as const)('does not commit pending %s text into a neighbouring node when destroyed', type => {
    const fieldName = type === 'footnote' ? 'content' : 'src';
    const editor = mount([{ type: 'paragraph', attrs: { id: 'p' }, content: [
      { type, attrs: { id: 'remove', [fieldName]: 'old' } }, { type, attrs: { id: 'keep', [fieldName]: 'keep' } },
    ] }]);
    const field = openPopover(type === 'footnote' ? '.footnote-marker' : '.math-inline');
    input(field, 'pending');
    const pos = at(editor, 'remove'); editor.view.dispatch(editor.state.tr.delete(pos, pos + 1));
    expect(document.querySelector('.footnote-pop')).toBeNull();
    expect(editor.state.doc.nodeAt(at(editor, 'keep'))!.attrs[fieldName]).toBe('keep');
    field.dispatchEvent(new Event('zufe:commit-pending', { bubbles: true }));
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(editor.state.doc.nodeAt(at(editor, 'keep'))!.attrs[fieldName]).toBe('keep');
  });

  it.each(['mathBlock', 'mathInline'] as const)('ignores old asynchronous %s render results after newer input', async type => {
    const pending: { source: string; resolve: (svg: string) => void }[] = [];
    vi.mocked(renderFragmentSvg).mockImplementation(source => new Promise(resolve => pending.push({ source, resolve })));
    const math: JSONContent = { type, attrs: { id: 'math', src: 'old' } };
    mount(type === 'mathBlock' ? [math] : [{ type: 'paragraph', attrs: { id: 'p' }, content: [math] }]);
    const field = type === 'mathBlock' ? document.querySelector<HTMLTextAreaElement>('.math-src textarea')! : openPopover('.math-inline');
    input(field, 'latest'); flush();
    const latest = pending.find(item => item.source.includes('latest'))!;
    latest.resolve('<svg data-render="latest"></svg>'); await Promise.resolve();
    pending.find(item => item.source.includes('old'))!.resolve('<svg data-render="old"></svg>'); await Promise.resolve();
    const target = document.querySelector(type === 'mathBlock' ? '.math-render' : '.math-inline')!;
    expect(target.querySelector('[data-render="latest"]')).not.toBeNull();
    expect(target.querySelector('[data-render="old"]')).toBeNull();
  });
});
