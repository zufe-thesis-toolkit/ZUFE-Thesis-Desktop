// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mountThesisEditor } from './host';
import { createProject, normalizeDocument, generateMappedProject } from './thesis';
import type { Compilation, ThesisEditorHandle } from './index';
import type { LayoutGlyph } from './workbench/layout-types';

const handles: ThesisEditorHandle[] = [];
afterEach(() => { handles.splice(0).forEach(handle => handle.destroy()); document.body.replaceChildren(); vi.restoreAllMocks(); });
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 595.28 841.89"><text x="70" y="140">第一段正文</text></svg>';
function mount() {
  const project = createProject();
  project.sections[2].content = normalizeDocument({ type: 'doc', content: [
    { type: 'paragraph', attrs: { id: 'a' }, content: [{ type: 'text', text: '第一段正文' }] },
    { type: 'paragraph', attrs: { id: 'b' }, content: [{ type: 'text', text: '第二段正文' }] },
  ] });
  const container = document.createElement('div'); document.body.append(container);
  const onRequest = vi.fn(), onError = vi.fn();
  const handle = mountThesisEditor(container, { project, onRequest, onError }); handles.push(handle);
  return { handle, container, onRequest, onError };
}
function mapped(handle: ThesisEditorHandle, endPage = 1): Compilation {
  const generated = generateMappedProject(handle.getProject());
  const sources = generated.sourceMap.filter(entry => ['a', 'b'].includes(entry.blockId));
  const glyphs: LayoutGlyph[] = sources.map((entry, index) => {
    const inBlock = index % 5, row = Math.floor(inBlock / 3), x = 70 + (inBlock % 3) * 12, y = (entry.blockId === 'a' ? 140 : 220) + row * 22;
    return { text: '文', glyphId: index, run: 0, itemText: '文', itemStart: 0, itemEnd: 3, clusterStart: 0, clusterEnd: 1,
      blockId: entry.blockId, font: 0, fontSize: 12, direction: 'ltr', x, y, width: 12, height: 12,
      baselineX: x, baselineY: y + 10, originX: x, originY: y + 10, advanceX: 12, advanceY: 0, quad: [],
      source: { file: entry.file, start: entry.start, end: entry.end, startUtf16: null, endUtf16: null, kind: 'text', spanStart: entry.start, spanEnd: entry.end, within: 0, syntaxKind: 'Text' } };
  });
  return { revision: handle.getProject().revision, pages: [svg, svg], compilerVersion: 'test', compatibility: true, diagnostics: [], references: [], citations: [], sourceMap: generated.sourceMap,
    layout: { version: 1, units: 'pt', fonts: [], anchors: [], pages: [{ number: 1, width: 595.28, height: 841.89, glyphs }, { number: 2, width: 595.28, height: 841.89, glyphs: [] }] },
    mappings: [
      { 'zufe-editor': 'a', role: 'start', page: 1, x: 70, y: 140 }, { 'zufe-editor': 'a', role: 'end', page: endPage, x: 70, y: 184 },
      { 'zufe-editor': 'b', role: 'start', page: 1, x: 70, y: 220 }, { 'zufe-editor': 'b', role: 'end', page: 1, x: 70, y: 264 },
      { 'zufe-editor': 'field:author', role: 'start', page: 1, x: 100, y: 300 }, { 'zufe-editor': 'field:author', role: 'end', page: 1, x: 200, y: 330 },
      { 'zufe-editor': 'field:date', role: 'start', page: 1, x: 100, y: 400 }, { 'zufe-editor': 'field:date', role: 'end', page: 1, x: 200, y: 430 },
    ] };
}
function hit(container: HTMLElement, id = 'a') { return container.querySelector<HTMLElement>(`.zufe-block-hit[data-block-id="${id}"]`)!; }
function clickGlyph(container: HTMLElement, x: number, y: number) {
  hit(container).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, clientX: x * 4 / 3, clientY: y * 4 / 3, pointerId: 1 }));
  hit(container).dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1 }));
}

