import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import type { GlyphLayout } from './layout-types';
import { glyphCaret, type CaretPoint, type PageGlyph } from './page-geometry';
import { editorBlocks } from '../blockhandle';
import { positionParagraph, type ParagraphToken } from './page-paragraph-layout';

const SVG = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';
const CJK = /^[\p{Script=Han}，。；：、]$/u;
const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
type Matrix = readonly [number, number, number, number, number, number];
interface Instance { element: SVGElement; original: string | null; dx: number; dy?: number; inverse?: readonly [number,number,number,number] }
interface FontMetrics { height: number; baselineOffset: number }
interface GlyphShape extends FontMetrics { symbol: Element }
interface Font { id: number; family: string; style: string; weight: number }
interface PageBindings { uses: Map<string, SVGElement[]>; symbols: Map<string, Element>; groups:Map<SVGElement,SVGElement[]> }
export interface LiveAnchor { id:string;page:number;x:number;y:number;edge:string;height:number;fontSize:number;fontFamily:string;baselineOffset?:number }
export interface LiveTextChange { glyphs: PageGlyph[]; caret: CaretPoint; revision: number; anchors?:LiveAnchor[]; mode?:'line'|'paragraph' }

function fontKey(font: Font, size: number, text: string): string { return `${font.family}:${font.style}:${font.weight}:${size}:${text}`; }
function multiply(a: Matrix, b: Matrix): Matrix {
  return [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1], a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3], a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]];
}
function transforms(element: Element, cache: WeakMap<Element, Matrix>): Matrix {
  const known = cache.get(element); if (known) return known;
  let own: Matrix = [1,0,0,1,0,0];
  const raw = element.getAttribute('transform');
  if (raw) for (const match of raw.matchAll(/(matrix|translate|scale)\(([^)]+)\)/g)) {
    const values = match[2].trim().split(/[ ,]+/).map(Number);
    const next: Matrix = match[1] === 'matrix' && values.length === 6 ? values as unknown as Matrix
      : match[1] === 'translate' ? [1,0,0,1,values[0],values[1] ?? 0]
      : match[1] === 'scale' ? [values[0],0,0,values[1] ?? values[0],0,0] : [1,0,0,1,0,0];
    own = multiply(own, next);
  }
  const parent = element.parentElement;
  const result = parent && parent.namespaceURI === SVG ? multiply(transforms(parent, cache), own) : own;
  cache.set(element, result); return result;
}
function textOnly(node: PMNode): boolean { let valid = true; node.forEach(child => { if (!child.isText || child.marks.some(mark => !['bold', 'italic'].includes(mark.type.name))) valid = false; }); return valid; }
function usesTemplateParagraph(node:PMNode,doc:PMNode):boolean {
  if(!node.content.size)return true;
  // This is the exact prose.typ/finish branch, not a broader approximation.
  // Other scripts, punctuation and emph are deliberately native paragraphs.
  if(!/\p{Script=Han}/u.test(node.textContent) || /[^\p{Script=Han}，。；：、\x00-\x7f]/u.test(node.textContent))return false;
  let valid=true;
  node.forEach(child=>{
    if(child.isText){if(child.marks.some(mark=>mark.type.name!=='bold'))valid=false;}
    else if(child.type.name!=='reference' || !(doc.attrs.bibliography ?? []).some((entry:{id:string})=>entry.id===child.attrs.target))valid=false;
  });return valid;
}

/** Synchronous edits reuse compiler glyphs and the template's paragraph layout.
 * Same-line edits have a small fast path; paragraph reflow handles wrapping,
 * replacement and split/join, moving following native SVG rows with their
 * hit geometry. Unsupported font/layout cases retain the native path. */
export class LivePageText {
  private instances = new Map<number, Instance>();
  private shapes = new Map<string, GlyphShape>();
  private fontMetrics = new Map<string, FontMetrics>();
  private inserted: SVGElement[] = [];
  private hidden = new Set<SVGElement>();
  private fonts: Font[] = [];
  private pages: HTMLElement[] = [];
  private svgPages: (SVGSVGElement|null)[] = [];
  private serial = 0;
  private valid = true;
  private changed = false;
  private reflowActive = false;
  private extras = new Map<string,Instance[]>();
  private rowGroups:{instance:Instance;members:SVGElement[];page:number}[]=[];
  private context: CanvasRenderingContext2D | null | undefined;
  private measurements = new Map<string,number>();
  private loadedFaces:FontFace[]=[];
  private pageBindings = new WeakMap<SVGSVGElement, PageBindings>();
  private instanceMatrices = new WeakMap<Element,Matrix>();
  get active(): boolean { return this.changed; }

