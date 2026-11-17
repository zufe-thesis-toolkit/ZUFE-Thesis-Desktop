import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import type { GlyphLayout } from './layout-types';
import { glyphCaret, type CaretPoint, type PageGlyph } from './page-geometry';

const SVG = 'http://www.w3.org/2000/svg';
const XLINK = 'http://www.w3.org/1999/xlink';
const CJK = /^[\p{Script=Han}，。；：、]$/u;
const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
type Matrix = readonly [number, number, number, number, number, number];
interface Instance { element: SVGElement; original: string | null; dx: number }
interface FontMetrics { height: number; baselineOffset: number }
interface GlyphShape extends FontMetrics { symbol: Element }
interface Font { id: number; family: string; style: string; weight: number }
interface PageBindings { uses: Map<string, SVGElement[]>; symbols: Map<string, Element> }
export interface LiveTextChange { glyphs: PageGlyph[]; caret: CaretPoint; revision: number }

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

/** Synchronous last-line edits use the compiler's glyph outlines and baselines.
 * Existing content is never re-typeset by an HTML overlay. Unsupported edits
 * (wrapping, structural changes, inline objects) retain the current page until
 * the authoritative compiler result arrives instead of guessing its geometry. */
export class LivePageText {
  private instances = new Map<number, Instance>();
  private shapes = new Map<string, GlyphShape>();
  private fontMetrics = new Map<string, FontMetrics>();
  private inserted: SVGElement[] = [];
  private hidden = new Set<SVGElement>();
  private fonts: Font[] = [];
  private pages: HTMLElement[] = [];
  private serial = 0;
  private valid = true;
  private changed = false;
  private context: CanvasRenderingContext2D | null | undefined;
  private pageBindings = new WeakMap<SVGSVGElement, PageBindings>();
  get active(): boolean { return this.changed; }

  clear(): void {
    for (const { element, original, dx } of this.instances.values()) {
      if (!dx) continue;
      if (original === null) element.removeAttribute('transform'); else element.setAttribute('transform', original);
    }
    for (const element of this.hidden) element.style.removeProperty('visibility');
    for (const element of this.inserted) element.remove();
    this.instances.clear(); this.inserted = []; this.hidden.clear(); this.valid = true; this.changed = false;
  }
  invalidate(): void { this.valid = false; }
  prepare(pages: HTMLElement[], layout: GlyphLayout | undefined, glyphs: PageGlyph[]): void {
    this.clear(); this.pages = pages; this.fonts = layout?.fonts ?? [];
    if (!layout) return;
    // SVG DOM identity survives a native result when that page is unchanged.
    // Cache its coordinate index and resolve symbols once, not once per glyph.
    const bindings = pages.map(page => {
      const svg = page.querySelector<SVGSVGElement>('.zufe-paper-render > svg'); if (!svg) return null;
      let cached = this.pageBindings.get(svg);
      if (!cached) {
        cached = { uses:new Map(), symbols:new Map() };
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
      this.instances.set(glyph.paintId, { element, original: element.getAttribute('transform'), dx: 0 });
      const font = fonts.get(glyph.font);
      const shapeKey = font && fontKey(font,glyph.fontSize,glyph.text);
      if (font) this.fontMetrics.set(fontKey(font,glyph.fontSize,''), { height:glyph.height,baselineOffset:glyph.baselineY-glyph.y });
      if (!shapeKey || this.shapes.has(shapeKey)) continue;
      const href = element.getAttributeNS(XLINK,'href') ?? element.getAttribute('href');
      const symbol = href?.startsWith('#') ? binding.symbols.get(href.slice(1)) : null;
      if (symbol && [...segments.segment(glyph.text)].length === 1) this.shapes.set(shapeKey, { symbol: symbol.cloneNode(true) as Element, height:glyph.height, baselineOffset:glyph.baselineY-glyph.y });
    }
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
    if (this.context === undefined) {
      try { this.context = document.createElement('canvas').getContext('2d'); } catch { this.context = null; }
    }
    if (!this.context || !this.fontLoaded(font)) return null;
    const family = `'ZUFE ${font.family}'`;
    if (document.fonts && !document.fonts.check(`${size}px ${family}`)) return null;
    this.context.font = `${font.style === 'italic' ? 'italic' : 'normal'} ${font.weight} ${size}px ${family}`;
    this.context.fontKerning = 'normal';
    return this.context.measureText(text).width;
  }
  apply(transaction: Transaction, glyphs: PageGlyph[], empty: CaretPoint | null, revision: number): LiveTextChange | null {
    if (!this.valid || transaction.steps.length !== 1) return null;
    const step = transaction.steps[0].toJSON() as {stepType:string;from:number;to:number;slice?:{content?:{type:string;text?:string;marks?:{type:string}[]}[]}};
    if (step.stepType !== 'replace' || step.slice?.content?.some(node => node.type !== 'text')) return null;
    const from = transaction.before.resolve(step.from), to = transaction.before.resolve(step.to);
    if (!from.sameParent(to) || from.parent.type.name !== 'paragraph' || !textOnly(from.parent.cut(from.parentOffset,to.parentOffset))) return null;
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