describe('compiler pages are the only text surface', () => {
  it('does not turn a trailing end marker into a phantom continuation hit, but preserves real continuation glyphs',()=>{
    const {handle,container}=mount();const frame=mapped(handle,2);handle.setCompilation(frame);
    expect(container.querySelector('.zufe-paper[data-page="2"] .zufe-block-hit[data-block-id="a"]')).toBeNull();
    const glyph=frame.layout!.pages[0].glyphs.filter(glyph=>glyph.blockId==='a').at(-1)!;
    frame.layout!.pages[0].glyphs=frame.layout!.pages[0].glyphs.filter(item=>item!==glyph);
    frame.layout!.pages[1].glyphs.push({...glyph,y:110,baselineY:120});
    handle.setCompilation({...frame});
    const continuation=container.querySelector<HTMLElement>('.zufe-paper[data-page="2"] .zufe-block-hit[data-block-id="a"]');
    expect(continuation).not.toBeNull();expect(parseFloat(continuation!.style.top)).toBeCloseTo(110*4/3);
  });
  it('puts Enter on a new line immediately, then aligns an empty line and its grip to the compiler caret', () => {
    const { handle, container } = mount(); handle.setCompilation(mapped(handle));
    const source = mapped(handle).sourceMap!.filter(entry => entry.blockId === 'a');
    handle.editor.commands.setTextSelection(source.at(-1)!.to); handle.focus();
    const input = container.querySelector<HTMLTextAreaElement>('.zufe-page-input')!;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const blank = handle.getProject().sections[2].content.content![1];
    const caret = container.querySelector<HTMLElement>('.zufe-page-caret')!;
    expect(parseFloat(caret.style.top)).toBeCloseTo((162 + 22.032) * 4 / 3);
    const compiled = mapped(handle);
    compiled.mappings.push(
      { 'zufe-editor': blank.attrs!.id, role: 'start', page: 1, x: 70, y: 184.032 },
      { 'zufe-editor': blank.attrs!.id, role: 'caret', page: 1, x: 94, y: 185.7195, height: 12, fontSize: 12 },
      { 'zufe-editor': blank.attrs!.id, role: 'end', page: 1, x: 70, y: 206.064 },
    );
    handle.setCompilation(compiled);
    const grip = container.querySelector<HTMLElement>(`.zufe-block-grip[data-block-id="${blank.attrs!.id}"]`)!;
    expect(parseFloat(caret.style.top)).toBeCloseTo(185.7195 * 4 / 3);
    expect(parseFloat(caret.style.top) + parseFloat(caret.style.height) / 2)
      .toBeCloseTo(parseFloat(grip.style.top) + parseFloat(grip.style.height) / 2);
    expect(hit(container, String(blank.attrs!.id)).textContent).toBe('');
    expect(container.querySelector('.zufe-empty-hit')).toBeNull();
    input.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: '继续', cancelable: true }));
    expect(handle.getProject().sections[2].content.content![1].content![0].text).toBe('继续');
  });

  it('does not use the old suffix coordinates after Enter in the middle of a paragraph', () => {
    const { handle, container } = mount(); handle.setCompilation(mapped(handle));
    const source = mapped(handle).sourceMap!.filter(entry => entry.blockId === 'a');
    handle.editor.commands.setTextSelection(source[2].from); handle.focus();
    container.querySelector('.zufe-page-input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const blocks = handle.getProject().sections[2].content.content!;
    expect(blocks.slice(0, 2).map(block => block.content![0].text)).toEqual(['第一', '段正文']);
    expect(parseFloat(container.querySelector<HTMLElement>('.zufe-page-caret')!.style.top)).toBeCloseTo((140 + 22.032) * 4 / 3);
  });

  it('inserts into the new paragraph when Enter is pressed before an existing empty paragraph', () => {
    const { handle, container } = mount();
    let existingPos = -1;
    handle.editor.state.doc.descendants((node, pos) => { if (node.attrs.id === 'b') existingPos = pos; });
    const existing = handle.editor.state.doc.nodeAt(existingPos)!;
    handle.editor.view.dispatch(handle.editor.state.tr.replaceWith(existingPos, existingPos + existing.nodeSize,
      handle.editor.schema.nodes.paragraph.create({ id: 'existing-empty' })));
    const compiled = mapped(handle); handle.setCompilation(compiled);
    const source = compiled.sourceMap!.filter(entry => entry.blockId === 'a');
    handle.editor.commands.setTextSelection(source.at(-1)!.to); handle.focus();
    const input = container.querySelector('.zufe-page-input')!;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const blocks = handle.getProject().sections[2].content.content!;
    expect(blocks).toHaveLength(3);
    expect(blocks[2].attrs!.id).toBe('existing-empty');
    expect(blocks[1].attrs!.id).not.toBe('existing-empty');
    expect(handle.editor.state.selection.$head.parent.attrs.id).toBe(blocks[1].attrs!.id);
    input.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: '新段落', cancelable: true }));
    const edited = handle.getProject().sections[2].content.content!;
    expect(edited[1].content?.[0].text).toBe('新段落');
    expect(edited[2].content?.length ?? 0).toBe(0);
  });

  it('keeps the empty caret at the first line when an older nonempty layout arrives after deletion', () => {
    const { handle, container } = mount();
    const older = mapped(handle); handle.setCompilation(older);
    // A real click at the paragraph end gives the caret backward affinity.
    clickGlyph(container, 93, 167);
    const source = older.sourceMap!.filter(entry => entry.blockId === 'a');
    handle.editor.commands.setTextSelection({ from: source[0].from, to: source.at(-1)!.to });
    const input = container.querySelector('.zufe-page-input')!;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }));
    const caret = container.querySelector<HTMLElement>('.zufe-page-caret')!;
    expect(caret.hidden).toBe(false);
    const top = caret.style.top, left = caret.style.left;
    expect(parseFloat(top)).toBeCloseTo(140 * 4 / 3);
    handle.setCompilation(older);
    expect(caret.hidden).toBe(false);
    expect(caret.style.top).toBe(top); expect(caret.style.left).toBe(left);
    input.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: '重新输入', cancelable: true }));
    expect(handle.getProject().sections[2].content.content![0].content?.[0].text).toBe('重新输入');
  });

  it('navigates into and out of an empty line with the arrow keys', () => {
    const { handle, container } = mount(); handle.setCompilation(mapped(handle));
    const source = mapped(handle).sourceMap!.filter(entry => entry.blockId === 'a');
    handle.editor.commands.setTextSelection(source.at(-1)!.to); handle.focus();
    const input = container.querySelector('.zufe-page-input')!;
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const blank = handle.getProject().sections[2].content.content![1];
    const blankPos = handle.editor.state.selection.head;
    const compiled = mapped(handle);
    compiled.mappings.push({ 'zufe-editor': blank.attrs!.id, role: 'caret', page: 1, x: 94, y: 190, height: 12 });
    handle.setCompilation(compiled);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    expect(handle.editor.state.selection.head).toBeLessThan(blankPos);
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(handle.editor.state.selection.head).toBe(blankPos);
  });

  it('places a second-line click on its actual source character without scrolling or replacing SVG', () => {
    const { handle, container } = mount(); handle.setCompilation(mapped(handle));
    const paper = container.querySelector('.zufe-paper-render')!;
    const original = paper.firstChild, originalHtml = paper.innerHTML;
    const root = container.querySelector<HTMLElement>('.zufe-thesis-editor')!; root.scrollTop = 600;
    const source = mapped(handle).sourceMap!.filter(entry => entry.blockId === 'a');
    clickGlyph(container, 74, 167);
    expect(handle.editor.state.selection.head).toBe(source[3].from);
    expect(root.scrollTop).toBe(600);
    expect(paper.firstChild).toBe(original); expect(paper.innerHTML).toBe(originalHtml);
    expect(container.querySelector('.zufe-projection,.zufe-block-mask,.zufe-local-input')).toBeNull();
    expect(document.activeElement).toBe(container.querySelector('.zufe-page-input'));
    const caret = container.querySelector<HTMLElement>('.zufe-page-caret')!;
    expect(parseFloat(caret.style.top)).toBeCloseTo(162 * 4 / 3);
    expect(parseFloat(caret.style.left)).toBeCloseTo(70 * 4 / 3);
  });

  it('maps an older completed layout through edits without moving the semantic cursor or viewport', () => {
    const { handle, container } = mount(); const older = mapped(handle); handle.setCompilation(older);
    clickGlyph(container, 74, 167); const originalHead = handle.editor.state.selection.head;
    const input = container.querySelector<HTMLTextAreaElement>('.zufe-page-input')!;
    input.dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText', data: '新', cancelable: true }));
    expect(handle.editor.state.selection.head).toBe(originalHead + 1);
    handle.setCompilation(older);
    expect(handle.editor.state.selection.head).toBe(originalHead + 1);
    expect(handle.getProject().sections[2].content.content![0].content![0].text).toBe('第一段新正文');
    expect(document.activeElement).toBe(input);
    expect(handle.dispatch({ type: 'undo' })).toBe(true);
    expect(handle.getProject().sections[2].content.content![0].content![0].text).toBe('第一段正文');
  });

  it('retains the same input and pages for cross-page blocks and IME composition', () => {
    const { handle, container } = mount(); handle.setCompilation(mapped(handle, 2));
    clickGlyph(container, 74, 167); const input = container.querySelector<HTMLTextAreaElement>('.zufe-page-input')!;
    input.dispatchEvent(new CompositionEvent('compositionstart'));
    input.dispatchEvent(new CompositionEvent('compositionupdate', { data: '中文' }));
    handle.setCompilation(mapped(handle, 2));
    expect(document.activeElement).toBe(input); expect(handle.getState().mode).toBe('accurate');
    const commit = new CompositionEvent('compositionend'); Object.defineProperty(commit, 'data', { value: '中文' }); input.dispatchEvent(commit);
    expect(handle.getProject().sections[2].content.content![0].content![0].text).toBe('第一段中文正文');
    expect(container.querySelectorAll('.zufe-paper-render')).toHaveLength(2);
  });

  it('edits cover values only on double click, and leaves full metadata as a separate action', () => {
    const { handle, container, onRequest } = mount(); handle.setCompilation(mapped(handle));
    const field = container.querySelector<HTMLElement>('[data-cover-field="author"]')!;
    field.click(); expect(onRequest).not.toHaveBeenCalled();
    field.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    const input = document.querySelector<HTMLInputElement>('.zufe-cover-input')!;
    expect(document.activeElement).toBe(input);
    input.value = '直接填写'; input.dispatchEvent(new InputEvent('input'));
    expect(handle.getProject().info.author).toBe('直接填写'); expect(onRequest).not.toHaveBeenCalled();
    container.querySelector<HTMLButtonElement>('.zufe-cover-settings')!.click();
    expect(onRequest).toHaveBeenCalledWith('metadata');
  });

  it('uses a date picker and synchronizes the three template date fields', () => {
    const { handle, container, onRequest } = mount(); handle.setCompilation(mapped(handle));
    container.querySelector('[data-cover-field="date"]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    const input = document.querySelector<HTMLInputElement>('.zufe-cover-date-popover input')!;
    expect(input.type).toBe('date'); input.value = '2028-02-29'; input.dispatchEvent(new Event('change'));
    expect(handle.getProject().info).toMatchObject({ date: '2028-02-29', dateCn: '2028年2月', dateEn: 'February 2028' });
    expect(onRequest).not.toHaveBeenCalled();
  });
});

