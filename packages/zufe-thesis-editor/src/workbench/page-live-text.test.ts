// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { LivePageText } from './page-live-text';
import type { PageGlyph } from './page-geometry';
import type { GlyphLayout } from './layout-types';

const schema = new Schema({ nodes: { doc: { content:'paragraph+' }, paragraph:{content:'text*',attrs:{id:{default:'block'}}},text:{} } });
function fixture(text='甲乙丙',x=94) {
  const state=EditorState.create({schema,doc:schema.node('doc',null,[schema.node('paragraph',{id:'block'},text ? schema.text(text) : undefined)])});
  const page=document.createElement('div');
  page.innerHTML=`<div class="zufe-paper-render"><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 595.275590551 841.89"><g transform="matrix(1 0 0 -1 ${x} 110)">${[...text].map((_,i)=>`<use href="#g${i}" x="${i*12}" y="0"/>`).join('')}</g><defs>${[...text].map((_,i)=>`<symbol id="g${i}"><path d="M 0 0h 10v 10z"/></symbol>`).join('')}</defs></svg></div>`;
  document.body.append(page);
  const glyphs: PageGlyph[]=[...text].map((value,i)=>({text:value,blockId:'block',page:1,from:i+1,to:i+2,font:0,fontSize:12,x:x+i*12,y:100,width:12,height:12,baselineX:x+i*12,baselineY:110,advanceX:12,advanceY:0,source:null}));
  const layout:GlyphLayout={version:1,units:'pt',fonts:[{id:0,family:'SimSun',style:'normal',weight:400,stretch:1000,index:0}],anchors:[],pages:[{number:1,width:595.275590551,height:841.89,glyphs}]};
  const live=new LivePageText(); live.prepare([page],layout,glyphs);
  return {state,page,glyphs,live,layout};
}
afterEach(()=>document.body.replaceChildren());

describe('synchronous native SVG text projection',()=>{
  it('shows appended text and advances its hit geometry before any compile result',()=>{
    const {state,page,glyphs,live}=fixture();
    const original=page.querySelector('svg > g'),originalMarkup=original!.outerHTML;
    const result=live.apply(state.tr.insertText('甲',4),glyphs,null,1)!;
    expect(result).not.toBeNull();
    expect(result.caret).toMatchObject({x:142,y:100,position:5});
    expect(result.glyphs.at(-1)).toMatchObject({text:'甲',from:4,to:5,x:130,baselineY:110});
    expect(page.querySelector('[data-live-text] use')).not.toBeNull();
    expect(original!.outerHTML).toBe(originalMarkup);
    expect(live.active).toBe(true);
  });

  it('replaces text in the last line while preserving original glyph outlines',()=>{
    const {state,page,glyphs,live}=fixture();
    const uses=[...page.querySelectorAll<SVGElement>('svg > g > use')];
    const result=live.apply(state.tr.insertText('甲甲',2,3),glyphs,null,1)!;
    expect(uses[1].style.visibility).toBe('hidden');
    expect(uses[2].getAttribute('transform')).toBe('translate(12 0)');
    expect(result.glyphs.find(glyph=>glyph.text==='丙')).toMatchObject({from:4,to:5,x:130});
    expect(result.caret.position).toBe(4);
    live.clear();
    expect(page.querySelector('[data-live-text]')).toBeNull();
    expect(uses[1].style.visibility).toBe(''); expect(uses[2].hasAttribute('transform')).toBe(false);
  });

  it('supports backspace and another edit without waiting for the compiler',()=>{
    const {state,page,glyphs,live}=fixture();
    const insert=state.tr.insertText('甲',4);
    const first=live.apply(insert,glyphs,null,1)!;
    const after=state.apply(insert);
    const second=live.apply(after.tr.delete(3,5),first.glyphs,null,2)!;
    expect(second.glyphs.map(glyph=>glyph.text).join('')).toBe('甲乙');
    expect(second.caret).toMatchObject({x:118,position:3});
    expect(page.querySelector<SVGElement>('[data-live-text]')!.style.visibility).toBe('hidden');
  });

  it('recalculates context-dependent Latin advances and caret geometry after insertion and backspace',()=>{
    const {state,page,glyphs,live,layout}=fixture('11');
    layout.fonts[0].family='Times New Roman';
    glyphs[0].advanceX=5.75; glyphs[0].width=5.75;
    glyphs[1].x=99.75; glyphs[1].baselineX=99.75; glyphs[1].advanceX=6; glyphs[1].width=6;
    page.querySelectorAll('svg > g > use')[1].setAttribute('x','5.75');
    live.prepare([page],layout,glyphs);
    // The native outline is reusable, but its old advance includes a different
    // neighbour. Supply an exact face metric with a quarter-point pair kern.
    vi.spyOn(live as unknown as {measure(text:string):number},'measure').mockImplementation(text=>text.length*6-(text.length-1)*.25);
    const insert=state.tr.insertText('1',3), first=live.apply(insert,glyphs,null,1)!;
    expect(first.glyphs.find(glyph=>glyph.from===2)?.advanceX).toBe(5.75);
    expect(first.glyphs.find(glyph=>glyph.from===3)?.x).toBe(105.5);
    expect(first.caret.x).toBe(111.5);
    const second=live.apply(state.apply(insert).tr.delete(3,4),first.glyphs,null,2)!;
    expect(second.glyphs.find(glyph=>glyph.from===2)?.advanceX).toBe(6);
    expect(second.caret.x).toBe(105.75);
  });

  it('does not guess wrapping or structural edits and resets at the next native frame',()=>{
    const {state,page,glyphs,live,layout}=fixture('甲乙丙',480);
    const original=page.innerHTML;
    expect(live.apply(state.tr.insertText('甲',4),glyphs,null,1)).toBeNull();
    expect(page.innerHTML).toBe(original);
    const normal=fixture();
    const result=normal.live.apply(normal.state.tr.insertText('甲',4),normal.glyphs,null,1)!;
    normal.live.invalidate();
    expect(normal.live.apply(normal.state.tr.insertText(' ',4),result.glyphs,null,2)).toBeNull();
    normal.live.prepare([normal.page],normal.layout,normal.glyphs);
    expect(normal.page.querySelector('[data-live-text]')).toBeNull();
    expect(normal.live.active).toBe(false);
    live.prepare([page],layout,glyphs);
  });

  it('does not project a change in an earlier justified line',()=>{
    const {state,page,glyphs,live,layout}=fixture();
    glyphs[2].baselineY=132;glyphs[2].y=122;
    live.prepare([page],layout,glyphs);
    const original=page.innerHTML;
    expect(live.apply(state.tr.insertText('甲',2),glyphs,null,1)).toBeNull();
    expect(page.innerHTML).toBe(original);
  });
});
