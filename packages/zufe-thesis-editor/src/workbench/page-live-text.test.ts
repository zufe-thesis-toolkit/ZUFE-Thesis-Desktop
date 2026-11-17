// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { LivePageText } from './page-live-text';
import type { PageGlyph } from './page-geometry';
import type { GlyphLayout } from './layout-types';

const schema = new Schema({ nodes: { doc: { content:'block+',attrs:{bibliography:{default:[]}} }, paragraph:{group:'block',content:'inline*',attrs:{id:{default:'block'}}},resourceBlock:{group:'block',atom:true,attrs:{id:{default:'resource'},resourceId:{default:'resource'}}},reference:{group:'inline',inline:true,atom:true,attrs:{target:{default:'bib'}}},text:{group:'inline'} }, marks:{bold:{}} });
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
  it('replaces a formerly bold outline while reusing regular neighbours at the mark boundaries',()=>{
    const {page,glyphs,live}=fixture();
    const state=EditorState.create({schema,doc:schema.node('doc',null,[schema.node('paragraph',{id:'block'},[
      schema.text('甲'),schema.text('乙',[schema.marks.bold.create()]),schema.text('丙'),
    ])])});
    const uses=[...page.querySelectorAll<SVGElement>('svg > g > use')];
    uses[1].setAttribute('stroke','#000');
    const transaction=state.tr.removeMark(2,3,schema.marks.bold);
    const result=live.reflow(transaction,glyphs,null,1,transaction.doc,[]);

    expect(result).not.toBeNull();
    expect(uses[1].style.visibility).toBe('hidden');
    expect(uses[0].style.visibility).toBe('');
    expect(uses[2].style.visibility).toBe('');
    expect(page.querySelectorAll('[data-live-text]')).toHaveLength(1);
    expect(page.querySelector('[data-live-text] use')?.hasAttribute('stroke')).toBe(false);
    expect(result!.glyphs.map(glyph=>glyph.text).join('')).toBe('甲乙丙');
  });

  it.each([false,true])('keeps a citation raised relative to its own physical line (cross page: %s)',crossPage=>{
    const prefix=crossPage ? '甲'.repeat(72) : '',tail=crossPage ? '甲'.repeat(8) : '甲乙';
    const children=[...prefix ? [schema.text(prefix)] : [],schema.node('reference',{target:'bib'}),schema.text(tail)];
    const state=EditorState.create({schema,doc:schema.node('doc',{bibliography:[{id:'bib'}]},[schema.node('paragraph',{id:'block'},children)])});
    const base=crossPage ? 740 : 110,pageTop=35*72/25.4+20;
    const glyphs:PageGlyph[]=[];let position=1;
    for(let index=0;index<prefix.length+1+tail.length;index++,position++){
      const citation=index===prefix.length,row=crossPage ? index<35 ? 0 : index<72 ? 1 : 2 : 0;
      const page=row===2 ? 2 : 1,baseline=(row===2 ? pageTop : base+row*22.032)-(citation ? 5 : 0),x=94+(index%35)*12;
      glyphs.push({text:citation?'1':index===prefix.length+tail.length?'乙':'甲',blockId:'block',page,from:position,to:position+1,font:citation?1:0,fontSize:citation?9:12,x,y:baseline-(citation?7:10),width:citation?5:12,height:citation?8:12,baselineX:x,baselineY:baseline,advanceX:citation?5:12,advanceY:0,source:null});
    }
    const pages=[1,2].map(number=>{const page=document.createElement('div');page.innerHTML=`<div class="zufe-paper-render"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 595.28 841.89">${glyphs.filter(g=>g.page===number).map((g,i)=>`<g transform="matrix(1 0 0 -1 ${g.x} ${g.baselineY})"><use href="#native-${number}-${i}"/></g>`).join('')}<defs>${glyphs.filter(g=>g.page===number).map((_,i)=>`<symbol id="native-${number}-${i}"><path d="M0 0h10v10z"/></symbol>`).join('')}</defs></svg></div>`;document.body.append(page);return page;});
    const layout:GlyphLayout={version:1,units:'pt',fonts:[{id:0,family:'SimSun',style:'normal',weight:400,stretch:1000,index:0},{id:1,family:'Times New Roman',style:'normal',weight:400,stretch:1000,index:0}],pages:[1,2].map(number=>({number,width:595.28,height:841.89,glyphs:glyphs.filter(g=>g.page===number)})),anchors:[]};
    const live=new LivePageText();live.prepare(pages,layout,glyphs);
    const tr=state.tr.insertText('甲',crossPage ? 1 : state.doc.firstChild!.nodeSize-1),result=live.reflow(tr,glyphs,null,1,tr.doc,[])!;
    expect(result).not.toBeNull();const citation=result.glyphs.find(g=>g.fontSize===9)!;
    const ordinary=result.glyphs.filter(g=>g.page===citation.page && g.fontSize===12).sort((a,b)=>Math.abs(a.baselineY-citation.baselineY)-Math.abs(b.baselineY-citation.baselineY))[0];
    expect(ordinary.baselineY-citation.baselineY).toBeCloseTo(5);
    expect(citation.page).toBe(crossPage ? 2 : 1);
  });
  it('does not revive invalid geometry until a current native frame is prepared',()=>{
    const {state,page,glyphs,live,layout}=fixture();const tr=state.tr.insertText('甲',2),original=page.innerHTML;
    live.invalidate();expect(live.reflow(tr,glyphs,null,1,tr.doc,[])).toBeNull();expect(page.innerHTML).toBe(original);
    live.prepare([page],layout,glyphs);expect(live.reflow(tr,glyphs,null,1,tr.doc,[])).not.toBeNull();
  });
  it.each([250,790])('keeps resource artwork and glyphs together before the page boundary at %spt',(bottom)=>{
    const {state,page,glyphs,layout}=fixture();
    const doc=schema.node('doc',null,[state.doc.firstChild!,schema.node('resourceBlock',{id:'resource',resourceId:'resource'})]);
    const before=EditorState.create({schema,doc}),tr=before.tr.split(2);tr.setNodeMarkup(tr.doc.firstChild!.nodeSize,undefined,{id:'new'});
    const svg=page.querySelector('svg')!;
    const rect=document.createElementNS('http://www.w3.org/2000/svg','rect');rect.setAttribute('x','70');rect.setAttribute('y','200');Object.defineProperty(rect,'getBBox',{value:()=>({x:70,y:200,width:60,height:bottom-200})});svg.append(rect);
    const group=document.createElementNS('http://www.w3.org/2000/svg','g');group.setAttribute('transform','matrix(1 0 0 -1 94 222)');group.innerHTML='<use href="#g0"/>';svg.append(group);
    glyphs.push({...glyphs[0],blockId:'resource',from:5,to:6,x:94,y:212,baselineX:94,baselineY:222});
    const anchors=[{id:'block',page:1,x:70.866,y:100,edge:'start',height:12,fontSize:12,fontFamily:'SimSun'},
      {id:'resource',page:1,x:70,y:200,edge:'start',height:12,fontSize:12,fontFamily:'SimSun'},
      {id:'resource',page:1,x:70,y:bottom,edge:'end',height:12,fontSize:12,fontFamily:'SimSun'}];
    const live=new LivePageText();live.prepare([page],layout,glyphs,anchors);const initial=page.innerHTML;
    const result=live.reflow(tr,glyphs,null,1,tr.doc,anchors);
    if(bottom===790){expect(result).toBeNull();expect(page.innerHTML).toBe(initial);return;}
    expect(result?.glyphs.find(glyph=>glyph.blockId==='resource')?.baselineY).toBeCloseTo(244.032);
    expect(Number(/translate\(0 ([^)]+)/.exec(rect.getAttribute('transform')!)![1])).toBeCloseTo(22.032);
    expect(Number(/translate\(0 ([^)]+)/.exec(group.querySelector('use')!.getAttribute('transform')!)![1])).toBeCloseTo(-22.032);
    live.clear();expect(rect.hasAttribute('transform')).toBe(false);expect(group.querySelector('use')?.hasAttribute('transform')).toBe(false);
  });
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