describe('explicit caret visibility without passive viewport jumps', () => {
  function viewport(container: HTMLElement, height=200) {
    const root=container.querySelector<HTMLElement>('.zufe-thesis-editor')!;
    Object.defineProperties(root,{clientHeight:{value:height},clientWidth:{value:800}});
    return root;
  }
  function pendingEnter() {
    const {handle,container}=mount(),root=viewport(container),older=mapped(handle);
    handle.setCompilation(older);
    const source=older.sourceMap!.filter(entry=>entry.blockId==='a');
    handle.editor.commands.setTextSelection(source.at(-1)!.to);handle.focus();
    container.querySelector('.zufe-page-input')!.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',cancelable:true}));
    const blank=handle.getProject().sections[2].content.content![1],latest=mapped(handle);
    latest.mappings.push(
      {'zufe-editor':blank.attrs!.id,role:'start',page:1,x:70,y:300},
      {'zufe-editor':blank.attrs!.id,role:'caret',page:1,x:94,y:300,height:12},
      {'zufe-editor':blank.attrs!.id,role:'end',page:1,x:70,y:322},
    );
    return{handle,root,older,latest};
  }
  it('waits for the edit revision, ignores older frames, then reveals just the offscreen caret',()=>{
    const {handle,root,older,latest}=pendingEnter();
    expect(root.scrollTop).toBe(0);
    handle.setCompilation({...older});expect(root.scrollTop).toBe(0);
    handle.setCompilation(latest);expect(root.scrollTop).toBeCloseTo((300+12)*4/3-200+12);
    const top=root.scrollTop;
    handle.setCompilation({...latest,mappings:latest.mappings.map(point=>({...point,y:Number(point.y)+200}))});
    expect(root.scrollTop).toBe(top);
  });
  it.each(['wheel','touchstart','pointerdown','scroll','position'])('cancels a deferred reveal after manual %s',eventType=>{
    const {handle,root,latest}=pendingEnter();
    if(eventType==='position')root.scrollTop=40;
    else if(eventType==='scroll'){
      root.scrollTop=60;root.dispatchEvent(new Event('scroll'));
      root.scrollTop=0;root.dispatchEvent(new Event('scroll'));
    }else root.dispatchEvent(new Event(eventType));
    const top=root.scrollTop;
    handle.setCompilation(latest);
    expect(root.scrollTop).toBe(top);
  });
  it('cancels a pending edit reveal on blur while still revealing an explicit unfocused search',()=>{
    const {handle,root,latest}=pendingEnter();
    root.querySelector<HTMLTextAreaElement>('.zufe-page-input')!.blur();
    handle.setCompilation(latest);
    expect(root.scrollTop).toBe(0);
    handle.dispatch({type:'find',query:'第二段'});
    expect(root.scrollTop).toBeCloseTo((220+12)*4/3-200+12);
    expect(document.activeElement).not.toBe(root.querySelector('.zufe-page-input'));
  });
  it('retains keyboard navigation before the first native geometry arrives',()=>{
    const {handle,container}=mount(),root=viewport(container,100),frame=mapped(handle);
    const source=frame.sourceMap!.filter(entry=>entry.blockId==='a');
    handle.editor.commands.setTextSelection(source[0].from);handle.focus();
    container.querySelector('.zufe-page-input')!.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',cancelable:true}));
    expect(root.scrollTop).toBe(0);
    handle.setCompilation(frame);
    expect(root.scrollTop).toBeCloseTo((140+12)*4/3-100+12);
  });
  it('reveals search results at the closest viewport edge and leaves visible results stationary',()=>{
    const {handle,container}=mount(),root=viewport(container),frame=mapped(handle);
    frame.layout!.pages[1].glyphs=frame.layout!.pages[0].glyphs.filter(glyph=>glyph.blockId==='b');
    frame.layout!.pages[0].glyphs=frame.layout!.pages[0].glyphs.filter(glyph=>glyph.blockId!=='b');
    frame.mappings=frame.mappings.map(point=>point['zufe-editor']==='b'?{...point,page:2}:point);
    handle.setCompilation(frame);
    Object.defineProperty(container.querySelector('.zufe-paper[data-page="2"]')!,'offsetTop',{value:1200});
    handle.setCompilation({...frame});
    handle.dispatch({type:'find',query:'正文'});
    expect(root.scrollTop).toBeCloseTo((162+12)*4/3-200+12);
    handle.dispatch({type:'findNext'});
    expect(root.scrollTop).toBeCloseTo(1200+(242+12)*4/3-200+12);
    const top=root.scrollTop;
    handle.dispatch({type:'find',query:'第二段'});
    expect(root.scrollTop).toBe(top);
  });
  it('reveals Ctrl/Cmd+End even when the destination is beyond all visible body blocks',()=>{
    const {handle,container}=mount(),root=viewport(container);
    let lastPos=0;handle.editor.state.doc.descendants((node,pos)=>{if(node.type.name==='paragraph')lastPos=pos;});
    handle.editor.commands.setTextSelection(lastPos+1);handle.editor.commands.insertContent('末尾');
    const id=String(handle.editor.state.selection.$head.parent.attrs.id),frame=mapped(handle);
    const sources=frame.sourceMap!.filter(entry=>entry.blockId===id),sample=frame.layout!.pages[0].glyphs[0];
    for(const [index,entry] of sources.entries())frame.layout!.pages[0].glyphs.push({...sample,blockId:id,text:'末',x:70+index*12,y:500,baselineX:70+index*12,baselineY:510,
      source:{file:entry.file,start:entry.start,end:entry.end,kind:'text'}});
    frame.mappings.push({'zufe-editor':id,role:'start',page:1,x:70,y:500},{'zufe-editor':id,role:'end',page:1,x:70,y:522});
    handle.setCompilation(frame);
    handle.editor.commands.setTextSelection(frame.sourceMap!.find(entry=>entry.blockId==='a')!.from);handle.focus();
    container.querySelector('.zufe-page-input')!.dispatchEvent(new KeyboardEvent('keydown',{key:'End',ctrlKey:true,cancelable:true}));
    expect(handle.editor.state.selection.$head.parent.attrs.id).toBe(id);
    expect(root.scrollTop).toBeCloseTo((500+12)*4/3-200+12);
  });
});