  clear(): void {
    for (const { element, original, dx, dy } of [...this.rowGroups.map(group=>group.instance),...this.instances.values(),...Array.from(this.extras.values()).flat()]) {
      if (!dx && !dy) continue;
      if (original === null) element.removeAttribute('transform'); else element.setAttribute('transform', original);
    }
    for (const element of this.hidden) element.style.removeProperty('visibility');
    for (const element of this.inserted) element.remove();
    this.instances.clear(); this.extras.clear();this.rowGroups=[]; this.inserted = []; this.hidden.clear(); this.valid = true; this.changed = false; this.reflowActive=false;
  }
  invalidate(): void { this.valid = false; }
  prepare(pages: HTMLElement[], layout: GlyphLayout | undefined, glyphs: PageGlyph[], anchors:LiveAnchor[]=[]): void {
    this.clear(); this.pages = pages; this.fonts = layout?.fonts ?? [];
    const faces=document.fonts ? [...document.fonts].filter(face=>face.family.replace(/^['"]|['"]$/g,'').startsWith('ZUFE ')) : [];
    if(faces.length!==this.loadedFaces.length || faces.some(face=>!this.loadedFaces.includes(face))){
      this.shapes.clear();this.fontMetrics.clear();this.measurements.clear();this.loadedFaces=faces;
    }
    this.svgPages=pages.map(page=>page.querySelector<SVGSVGElement>('.zufe-paper-render > svg'));
    if (!layout) return;
    // SVG DOM identity survives a native result when that page is unchanged.
    // Cache its coordinate index and resolve symbols once, not once per glyph.
    const bindings = this.svgPages.map(svg => {
      if (!svg) return null;
      let cached = this.pageBindings.get(svg);
      if (!cached) {
        cached = { uses:new Map(), symbols:new Map(),groups:new Map() };
        const matrices = new WeakMap<Element, Matrix>();
        for (const symbol of svg.querySelectorAll('defs [id]')) cached.symbols.set(symbol.id,symbol);
        for (const use of svg.querySelectorAll<SVGElement>('use')) {
          if (use.closest('defs')) continue;
          const matrix = transforms(use, matrices), x = Number(use.getAttribute('x') ?? 0), y = Number(use.getAttribute('y') ?? 0);
          // Upright text is the normal paragraph path; rotated/transformed
          // content keeps the compiler-only route.
          if (Math.abs(matrix[0]-1) > .001 || Math.abs(matrix[1]) > .001 || Math.abs(matrix[2]) > .001 || Math.abs(matrix[3]+1) > .001) continue;
          const key = `${Math.round((matrix[0]*x+matrix[2]*y+matrix[4])*100)}:${Math.round((matrix[1]*x+matrix[3]*y+matrix[5])*100)}`;
          const list = cached.uses.get(key) ?? []; list.push(use); cached.uses.set(key,list);
        }
        for(const child of [...svg.children])if(child.localName==='g')cached.groups.set(child as SVGElement,[...child.querySelectorAll<SVGElement>('use,image,path,rect,line')].filter(element=>!element.closest('defs,clipPath')));
        this.pageBindings.set(svg,cached);
      }
      return { ...cached, consumed:new Map<string,number>() };
    });
    const fonts = new Map(this.fonts.map(font => [font.id,font]));
    for (const glyph of glyphs) {
      const binding = bindings[glyph.page-1]; if (!binding) continue;
      const key = `${Math.round(glyph.baselineX*100)}:${Math.round(glyph.baselineY*100)}`;
      const consumed = binding.consumed.get(key) ?? 0, element = binding.uses.get(key)?.[consumed];
      if (!element) continue;
      binding.consumed.set(key,consumed+1);
      glyph.paintId = ++this.serial;
      this.instances.set(glyph.paintId, this.instance(element));
      const font = fonts.get(glyph.font);
      const shapeKey = font && fontKey(font,glyph.fontSize,glyph.text);
      if (font) this.fontMetrics.set(fontKey(font,glyph.fontSize,''), { height:glyph.height,baselineOffset:glyph.baselineY-glyph.y });
      if (!shapeKey || this.shapes.has(shapeKey)) continue;
      const href = element.getAttributeNS(XLINK,'href') ?? element.getAttribute('href');
      const symbol = href?.startsWith('#') ? binding.symbols.get(href.slice(1)) : null;
      if (symbol && [...segments.segment(glyph.text)].length === 1) this.shapes.set(shapeKey, { symbol: symbol.cloneNode(true) as Element, height:glyph.height, baselineOffset:glyph.baselineY-glyph.y });
    }
    const bound=new Set([...this.instances.values()].map(instance=>instance.element));
    for(const [page,binding] of bindings.entries())if(binding)for(const [element,members] of binding.groups)if(members.length>1 && members.every(member=>bound.has(member)))this.rowGroups.push({instance:this.instance(element),members,page:page+1});
    for (const [index,page] of pages.entries()) for (const element of page.querySelectorAll<SVGGraphicsElement>('.zufe-paper-render svg image,.zufe-paper-render svg path,.zufe-paper-render svg line,.zufe-paper-render svg rect')) {
      if (element.closest('defs,clipPath') || !element.getBBox) continue;
      const matrix=transforms(element,new WeakMap()); let box:DOMRect;
      try { box=element.getBBox(); } catch { continue; }
      const y=matrix[1]*box.x+matrix[3]*box.y+matrix[5], x=matrix[0]*box.x+matrix[2]*box.y+matrix[4];
      const start=anchors.find(anchor=>anchor.page===index+1 && anchor.edge==='start' && !anchor.id.startsWith('field:') && y>=anchor.y-1 && x>=anchor.x-1
        && anchors.some(end=>end.id===anchor.id && end.edge==='end' && (end.page>index+1 || end.page===index+1 && y<=end.y+1)));
      if (start) {const list=this.extras.get(start.id) ?? [];list.push(this.instance(element));this.extras.set(start.id,list);}
    }
  }
  private instance(element: SVGElement): Instance {
    const parent=element.parentElement, matrix=parent ? transforms(parent,this.instanceMatrices) : [1,0,0,1,0,0];
    const determinant=matrix[0]*matrix[3]-matrix[1]*matrix[2];
    return {element,original:element.getAttribute('transform'),dx:0,dy:0,inverse:[matrix[3]/determinant,-matrix[1]/determinant,-matrix[2]/determinant,matrix[0]/determinant]};
  }
  private shift(instance: Instance, dx:number, dy:number): void {
    if(Math.abs(dx)<.000001 && Math.abs(dy)<.000001)return;
    instance.dx+=dx; instance.dy=(instance.dy ?? 0)+dy;
    const [a,b,c,d]=instance.inverse ?? [1,0,0,1];
    instance.element.setAttribute('transform',`translate(${a*instance.dx+c*instance.dy} ${b*instance.dx+d*instance.dy}) ${instance.original ?? ''}`.trim());
  }
  private pageSvg(page:number): SVGSVGElement | null {
    while (page>this.pages.length) {
      const previous=this.pages.at(-1); if (!previous?.parentElement) return null;
      const paper=document.createElement('div');paper.className='zufe-paper';paper.dataset.page=String(this.pages.length+1);paper.style.cssText=previous.style.cssText;
      const render=document.createElement('div');render.className='zufe-paper-render';render.setAttribute('aria-hidden','true');
      const svg=document.createElementNS(SVG,'svg');svg.setAttribute('viewBox',this.svgPages.at(-1)?.getAttribute('viewBox') ?? '0 0 595.28 841.89');render.append(svg);paper.append(render);previous.parentElement.append(paper);this.pages.push(paper);this.svgPages.push(svg);
    }
    return this.svgPages[page-1] ?? null;
  }
  private relocate(instance:Instance,dx:number,dy:number,page:number):void {
    const target=this.pageSvg(page);if(!target)return;
    if(instance.element.ownerSVGElement===target){this.shift(instance,dx,dy);return;}
    const matrix=transforms(instance.element,new WeakMap()),clone=instance.element.cloneNode(true) as SVGElement;
    instance.element.style.visibility='hidden';this.hidden.add(instance.element);clone.style.removeProperty('visibility');
    clone.setAttribute('transform',`matrix(${matrix[0]} ${matrix[1]} ${matrix[2]} ${matrix[3]} ${matrix[4]+dx} ${matrix[5]+dy})`);
    target.append(clone);this.inserted.push(clone);Object.assign(instance,this.instance(clone));
  }
  private draw(glyph:PageGlyph,font:Font,value=glyph.text,bold=false):Instance | null {
    const svg=this.pageSvg(glyph.page);if(!svg)return null;
    const group=document.createElementNS(SVG,'g'),shape=this.shapes.get(fontKey(font,glyph.fontSize,value));
    if(shape){
      const symbol=shape.symbol.cloneNode(true) as Element,id=`zufe-live-${++this.serial}`;symbol.setAttribute('id',id);
      const defs=document.createElementNS(SVG,'defs');defs.append(symbol);group.append(defs);
      const use=document.createElementNS(SVG,'use');use.setAttributeNS(XLINK,'href',`#${id}`);use.setAttribute('fill','#000');
      if(bold && CJK.test(value)){use.setAttribute('stroke','#000');use.setAttribute('stroke-width',String(Math.round(.04015*glyph.fontSize*65536)/65536));}
      group.setAttribute('transform',`matrix(1 0 0 -1 ${glyph.baselineX} ${glyph.baselineY})`);group.append(use);
    }else{
      const text=document.createElementNS(SVG,'text');text.setAttribute('x',String(glyph.baselineX));text.setAttribute('y',String(glyph.baselineY));text.setAttribute('fill','#000');
      text.setAttribute('font-size',String(glyph.fontSize));text.setAttribute('font-weight',String(font.weight));text.setAttribute('font-style',font.style==='italic'?'italic':'normal');text.style.fontFamily=`'ZUFE ${font.family}'`;text.style.fontKerning='normal';text.textContent=value;
      if(bold && CJK.test(value)){text.setAttribute('stroke','#000');text.setAttribute('stroke-width',String(Math.round(.04015*glyph.fontSize*65536)/65536));}group.append(text);
    }
    group.dataset.liveText='true';svg.append(group);this.inserted.push(group);return this.instance(group);
  }
  /** Reflow the entire changed paragraph range, including split/join/paste.
   * The native template's line breaker determines rows; all following visuals
   * retain their original outlines and move together with their hit geometry. */
  reflow(transaction:Transaction,glyphs:PageGlyph[],empty:CaretPoint|null,revision:number,doc:PMNode,anchors:LiveAnchor[]):LiveTextChange|null {
    if(!this.valid)return null;
    const before=editorBlocks(transaction.before),after=editorBlocks(doc);
    let first=0;while(first<before.length && first<after.length && before[first].node.eq(after[first].node))first++;
    let oldEnd=before.length,newEnd=after.length;
    while(oldEnd>first && newEnd>first && before[oldEnd-1].node.eq(after[newEnd-1].node)){oldEnd--;newEnd--;}
    // Enter at a paragraph end inserts a new sibling without changing the old
    // paragraph. Include that preceding paragraph as the layout origin.
    if(oldEnd===first || newEnd===first){
      if(first>0 && before[first-1]?.node.type.name==='paragraph' && after[first-1]?.node.type.name==='paragraph'
        && (before[first]?.parentPos===before[first-1].parentPos || after[first]?.parentPos===after[first-1].parentPos))first--;
      else if(before[oldEnd]?.node.type.name==='paragraph' && after[newEnd]?.node.type.name==='paragraph'){oldEnd++;newEnd++;}
    }
    const oldBlocks=before.slice(first,oldEnd),newBlocks=after.slice(first,newEnd);
    if(!oldBlocks.length || !newBlocks.length || [...oldBlocks,...newBlocks].some(block=>block.node.type.name!=='paragraph')
      || oldBlocks.some(block=>block.parentPos!==oldBlocks[0].parentPos) || newBlocks.some(block=>block.parentPos!==newBlocks[0].parentPos))return null;
    if(oldBlocks.some(block=>!usesTemplateParagraph(block.node,transaction.before)) || newBlocks.some(block=>!usesTemplateParagraph(block.node,doc)))return null;
    const oldIds=new Set(oldBlocks.map(block=>String(block.node.attrs.id))),oldGlyphs=glyphs.filter(g=>oldIds.has(g.blockId)).sort((a,b)=>a.from-b.from);
    const startAnchor=anchors.find(point=>point.id===oldBlocks[0].node.attrs.id && point.edge==='start');
    const firstBlockGlyphs=oldGlyphs.filter(g=>g.blockId===oldBlocks[0].node.attrs.id),firstGlyph=firstBlockGlyphs[0];
    const firstCaret=anchors.find(a=>a.id===oldBlocks[0].node.attrs.id && a.edge==='caret') ?? empty;
    const ordinary=firstBlockGlyphs.find(g=>g.page===firstGlyph?.page && g.fontSize>=12);
    const origin=ordinary ? {page:ordinary.page,baseline:ordinary.baselineY} : firstGlyph && startAnchor ? {page:startAnchor.page,baseline:startAnchor.y+startAnchor.fontSize} : firstGlyph ? {page:firstGlyph.page,baseline:firstGlyph.baselineY} : firstCaret ? {page:firstCaret.page,baseline:firstCaret.y+(firstCaret.baselineOffset ?? firstCaret.height)} : startAnchor ? {page:startAnchor.page,baseline:startAnchor.y+startAnchor.fontSize} : null;
    if(!origin)return null;
    const size=oldGlyphs.find(g=>CJK.test(g.text))?.fontSize ?? (firstGlyph && firstGlyph.fontSize>=12 ? firstGlyph.fontSize : empty?.fontSize && empty.fontSize>=12 ? empty.fontSize : 12);
    const family=this.fonts.find(font=>font.id===oldGlyphs.find(g=>CJK.test(g.text))?.font)?.family ?? empty?.fontFamily ?? 'SimSun';
    const margin=startAnchor?.x ?? 70.866141732,width=160*72/25.4,lineHeight=22.032,pageTop=35*72/25.4+8+size,pageBottom=841.88976378-(25*72/25.4-13);
    const pageAt=(page:number,baseline:number):{page:number;baseline:number}=>{
      while(baseline>pageBottom){baseline=pageTop+Math.max(0,Math.ceil((baseline-pageBottom)/lineHeight)-1)*lineHeight;page++;}
      while(baseline<pageTop-.01 && page>origin.page){const previousTop=page-1===origin.page ? origin.baseline : pageTop;baseline=previousTop+Math.floor((pageBottom-previousTop)/lineHeight)*lineHeight+(baseline-pageTop+lineHeight);page--;}
      return{page,baseline};};
    type Token=ParagraphToken&{from:number;to:number;font:Font;metrics:FontMetrics;old?:PageGlyph[];oldBaseline?:number;offsets?:{text:string;from:number;to:number;x:number;width:number;font:Font;metrics:FontMetrics}[]};
    const mapped=glyphs.flatMap(g=>{const from=transaction.mapping.mapResult(g.from,1),to=transaction.mapping.mapResult(g.to,-1);return to.pos>from.pos ? [{...g,from:from.pos,to:to.pos}] : [];});
    const replacements:PageGlyph[]=[],draws:{glyph:PageGlyph;font:Font;value:string;bold:boolean;ids:PageGlyph[]}[]=[],newAnchors:LiveAnchor[]=[];
    let cursor={...origin},newRows=0;
    for(const block of newBlocks){
      const tokens:Token[]=[];let failed=false;
      block.node.forEach((child,offset)=>{
        const from=block.pos+1+offset;
        if(!child.isText){
          const atom=mapped.filter(g=>g.from===from && g.to===from+child.nodeSize);if(!atom.length){failed=true;return;}
          const font=this.fonts.find(font=>font.id===atom[0].font);if(!font){failed=true;return;}
          const ordinary=oldGlyphs.filter(g=>g.page===atom[0].page && g.fontSize>=size-.1 && Math.abs(g.baselineY-atom[0].baselineY)<size*1.5).sort((a,b)=>Math.abs(a.baselineY-atom[0].baselineY)-Math.abs(b.baselineY-atom[0].baselineY))[0];
          if(!ordinary){failed=true;return;}
          const left=Math.min(...atom.map(g=>g.x)),right=Math.max(...atom.map(g=>g.x+g.width));
          tokens.push({value:child.textContent || '@',from,to:from+child.nodeSize,width:right-left,size,family:font.family,bold:false,latin:true,marker:true,font,metrics:{height:size,baselineOffset:size},old:atom,oldBaseline:ordinary.baselineY});return;
        }
        const bold=child.marks.some(mark=>mark.type.name==='bold'),italic=child.marks.some(mark=>mark.type.name==='italic');
        if(child.marks.some(mark=>!['bold','italic'].includes(mark.type.name))){failed=true;return;}
        for(const match of child.text!.matchAll(/[^\p{Script=Han}，。；：、\s]+|[\p{Script=Han}，。；：、]|\s+/gu)){
          const value=match[0],latin=!CJK.test(value),space=!value.trim();
          if(latin && !space && !/^[\x21-\x7e]+$/u.test(value)){failed=true;continue;}
          const selectedFont=this.fonts.find(font=>font.family===(latin?'Times New Roman':family) && (font.weight>=600)===(latin && bold) && (font.style==='italic')===italic) ?? (space ? this.fonts.find(font=>font.family===family) : undefined);
          const font=selectedFont;
          if(!font){failed=true;continue;}const metrics=this.fontMetrics.get(fontKey(font,size,''));if(!metrics){failed=true;continue;}
          const length=latin && !space ? this.measure(value,font,size) : space?0:size;
          if(length===null || (!space && !this.shapes.has(fontKey(font,size,value)) && !this.fontLoaded(font))){failed=true;continue;}
          const base=from+match.index!,offsets:Token['offsets']=[];
          if(latin && !space){for(const part of segments.segment(value)){const end=part.index+part.segment.length,prefix=this.measure(value.slice(0,end),font,size),single=this.measure(part.segment,font,size);if(prefix===null || single===null){failed=true;break;}offsets.push({text:part.segment,from:base+part.index,to:base+end,x:prefix-single,width:0,font,metrics});}offsets.forEach((item,index)=>{item.width=(offsets[index+1]?.x ?? length!)-item.x;});}
          tokens.push({value,from:base,to:base+value.length,width:length!,size,family:font.family,bold,latin,whitespace:space,font,metrics,offsets});
        }
      });
      if(failed)return null;
      const layout=positionParagraph(tokens,width,size,margin),id=String(block.node.attrs.id);if(!layout || !id)return null;newRows+=layout.rows;
      const blockStart={...cursor};
      for(const placed of layout.placed){
        const token=layout.tokens[placed.index] as Token,point=pageAt(blockStart.page,blockStart.baseline+placed.row*lineHeight);
        if(token.old){
          const left=Math.min(...token.old.map(g=>g.x)),base=token.oldBaseline!;
          for(const original of token.old){const font=this.fonts.find(font=>font.id===original.font)!;const glyph={...original,blockId:id,page:point.page,x:placed.x+original.x-left,baselineX:placed.x+original.baselineX-left,y:point.baseline+original.y-(Number.isFinite(base)?base:original.baselineY),baselineY:point.baseline+original.baselineY-(Number.isFinite(base)?base:original.baselineY),paintId:++this.serial};replacements.push(glyph);draws.push({glyph,font,value:glyph.text,bold:false,ids:[glyph]});}continue;
        }
        const offsets=token.offsets?.length ? token.offsets : [{text:token.value,from:token.from,to:token.to,x:0,width:token.width,font:token.font,metrics:token.metrics}],ids:PageGlyph[]=[];
        for(const offset of offsets){const glyph:PageGlyph={text:offset.text,blockId:id,page:point.page,from:offset.from,to:offset.to,font:offset.font.id,fontSize:size,x:placed.x+offset.x,y:point.baseline-offset.metrics.baselineOffset,width:offset.width,height:offset.metrics.height,baselineX:placed.x+offset.x,baselineY:point.baseline,advanceX:offset.width,advanceY:0,source:null,paintId:++this.serial};ids.push(glyph);replacements.push(glyph);}
        draws.push({glyph:ids[0],font:token.font,value:token.value,bold:token.bold,ids});
      }
      // Whitespace is a semantic cursor stop even when the template draws it
      // as spacing instead of a visible glyph.
      for(const token of tokens.filter(token=>token.whitespace)){
        const before=replacements.filter(g=>g.blockId===id && g.to<=token.from).at(-1),next=replacements.find(g=>g.blockId===id && g.from>=token.to);
        const basis=before ?? next;if(!basis)continue;
        const x=before ? before.baselineX+before.advanceX : next!.x,gap=next && next.page===basis.page && Math.abs(next.baselineY-basis.baselineY)<.75 ? Math.max(0,next.x-x) : 0;
        replacements.push({...basis,text:token.value,from:token.from,to:token.to,x,baselineX:x,width:gap,advanceX:gap,paintId:undefined});
      }
      const normal=this.fonts.find(font=>font.family===family && font.weight<600),metrics=normal && this.fontMetrics.get(fontKey(normal,size,''));
      const baselineOffset=metrics?.baselineOffset ?? (firstGlyph ? firstGlyph.baselineY-firstGlyph.y : firstCaret?.baselineOffset ?? size),height=metrics?.height ?? firstGlyph?.height ?? size;
      newAnchors.push({id,page:blockStart.page,x:margin,y:blockStart.baseline-size,edge:'start',height:size,fontSize:size,fontFamily:family});
      newAnchors.push({id,page:blockStart.page,x:margin+2*size,y:blockStart.baseline-baselineOffset,edge:'caret',height,fontSize:size,fontFamily:family,baselineOffset});
      const end=pageAt(blockStart.page,blockStart.baseline+(layout.rows-1)*lineHeight);
      newAnchors.push({id,page:end.page,x:margin,y:end.baseline+lineHeight-size,edge:'end',height:size,fontSize:size,fontFamily:family});
      cursor=pageAt(end.page,end.baseline+lineHeight);
    }
    const oldRows=oldBlocks.reduce((total,block)=>{const native=oldGlyphs.filter(g=>g.blockId===block.node.attrs.id && Math.abs(g.fontSize-size)<.1);return total+Math.max(1,new Set(native.map(g=>`${g.page}:${Math.round(g.baselineY*100)}`)).size);},0);
    const deltaY=(newRows-oldRows)*lineHeight;
    const following=new Set(after.slice(newEnd).filter(block=>block.parentPos===newBlocks[0].parentPos).map(block=>String(block.node.attrs.id)));
    // A table's rules, image and caption form one atomic resource. If changing
    // the preceding text would cross its page boundary, let native pagination
    // move the complete object; never split text and artwork across pages.
    if(deltaY)for(const block of after.filter(block=>following.has(String(block.node.attrs.id)) && ['resourceBlock','codeListing'].includes(block.node.type.name))){
      const start=anchors.find(a=>a.id===block.node.attrs.id && a.edge==='start'),end=anchors.find(a=>a.id===block.node.attrs.id && a.edge==='end');
      if(!start || !end || start.page!==end.page || start.y+deltaY<pageTop-size || end.y+deltaY>pageBottom)return null;
    }
    const shifted=new Map<number,{page:number;dy:number}>();
    const result=mapped.filter(g=>!oldIds.has(g.blockId)).map(g=>{if(!deltaY || !following.has(g.blockId))return g;const target=pageAt(g.page,g.baselineY+deltaY),dy=target.baseline-g.baselineY;if(g.paintId && (dy || target.page!==g.page))shifted.set(g.paintId,{page:target.page,dy});return{...g,page:target.page,y:g.y+dy,baselineY:target.baseline};});
    const reusable=new Map(mapped.filter(g=>oldIds.has(g.blockId) && g.paintId).map(g=>[`${g.from}:${g.text}`,g]));
    const inverseMapping=transaction.mapping.invert(),boldSpans:{from:number;to:number}[]=[];
    for(const block of oldBlocks)block.node.forEach((child,offset)=>{
      if(child.marks.some(mark=>mark.type.name==='bold'))boldSpans.push({from:block.pos+1+offset,to:block.pos+1+offset+child.nodeSize});
    });
    const reused=new Map<typeof draws[number],{instance:Instance;glyph:PageGlyph}>(),retained=new Set<SVGElement>();
    for(const drawing of draws){
      if(drawing.ids.length!==1 || drawing.bold)continue;
      const old=reusable.get(`${drawing.glyph.from}:${drawing.value}`),instance=old?.paintId && this.instances.get(old.paintId);
      if(!old || !instance || old.font!==drawing.font.id || old.fontSize!==drawing.glyph.fontSize || retained.has(instance.element))continue;
      const oldPosition=inverseMapping.map(old.from);
      if(boldSpans.some(span=>oldPosition>=span.from && oldPosition<span.to))continue;
      reused.set(drawing,{instance,glyph:old});retained.add(instance.element);
    }
    // All measurements and line breaking succeeded before touching visible DOM.
    const retired=new Set<SVGElement>();
    for(const glyph of oldGlyphs){const instance=glyph.paintId && this.instances.get(glyph.paintId);if(instance){
      if(retained.has(instance.element)){this.instances.delete(glyph.paintId!);continue;}
      if(instance.element.dataset.liveText){retired.add(instance.element);instance.element.remove();this.hidden.delete(instance.element);this.instances.delete(glyph.paintId!);}
      else{instance.element.style.visibility='hidden';this.hidden.add(instance.element);}
    }}
    if(retired.size)this.inserted=this.inserted.filter(element=>!retired.has(element));
    const targets=new Map<SVGElement,{instance:Instance;page:number;dy:number}>();for(const [id,target] of shifted){const instance=this.instances.get(id);if(instance)targets.set(instance.element,{instance,...target});}
    const moved=new Set<Instance>();
    if(targets.size)for(const group of this.rowGroups){
      const visible=group.members.filter(element=>!this.hidden.has(element)),target=visible.length ? targets.get(visible[0]) : undefined;
      if(!target || target.page!==group.page || !visible.every(element=>{const current=targets.get(element);return current?.page===target.page && Math.abs(current.dy-target.dy)<.000001;}))continue;
      this.shift(group.instance,0,target.dy);for(const element of visible)moved.add(targets.get(element)!.instance);
    }
    for(const target of targets.values())if(!moved.has(target.instance)){moved.add(target.instance);this.relocate(target.instance,0,target.dy,target.page);}
    if(deltaY)for(const id of following){const start=anchors.find(a=>a.id===id && a.edge==='start');if(!start)continue;const target=pageAt(start.page,start.y+size+deltaY);for(const instance of this.extras.get(id) ?? [])this.relocate(instance,0,target.baseline-size-start.y,target.page);}
    for(const drawing of draws){
      const reuse=reused.get(drawing);let instance:Instance|null;
      if(reuse){instance=reuse.instance;this.relocate(instance,drawing.glyph.baselineX-reuse.glyph.baselineX,drawing.glyph.baselineY-reuse.glyph.baselineY,drawing.glyph.page);if(this.hidden.delete(instance.element))instance.element.style.removeProperty('visibility');}
      else instance=this.draw(drawing.glyph,drawing.font,drawing.value,drawing.bold);
      if(instance)for(const glyph of drawing.ids)this.instances.set(glyph.paintId!,instance);
    }
    result.push(...replacements);
    const nextAnchors=anchors.filter(a=>!oldIds.has(a.id)).map(a=>{if(!deltaY || !following.has(a.id))return a;const target=pageAt(a.page,a.y+size+deltaY);return{...a,page:target.page,y:target.baseline-size};});nextAnchors.push(...newAnchors);
    const selected=after.find(block=>transaction.selection.head>block.pos && transaction.selection.head<block.pos+block.node.nodeSize),blank=newAnchors.find(a=>a.id===selected?.node.attrs.id && a.edge==='caret');
    const caret=glyphCaret(result,transaction.selection.head,1) ?? (blank ? {...blank,font:this.fonts.find(font=>font.family===blank.fontFamily)?.id ?? 0,position:transaction.selection.head} : empty);
    if(!caret)return null;this.changed=true;this.valid=true;this.reflowActive=true;
    return{glyphs:result,caret,revision,anchors:nextAnchors,mode:'paragraph'};
  }
  private fontLoaded(font: Font): boolean {
    // FontFaceSet.check also returns true for a missing family (fallback is
    // available). Require the actual compiler-selected face, never a fallback.
    return !!document.fonts && [...document.fonts].some(face => face.status === 'loaded'
      && face.family.replace(/^['"]|['"]$/g,'').toLowerCase() === `ZUFE ${font.family}`.toLowerCase()
      && (face.style === 'italic') === (font.style === 'italic')
      && (Number(face.weight) >= 600) === (font.weight >= 600));
  }
  private measure(text: string, font: Font, size: number): number | null {
    const key=fontKey(font,size,text),cached=this.measurements.get(key);if(cached!==undefined)return cached;
    if (this.context === undefined) {
      try { this.context = document.createElement('canvas').getContext('2d'); } catch { this.context = null; }
    }
    if (!this.context || !this.fontLoaded(font)) return null;
    const family = `'ZUFE ${font.family}'`;
    if (document.fonts && !document.fonts.check(`${size}px ${family}`)) return null;
    this.context.font = `${font.style === 'italic' ? 'italic' : 'normal'} ${font.weight} ${size}px ${family}`;
    this.context.fontKerning = 'normal';
    const width=this.context.measureText(text).width;this.measurements.set(key,width);return width;
  }
  apply(transaction: Transaction, glyphs: PageGlyph[], empty: CaretPoint | null, revision: number): LiveTextChange | null {
    if (!this.valid || this.reflowActive || transaction.steps.length !== 1) return null;
    const step = transaction.steps[0].toJSON() as {stepType:string;from:number;to:number;slice?:{content?:{type:string;text?:string;marks?:{type:string}[]}[]}};
    if (step.stepType !== 'replace' || step.slice?.content?.some(node => node.type !== 'text')) return null;
    const from = transaction.before.resolve(step.from), to = transaction.before.resolve(step.to);
    if (!from.sameParent(to) || from.parent.type.name !== 'paragraph' || !textOnly(from.parent.cut(from.parentOffset,to.parentOffset))) return null;
    const templateBefore=usesTemplateParagraph(from.parent,transaction.before),parentAfter=transaction.doc.resolve(transaction.mapping.map(step.from,1)).parent;
    if(templateBefore!==usesTemplateParagraph(parentAfter,transaction.doc))return null;
    if(!templateBefore && (/[^\x00-\x7f]/u.test(from.parent.textContent) || !textOnly(from.parent)))return null;
    // A superscript citation carries its own smaller font and raised baseline.
    // The next ordinary character must be shaped in the paragraph's font, not
    // inherit that atom's geometry while awaiting the compiler.
    if ((from.nodeBefore?.isAtom && !from.nodeBefore.isText) || (to.nodeAfter?.isAtom && !to.nodeAfter.isText)) return null;
    const blockId = String(from.parent.attrs.id ?? ''); if (!blockId) return null;
    const blockGlyphs = glyphs.filter(glyph => glyph.blockId === blockId).sort((a,b) => a.from-b.from);
    const last = blockGlyphs.at(-1);
    const lastRow = last ? blockGlyphs.filter(glyph => glyph.page === last.page && Math.abs(glyph.baselineY-last.baselineY)<.75) : [];
    if (lastRow.length && step.from < lastRow[0].from) return null;
    const caret = glyphCaret(blockGlyphs,step.from,1) ?? empty;
    if (!caret || (last && caret.page !== last.page)) return null;
    const removed = blockGlyphs.filter(glyph => glyph.from < step.to && glyph.to > step.from);
    if (removed.some(glyph => glyph.from < step.from || glyph.to > step.to || (!glyph.paintId && glyph.text.trim()))) return null;
    const suffix = lastRow.filter(glyph => glyph.from >= step.to);
    if (suffix.some(glyph => !glyph.paintId && glyph.text.trim())) return null;
    const insertedText = step.slice?.content?.map(node => node.text ?? '').join('') ?? '';
    // Whitespace and complex scripts change token spacing/line breaking in the
    // template. They are compiled normally rather than shown at a wrong x.
    if (/[\s\r\n]/u.test(insertedText) || [...segments.segment(insertedText)].some(part => !CJK.test(part.segment) && !/^[\x21-\x7e]$/u.test(part.segment))) return null;
    const markNames = step.slice?.content?.[0]?.marks?.map(mark => mark.type).sort() ?? [];
    if (markNames.some(mark => !['bold','italic'].includes(mark))
      || step.slice?.content?.some(node => (node.marks?.map(mark => mark.type).sort().join(',') ?? '') !== markNames.join(','))) return null;
    const weight = markNames.includes('bold') ? 700 : 400;
    const italic = markNames.includes('italic');
    const local = blockGlyphs.find(glyph => CJK.test(glyph.text));
    const baseFont = this.fonts.find(font => font.id === (local?.font ?? caret.font));
    const family = caret.fontFamily || (baseFont?.family !== 'Times New Roman' ? baseFont?.family : undefined) || (from.depth > 1 && from.node(1).attrs.kind === 'abstract-cn' ? 'KaiTi' : 'SimSun');
    const inherited = this.fonts.find(font => font.id === caret.font);
    const additions: PageGlyph[] = [];
    const drawings: { glyph: PageGlyph; font: Font; shape?: GlyphShape }[] = [];
    const previousGlyph = lastRow.filter(glyph => glyph.to <= step.from).at(-1);
    const previousFont = previousGlyph && this.fonts.find(font => font.id === previousGlyph.font);
    const previousAdvance = previousGlyph && !CJK.test(previousGlyph.text) && previousFont ? this.measure(previousGlyph.text,previousFont,previousGlyph.fontSize) : previousGlyph?.advanceX;
    if (previousGlyph && previousAdvance === null) return null;
    const previousUpdate = previousGlyph && { ...previousGlyph, advanceX:previousAdvance!, width:previousAdvance! };
    let prior = previousUpdate;
    let x = prior ? prior.baselineX+prior.advanceX : caret.x, offset = step.from;
    const spacing = (a: string,b: string) => a && CJK.test(a) !== CJK.test(b) && !/^[，。；：、]$/u.test(a) && !/^[，。；：、]$/u.test(b) ? caret.fontSize/4 : 0;
    const kernBefore = (value: string,font: Font,size: number): number => {
      if (!prior || prior.font !== font.id || CJK.test(prior.text) || CJK.test(value)) return 0;
      const pair=this.measure(prior.text+value,font,size), left=this.measure(prior.text,font,size), right=this.measure(value,font,size);
      const kern = pair !== null && left !== null && right !== null ? pair-left-right : 0;
      prior.advanceX += kern; prior.width += kern; return kern;
    };
    for (const part of segments.segment(insertedText)) {
      const value = part.segment;
      const cjk = CJK.test(value);
      const requestedFamily = cjk ? family : 'Times New Roman';
      const font = this.fonts.find(font => font.family === requestedFamily && (font.weight >= 600) === (weight >= 600) && (font.style === 'italic') === italic)
        ?? (inherited?.family === requestedFamily && (inherited.weight >= 600) === (weight >= 600) && (inherited.style === 'italic') === italic ? inherited : null);
      if (!font) return null;
      x += spacing(prior?.text ?? '',value) + kernBefore(value,font,caret.fontSize);
      const shape = this.shapes.get(fontKey(font,caret.fontSize,value));
      if (!shape && !this.fontLoaded(font)) return null;
      const advance = cjk ? caret.fontSize : this.measure(value,font,caret.fontSize);
      if (advance === null || !Number.isFinite(advance) || advance <= 0) return null;
      const metrics = shape ?? this.fontMetrics.get(fontKey(font,caret.fontSize,''));
      if (!metrics) return null;
      const { height, baselineOffset } = metrics;
      const baselineY = caret.y + (caret.baselineOffset ?? caret.height*.8);
      const glyph: PageGlyph = { page:caret.page, blockId, text:value, font:font.id, fontSize:caret.fontSize, from:offset, to:offset+value.length,
        x,y:baselineY-baselineOffset,width:advance,height,baselineX:x,baselineY,advanceX:advance,advanceY:0,source:null,paintId:++this.serial };
      additions.push(glyph); drawings.push({glyph,font,shape}); x += advance; offset += value.length; prior=glyph;
    }
    const after = glyphCaret(blockGlyphs,step.to,-1) ?? caret;
    const suffixFont = suffix.length && this.fonts.find(font => font.id === suffix[0].font);
    if (suffixFont) x += kernBefore(suffix[0].text,suffixFont,suffix[0].fontSize);
    const dx = suffix.length ? x+spacing(prior?.text ?? '',suffix[0].text)-suffix[0].baselineX : x-after.x;
    const right = suffix.length ? Math.max(...suffix.map(glyph => glyph.x+glyph.width))+dx : x;
    const margin = 70.866141732;
    const pageWidth = this.pages[caret.page-1]?.querySelector('svg')?.viewBox?.baseVal?.width || 595.275590551;
    if (right > pageWidth-margin-.25 || x < margin || suffix.some(glyph => glyph.y < caret.y-2 || Math.abs(glyph.baselineY-(caret.y+(caret.baselineOffset ?? caret.height*.8))) > .75)) return null;
    const svg = this.pages[caret.page-1]?.querySelector<SVGSVGElement>('.zufe-paper-render > svg'); if (!svg) return null;
    // Commit only after the complete projection has passed its geometry guards.
    for (const glyph of removed) {
      const instance = glyph.paintId ? this.instances.get(glyph.paintId) : null;
      if (instance) { instance.element.style.visibility='hidden'; this.hidden.add(instance.element); }
    }
    for (const glyph of suffix) {
      const instance = glyph.paintId ? this.instances.get(glyph.paintId) : null;
      if (instance) { instance.dx += dx; instance.element.setAttribute('transform', `${instance.original ?? ''} translate(${instance.dx} 0)`.trim()); }
    }
    for (const {glyph,font,shape} of drawings) {
      const group = document.createElementNS(SVG,'g');
      if (shape) {
        const symbol = shape.symbol.cloneNode(true) as Element;
        const id = `zufe-live-${glyph.paintId}`; symbol.setAttribute('id',id);
        const defs=document.createElementNS(SVG,'defs'); defs.append(symbol); group.append(defs);
        const use=document.createElementNS(SVG,'use'); use.setAttributeNS(XLINK,'href',`#${id}`); use.setAttribute('fill','#000');
        group.setAttribute('transform',`matrix(1 0 0 -1 ${glyph.x} ${glyph.baselineY})`); group.append(use);
      } else {
        const text=document.createElementNS(SVG,'text'); text.setAttribute('x',String(glyph.x)); text.setAttribute('y',String(glyph.baselineY)); text.setAttribute('fill','#000');
        text.setAttribute('font-size',String(glyph.fontSize)); text.setAttribute('font-weight',String(font.weight)); text.setAttribute('font-style',font.style==='italic'?'italic':'normal');
        text.style.fontFamily=`'ZUFE ${font.family}', '${font.family}', serif`; text.textContent=glyph.text; group.append(text);
      }
      group.dataset.liveText='true'; svg.append(group); this.inserted.push(group); this.instances.set(glyph.paintId!,{element:group,original:group.getAttribute('transform'),dx:0});
    }
    const result = glyphs.flatMap(glyph => {
      if (removed.includes(glyph)) return [];
      const mappedFrom = transaction.mapping.mapResult(glyph.from,1), mappedTo=transaction.mapping.mapResult(glyph.to,-1);
      if (mappedTo.pos<=mappedFrom.pos) return [];
      const shifted = suffix.includes(glyph) ? dx : 0;
      return [{...(glyph===previousGlyph ? previousUpdate! : glyph),from:mappedFrom.pos,to:mappedTo.pos,x:glyph.x+shifted,baselineX:glyph.baselineX+shifted}];
    });
    result.push(...additions); this.changed=true;
    return {glyphs:result,caret:glyphCaret(result,step.from+insertedText.length,1) ?? {...caret,x,position:step.from+insertedText.length},revision};
  }
}
