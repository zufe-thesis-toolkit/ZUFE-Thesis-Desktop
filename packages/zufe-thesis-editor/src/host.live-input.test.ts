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
  const glyphs: LayoutGlyph[] = [], mappings: Record<string, unknown>[] = [], symbols: string[] = [];
  const rows=new Map<string,string[]>();
  let blockRow=0;
  for (const block of body.content.content!) {
    const id = String(block.attrs!.id), y = 100 + blockRow * 22.032;
    const text = block.content?.map(node => node.text ?? '').join('') ?? '';
    const entries = generated.sourceMap.filter(entry => entry.blockId === id);
    mappings.push({ 'zufe-editor': id, role: 'start', page: 1, x: 70.866, y });
    mappings.push({ 'zufe-editor': id, role: 'caret', page: 1, x: 94.866, y, height: 12, fontSize: 12, fontFamily: 'SimSun', baselineOffset: 10 });
    mappings.push({ 'zufe-editor': id, role: 'end', page: 1, x: 70.866, y: y + 12 });
    for (const [index, entry] of entries.entries()) {
      const row=index<35 ? 0 : 1+Math.floor((index-35)/37),column=row===0 ? index : (index-35)%37;
      const x = (row===0 ? 94.866 : 70.866) + column * 12, serial = glyphs.length,top=y+row*22.032;
      glyphs.push({ text: [...text][index], blockId: id, font: 0, fontSize: 12,
        x, y:top, width: 12, height: 12, baselineX: x, baselineY: top + 10, advanceX: 12, advanceY: 0,
        source: { file: entry.file, start: entry.start, end: entry.end, kind: 'text' } });
      const key=`${id}:${row}`,uses=rows.get(key) ?? [];uses.push(`<g transform="matrix(1 0 0 -1 ${x} ${top + 10})"><use href="#g${serial}"/></g>`);rows.set(key,uses);
      symbols.push(`<symbol id="g${serial}"><path d="M0 0h10v10z"/></symbol>`);
    }
    blockRow+=Math.max(1,Math.ceil((entries.length-35)/37)+1);
  }
  return { revision: project.revision, pages: [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 595.28 841.89">${[...rows].map(([id,uses])=>`<g data-native-row="${id}">${uses.join('')}</g>`).join('')}<defs>${symbols.join('')}</defs></svg>`],
    compilerVersion: 'fixture', compatibility: true, diagnostics: [], references: [], citations: [], sourceMap: generated.sourceMap, mappings,
    layout: { version: 1, units: 'pt', fonts: [{ id: 0, family: 'SimSun', style: 'normal', weight: 400, stretch: 1000, index: 0 }], anchors: [], pages: [{ number: 1, width: 595.28, height: 841.89, glyphs }] } };
}
function setup(text='甲乙丙',following?:string) {
  const project = createProject();
  project.sections.find(section => section.kind === 'body')!.content = normalizeDocument({ type: 'doc', content: [text,...following ? [following] : []].map((text,index)=>({type:'paragraph',attrs:{id:index ? 'following' : 'live-paragraph'},content:[{type:'text',text}]})) });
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
  it('scrolls only the newly wrapped caret into view, leaving a visible caret and passive compilation still',()=>{
    const {handle,frame,input,root,caret,type}=setup('甲'.repeat(34));
    Object.defineProperties(root,{clientHeight:{value:180},clientWidth:{value:800}});
    handle.setCompilation(frame);
    type('甲');
    expect(root.scrollTop).toBe(0);
    type('甲');
    expect(root.dataset.localInputMode).toBe('paragraph');
    const bottom=parseFloat(caret.style.top)+parseFloat(caret.style.height);
    expect(root.scrollTop).toBeCloseTo(bottom+12-180);
    const scroll=root.scrollTop;
    handle.setCompilation(nativeFrame(handle));
    expect(root.scrollTop).toBe(scroll);
    root.scrollTop=300;
    input.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true,cancelable:true}));
    expect(root.scrollTop).toBeCloseTo(parseFloat(caret.style.top)-12);
  });

  it('wraps immediately and reflows a replacement across three existing lines before native compilation',()=>{
    const {handle,container,root,caret,type,entries}=setup('甲乙'.repeat(40),'甲乙');
    const following=container.querySelector<HTMLElement>('.zufe-block-grip[data-block-id="following"]')!,oldTop=parseFloat(following.style.top);
    handle.editor.commands.setTextSelection({from:entries[5].from,to:entries[60].from});type('甲');
    expect(root.dataset.localInputMode).toBe('paragraph');
    expect(parseFloat(caret.style.top)).toBeCloseTo(100*4/3);
    expect(parseFloat(following.style.top)).toBeCloseTo(oldTop-2*22.032*4/3);
    const row=container.querySelector('[data-native-row="following:0"]')!;
    expect(Number(/translate\(0 ([^)]+)/.exec(row.getAttribute('transform')!)![1])).toBeCloseTo(-2*22.032);
    expect(container.querySelectorAll('[data-live-text]')).not.toHaveLength(0);
    handle.editor.commands.setTextSelection(handle.editor.state.selection.$from.end());
    for(let index=0;index<12;index++)type('甲');
    expect(root.dataset.localInputRevision).toBe(String(handle.getProject().revision));
    expect(parseFloat(caret.style.top)).toBeCloseTo((100+22.032)*4/3);
  });
  it('edits a previously translated native row without adding its parent displacement twice',()=>{
    const {handle,container,caret,type,entries}=setup('甲乙'.repeat(40),'甲乙');
    handle.editor.commands.setTextSelection({from:entries[5].from,to:entries[60].from});type('甲');
    const following=generateMappedProject(handle.getProject()).sourceMap.filter(entry=>entry.blockId==='following');
    handle.editor.commands.setTextSelection(following.at(-1)!.to);type('乙');
    const localTop=caret.style.top;expect(parseFloat(localTop)).toBeCloseTo((100+22.032)*4/3);
    const row=container.querySelector('[data-native-row="following:0"]')!;
    expect(Number(/translate\(0 ([^)]+)/.exec(row.getAttribute('transform')!)![1])).toBeCloseTo(-2*22.032);
    handle.setCompilation(nativeFrame(handle));expect(caret.style.top).toBe(localTop);
    expect(container.querySelector('[data-live-text]')).toBeNull();
  });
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
    const { handle, container, input, caret, root, type } = setup();
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    const event = new CompositionEvent('compositionend'); Object.defineProperty(event, 'data', { value: '乙' }); input.dispatchEvent(event);
    input.dispatchEvent(new InputEvent('input', { inputType: 'insertFromComposition', data: '乙' }));
    expect(container.querySelectorAll('[data-live-text]')).toHaveLength(1);
    const before = caret.style.left; handle.setCompilation(nativeFrame(handle)); expect(caret.style.left).toBe(before);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    const blockId = handle.editor.state.selection.$head.parent.attrs.id;
    expect(blockId).not.toBe('live-paragraph');
    expect(root.dataset.localInputMode).toBe('paragraph');
    const immediateGrip=container.querySelector<HTMLElement>(`.zufe-block-grip[data-block-id="${blockId}"]`)!;
    expect(immediateGrip).not.toBeNull();
    expect(parseFloat(caret.style.top)+parseFloat(caret.style.height)/2).toBeCloseTo(parseFloat(immediateGrip.style.top)+parseFloat(immediateGrip.style.height)/2);
    type('甲'); handle.setCompilation(nativeFrame(handle));
    const grip = container.querySelector<HTMLElement>(`.zufe-block-grip[data-block-id="${blockId}"]`)!;
    expect(handle.editor.state.selection.$head.parent.textContent).toBe('甲');
    expect(parseFloat(caret.style.top) + parseFloat(caret.style.height) / 2).toBeCloseTo(parseFloat(grip.style.top) + parseFloat(grip.style.height) / 2);
    expect(container.querySelector('[data-live-text]')).toBeNull(); expect(document.activeElement).toBe(input);
  });
});