describe('real block drag transactions', () => {
  it('shows no insertion guide for the current logical boundary or distant page whitespace',()=>{
    const {handle,container}=mount();handle.setCompilation(mapped(handle));
    const source=container.querySelector('[data-block-id="b"].zufe-block-grip')!;
    vi.spyOn(document,'elementFromPoint').mockReturnValue(hit(container,'a'));
    source.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerId:9,button:0,clientX:65,clientY:300}));
    document.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:9,clientX:100,clientY:174*4/3}));
    expect(container.querySelector<HTMLElement>('.zufe-page-drop')?.hidden ?? true).toBe(true);
    document.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:9,clientX:100,clientY:600}));
    expect(container.querySelector<HTMLElement>('.zufe-page-drop')?.hidden ?? true).toBe(true);
    document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:9,clientX:100,clientY:600}));
    expect(handle.getProject().sections[2].content.content!.map(node=>node.attrs!.id)).toEqual(['a','b']);
  });
  it('extends a captured text selection into the block currently under the pointer', () => {
    const { handle, container } = mount(); const frame = mapped(handle); handle.setCompilation(frame);
    const source = frame.sourceMap!.filter(entry => entry.blockId === 'a');
    const target = frame.sourceMap!.filter(entry => entry.blockId === 'b');
    const start = hit(container, 'a'), end = hit(container, 'b');
    start.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 7, button: 0, clientX: 71 * 4 / 3, clientY: 145 * 4 / 3 }));
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(end);
    // Pointer capture retains the initial event target despite crossing blocks.
    start.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 7, clientX: 83 * 4 / 3, clientY: 245 * 4 / 3 }));
    start.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7 }));
    expect(handle.editor.state.selection.anchor).toBe(source[0].from);
    expect(handle.editor.state.selection.head).toBe(target[4].from);
  });

  it('cancels a drag with Escape and ignores the synthetic click after a completed drop', () => {
    const { handle, container } = mount(); handle.setCompilation(mapped(handle));
    const grip = container.querySelector('[data-block-id="a"].zufe-block-grip')!;
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(hit(container, 'b'));
    const down = () => grip.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 9, button: 0, clientX: 65, clientY: 190 }));
    const move = (type: string) => document.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 9, clientX: 100, clientY: 263 * 4 / 3 }));
    down(); move('pointermove');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })); move('pointerup');
    expect(handle.getProject().sections[2].content.content!.map(node => node.attrs!.id)).toEqual(['a', 'b']);
    expect(container.querySelector<HTMLElement>('.zufe-page-drop')!.hidden).toBe(true);
    down(); move('pointermove'); move('pointerup');
    expect(handle.getProject().sections[2].content.content!.map(node => node.attrs!.id)).toEqual(['b', 'a']);
    const source = generateMappedProject(handle.getProject()).sourceMap.filter(entry => entry.blockId === 'a');
    handle.editor.commands.setTextSelection(source.at(-1)!.to);
    const head = handle.editor.state.selection.head;
    grip.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(handle.editor.state.selection.head).toBe(head);
  });

  it('moves using pointer capture without depending on native HTML drag events', () => {
    const { handle, container } = mount(); handle.setCompilation(mapped(handle));
    const target = hit(container, 'b');
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(target);
    container.querySelector('[data-block-id="a"].zufe-block-grip')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 9, button: 0, clientX: 65, clientY: 190 }));
    for (const type of ['pointermove', 'pointerup']) document.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 9, clientX: 100, clientY: 263 * 4 / 3 }));
    expect(handle.getProject().sections[2].content.content!.map(node => node.attrs!.id)).toEqual(['b', 'a']);
    expect(handle.dispatch({ type: 'undo' })).toBe(true);
    expect(handle.getProject().sections[2].content.content!.map(node => node.attrs!.id)).toEqual(['a', 'b']);
  });

  it('drops a captured pointer onto a chapter in the sidebar', () => {
    const { handle, container } = mount();
    handle.dispatch({ type: 'addSection', kind: 'body', title: '目标章节' });
    const section = handle.getProject().sections.find(item => item.title === '目标章节')!;
    handle.setCompilation(mapped(handle));
    const target = document.createElement('div'); target.dataset.zufeSectionDrop = section.id; document.body.append(target);
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(target);
    container.querySelector('[data-block-id="a"].zufe-block-grip')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 9, button: 0, clientX: 65, clientY: 190 }));
    document.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 9, clientX: 10, clientY: 90 }));
    expect(target.classList.contains('zufe-section-drop-active')).toBe(true);
    document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 9, clientX: 10, clientY: 90 }));
    expect(handle.getProject().sections.find(item => item.id === section.id)!.content.content!.at(-1)!.attrs!.id).toBe('a');
    expect(target.classList.contains('zufe-section-drop-active')).toBe(false);
  });

  it('drops below another block and restores order on undo', () => {
    const { handle, container, onError } = mount(); handle.setCompilation(mapped(handle));
    const data = new DataTransfer();
    const drag = (type: string, y = 0) => {
      const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 100, clientY: y });
      Object.defineProperty(event, 'dataTransfer', { value: data }); return event;
    };
    container.querySelector('[data-block-id="a"].zufe-block-grip')!.dispatchEvent(drag('dragstart'));
    const target = hit(container, 'b');
    target.dispatchEvent(drag('dragover', 263 * 4 / 3));
    target.dispatchEvent(drag('drop', 263 * 4 / 3));
    expect(handle.getProject().sections[2].content.content!.map(node => node.attrs!.id)).toEqual(['b', 'a']);
    expect(handle.dispatch({ type: 'undo' })).toBe(true);
    expect(handle.getProject().sections[2].content.content!.map(node => node.attrs!.id)).toEqual(['a', 'b']);
    expect(onError).not.toHaveBeenCalled();
  });

  it('moves a block across chapters by stable identity, preserving references and fixed sections', () => {
    const { handle, onError } = mount(); const fixed = handle.getProject().sections.filter(section => section.kind !== 'body').map(section => section.id);
    handle.dispatch({ type: 'addSection', kind: 'body', title: '编辑机制验证' });
    const target = handle.getProject().sections.find(section => section.title === '编辑机制验证')!;
    expect(handle.dispatch({ type: 'moveBlockToSection', id: 'a', sectionId: target.id })).toBe(true);
    expect(handle.getProject().sections.find(section => section.id === target.id)!.content.content!.at(-1)!.attrs!.id).toBe('a');
    expect(handle.getProject().sections[2].content.content!.map(node => node.attrs!.id)).toEqual(['b']);
    expect(handle.getProject().sections.filter(section => section.kind !== 'body').map(section => section.id)).toEqual(fixed);
    expect(onError).not.toHaveBeenCalled();
  });
});
