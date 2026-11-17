/** The school's src/styles/paragraph.typ line breaker and placement rules.
 * Keep the tolerances, punctuation compression and TeX coordinate quantization
 * in step with the bundled template, rather than delegating layout to HTML. */
export interface ParagraphToken {
  value: string; width: number; size: number; family: string; bold: boolean;
  latin: boolean; marker?: boolean; spaced?: boolean; whitespace?: boolean;
  before?: number; stretch?: number; shrink?: number; punctShrink?: number; trim?: number; closing?: boolean;
}
export interface PlacedToken { index: number; row: number; x: number }
const punctuation: Record<string, readonly [number,number]> = { '，':[31,71], '。':[35,91], '；':[32,68], '：':[32,69], '、':[28,91] };
const kai: typeof punctuation = { '，':[28,73], '。':[33,95], '；':[44,83], '：':[44,81], '、':[28,91] };
const hei: typeof punctuation = { '，':[35,71], '。':[33,95], '；':[46,81], '：':[48,81], '、':[37,93] };

export function positionParagraph(input: readonly ParagraphToken[], width: number, size: number, origin: number): { tokens: ParagraphToken[]; placed: PlacedToken[]; rows: number } | null {
  const count=Math.floor((width-2*size)/size), cjkStretch=(width-(count+1)*size)/count;
  const tokens: ParagraphToken[]=[];
  let whitespace=false;
  for (const item of input) {
    if (item.whitespace) { whitespace=true; continue; }
    const previous=tokens.at(-1), punct=(item.family==='KaiTi' ? kai : item.family==='SimHei' ? hei : punctuation)[item.value];
    const ec=!item.marker && previous && !previous.marker && item.latin!==previous.latin && (!previous.closing || whitespace);
    const spaced=!item.marker && previous && !previous.marker && item.latin && previous.latin && whitespace;
    tokens.push({...item,
      before:punct || !previous ? 0 : ec || spaced ? size/4 : 0,
      stretch:item.marker || punct || !previous || previous.marker ? 0 : ec || spaced ? size/8 : !item.latin ? cjkStretch : 0,
      shrink:!punct && (ec || spaced) ? size/12 : 0,
      punctShrink:punct ? (256-punct[0]-punct[1])/256*item.size : 0,
      trim:punct ? (256-punct[1])/256*item.size : 0,closing:!!punct});
    whitespace=false;
  }
  if (!tokens.length) return {tokens,placed:[],rows:1};
  type Path={cost:number;fitness:number;lines:[number,number][]};
  let solution:[number,number][] | undefined;
  for (const emergency of [false,true]) {
    const best:Path[][]=Array.from({length:tokens.length+1},()=>[]); best[0]=[{cost:0,fitness:1,lines:[]}];
    for (let start=0;start<tokens.length;start++) {
      if (!best[start].length) continue;
      let natural=start===0 ? 2*size : 0,stretch=0,shrink=0;
      for (let end=start;end<tokens.length;end++) {
        const token=tokens[end]; natural+=token.width; shrink+=token.punctShrink!;
        if (end>start) { natural+=token.before!;stretch+=token.stretch!;shrink+=token.shrink!; }
        if (natural-shrink>width+size) break;
        if (end+1<tokens.length && (tokens[end+1].closing || tokens[end+1].marker)) continue;
        const difference=width-natural+token.trim!, elasticity=difference>=0 ? stretch : shrink-token.punctShrink!;
        const ratio=(end+1===tokens.length || emergency) && difference>=0 ? 0 : elasticity===0 ? 1000 : difference/elasticity;
        const badness=Math.min(10000,Math.round(100*Math.abs(ratio)**3));
        if (ratio < -1 || badness > (emergency ? 1 : 100)) continue;
        const fitness=ratio<-.5 ? 0 : ratio<=.5 ? 1 : ratio<=1 ? 2 : 3;
        for (const previous of best[start]) {
          const cost=previous.cost+(10+badness)**2+(Math.abs(fitness-previous.fitness)>1 ? 10000 : 0);
          if (best[end+1].some(path=>path.fitness===fitness && path.cost<cost)) continue;
          best[end+1]=best[end+1].filter(path=>path.fitness!==fitness);
          best[end+1].push({cost,fitness,lines:[...previous.lines,[start,end+1]]});
        }
      }
    }
    solution=best.at(-1)!.sort((a,b)=>a.cost-b.cost)[0]?.lines; if (solution) break;
  }
  // The template itself delegates an unbreakable over-wide token to native
  // paragraph layout. Do not invent a different break inside a URL or atom.
  if(!solution)return null;
  const placed:PlacedToken[]=[];
  const scale=1.00375*65536;
  for (const [row,[start,end]] of solution.entries()) {
    const line=tokens.slice(start,end),indent=start===0 ? 2*size : 0;
    const natural=indent+line.reduce((sum,t)=>sum+t.width,0)+line.slice(1).reduce((sum,t)=>sum+t.before!,0)-line.at(-1)!.trim!;
    const difference=width-natural,positive=difference>=0;
    const elasticity=positive ? line.slice(1).reduce((sum,t)=>sum+t.stretch!,0)
      : line.slice(1).reduce((sum,t)=>sum+t.shrink!,0)+line.slice(0,-1).reduce((sum,t)=>sum+t.punctShrink!,0);
    const ratio=(row===solution.length-1 && positive) || elasticity===0 ? 0 : difference/elasticity;
    let x=indent,runStart=indent,previousFont='',written=0,device=0;
    for (const [offset,token] of line.entries()) {
      if (offset>0) x+=token.before!+ratio*(positive ? token.stretch! : token.shrink!);
      const fontKey=`${token.latin}:${token.family}:${token.size}:${token.bold}:${!!token.marker}`,texSize=Math.round(token.size*scale);
      if (fontKey!==previousFont) {runStart=x;previousFont=fontKey;written=Math.round((origin+x)*1000)/1000;device=Math.round(written*scale);}
      const units=(x-runStart)/(token.size/1000);
      let quantized=runStart+(ratio<0 ? Math.ceil(units-.00001) : Math.floor(units+.00001))*token.size/1000;
      if (!token.latin) {
        const delta=(Math.round((origin+x)*scale)-device)/texSize*1000,kern=delta<0 ? Math.ceil(delta) : Math.floor(delta);
        device+=kern<0 ? Math.ceil(kern*texSize/1000) : Math.floor(kern*texSize/1000);
        written+=kern*token.size/1000;quantized=written-origin;device+=texSize;written+=token.size;
      }
      placed.push({index:start+offset,row,x:origin+quantized});
      x+=token.width+(positive ? 0 : ratio*token.punctShrink!);
    }
  }
  return {tokens,placed,rows:solution.length};
}
