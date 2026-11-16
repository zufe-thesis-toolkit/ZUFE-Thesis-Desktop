/**
 * Presentation port of Oleafly c7589760 (AGPL-3.0-or-later).
 * DOM structure and utility classes come from TopToolbar/ViewModeSwitch,
 * Sidebar, SidebarSection and ui/button. See vendor/oleafly for originals.
 * React/store bindings are replaced by callbacks to the thesis document host.
 */
import { createElement, FileText, ChevronRight, PanelLeftClose, PanelLeftOpen, Folder,
  BookOpen, Search, Settings, Download, RefreshCw, Columns2, SquarePen, ListTree,
  Minus, Plus, Check, type IconNode } from 'lucide';

export function node<K extends keyof HTMLElementTagNameMap>(tag:K,classes='',text=''){
  const n=document.createElement(tag);n.className=classes;n.textContent=text;return n;
}
export function icon(shape:IconNode,classes='size-4'){
  const svg=createElement(shape);svg.setAttribute('class',classes);svg.setAttribute('aria-hidden','true');return svg;
}
// Original Oleafly buttonVariants base + ghost variant.
const buttonBase='inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0';
const ghost='hover:bg-accent hover:text-accent-foreground focus-visible:bg-accent focus-visible:text-accent-foreground';
export function action(label:string,shape:IconNode,run:()=>unknown,classes='',visibleLabel=false){
  const b=node('button',`${buttonBase} ${ghost} size-7 text-muted-foreground hover:text-foreground ${classes}`);
  b.type='button';b.title=label;b.setAttribute('aria-label',label);b.append(icon(shape));
  if(visibleLabel)b.append(document.createTextNode(label));
  b.onclick=()=>run();return b;
}
export interface ShellActions{
  open:()=>unknown; save:()=>unknown; export:()=>unknown; compile:()=>unknown;
  metadata:()=>unknown; bibliography:()=>unknown; find:()=>unknown;
  toggleOutline:()=>unknown; setView:(mode:'editor'|'split'|'preview')=>unknown;
  zoom:(delta:number)=>unknown;
}
export function createShell(actions:ShellActions){
  const header=node('header','relative z-20 grid min-h-12 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-2 border-b bg-background');
  header.dataset.tour='project-toolbar';header.dataset.toolbarSpacing='compact';
  const leading=node('div','col-start-1 row-start-1 flex min-h-12 min-w-0 items-center gap-2 pl-3');
  const home=node('button','group grid place-items-center rounded px-1.5 py-1 text-sm font-semibold tracking-tight hover:bg-accent');
  const brand=node('span','flex items-center gap-1.5');brand.append(icon(FileText,'size-5 text-primary'),document.createTextNode('浙财论文'));
  home.append(brand);home.title='打开论文文件夹';home.onclick=actions.open;
  const title=node('button','project-title flex max-w-full min-w-0 items-center gap-1.5 rounded py-0.5 px-1 text-sm text-muted-foreground hover:bg-accent hover:text-foreground');
  title.onclick=actions.metadata;title.title='论文信息';
  leading.append(home,icon(ChevronRight,'size-4 shrink-0 text-muted-foreground/50'),title);
  const views=node('div','col-start-2 row-start-1 shrink-0 flex items-center rounded-md border border-border bg-muted/40 p-0.5');
  const viewButtons=new Map<string,HTMLButtonElement>();
  for(const [mode,label,shape]of [['editor','只显示编辑器',SquarePen],['split','编辑与预览',Columns2],['preview','只显示预览',FileText]] as const){
    const b=action(label,shape,()=>actions.setView(mode),'view-mode');views.append(b);viewButtons.set(mode,b);
  }
  const trailing=node('div','col-start-3 row-start-1 flex shrink-0 items-center justify-self-end gap-1 pr-3');
  const compileButton=action('重新排版',RefreshCw,actions.compile,'compile-button h-7 w-auto gap-1.5 rounded-md bg-primary px-2.5 text-white shadow-sm hover:bg-primary hover:text-white',true);
  trailing.append(compileButton,action('导出 PDF',Download,actions.export),node('span','h-5 w-px bg-border mx-1'),action('论文设置',Settings,actions.metadata));
  header.append(leading,views,trailing);

  const workspace=node('main','workspace flex flex-1 min-h-0');
  const sidebar=node('aside','navigation flex h-full flex-col bg-sidebar shrink-0 border-r border-sidebar-border');sidebar.setAttribute('aria-label','论文结构');
  const rail=node('div','flex h-9 shrink-0 items-center gap-0.5 border-b border-sidebar-border bg-background px-1.5');
  const structure=action('论文结构',Folder,()=>actions.toggleOutline(),'bg-primary/10 text-foreground');
  rail.append(structure,action('查找',Search,actions.find),action('参考文献',BookOpen,actions.bibliography),node('span','flex-1'),action('收起侧栏',PanelLeftClose,actions.toggleOutline));
  const outline=node('div','outline-content min-h-0 flex-1 overflow-auto');sidebar.append(rail,outline);

  const writing=node('section','writing min-w-0 flex-1 flex flex-col overflow-hidden bg-background');
  const writingBar=node('div','flex h-9 shrink-0 items-center gap-2 border-b bg-background px-2');
  const reopen=action('展开侧栏',PanelLeftOpen,actions.toggleOutline);reopen.hidden=true;
  const documentTab=node('div','flex items-center gap-2 rounded-md bg-accent px-3 py-1 text-xs');documentTab.append(icon(FileText,'size-3.5 text-muted-foreground'),document.createTextNode('论文正文'));
  const saveStatus=node('button','ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground');saveStatus.onclick=actions.save;saveStatus.title='保存论文（⌘S）';saveStatus.textContent='尚未保存';
  writingBar.append(reopen,documentTab,saveStatus);
  const leftScroll=node('div','page-scroll');const leftPages=node('div','pages');const editorWrap=node('div','editor-sheet page');const editorHost=node('div','editor-host');editorWrap.append(editorHost);leftScroll.append(leftPages,editorWrap);writing.append(writingBar,leftScroll);

  const splitter=node('div','pane-resize w-px shrink-0 bg-border');splitter.setAttribute('role','separator');splitter.setAttribute('aria-label','调整编辑器与预览宽度');
  const preview=node('section','preview-panel min-w-0 flex-1 flex flex-col overflow-hidden');
  const previewBar=node('div','flex h-9 shrink-0 items-center gap-2 border-b bg-background px-2');
  const compileStatus=node('span','text-xs text-muted-foreground','尚未排版');
  const zoomLabel=node('span','text-xs tabular-nums text-muted-foreground','70%');
  previewBar.append(icon(FileText,'size-3.5 text-muted-foreground'),node('span','text-xs','排版预览'),node('span','flex-1'),compileStatus,node('span','h-4 w-px bg-border mx-1'),action('缩小预览',Minus,()=>actions.zoom(-.1)),zoomLabel,action('放大预览',Plus,()=>actions.zoom(.1)));
  const rightScroll=node('div','page-scroll');const rightPages=node('div','pages');rightScroll.append(rightPages);preview.append(previewBar,rightScroll);
  workspace.append(sidebar,writing,splitter,preview);
  const status=node('footer','status-bar flex items-center h-6 shrink-0 border-t bg-background px-3 text-[11px] text-muted-foreground');
  const statusText=node('span');const statusRight=node('span','ml-auto inline-flex items-center gap-1.5');statusRight.append(icon(Check,'size-3'),document.createTextNode('本机文件 · 自动保存'));status.append(statusText,statusRight);
  const updateView=(mode:string)=>{for(const [key,b]of viewButtons){b.setAttribute('aria-pressed',String(key===mode));b.classList.toggle('bg-primary/10',key===mode);b.classList.toggle('text-foreground',key===mode);}writing.hidden=mode==='preview';preview.hidden=mode==='editor';splitter.hidden=mode!=='split';};
  updateView('split');
  return{header,workspace,outline,sidebar,writing,writingBar,leftScroll,leftPages,editorWrap,editorHost,preview,rightScroll,rightPages,compileStatus,title,saveStatus,status:statusText,statusElement:status,zoomLabel,reopen,splitter,updateView};
}

export function sidebarHeading(title:string,count?:number){
  const h=node('div','flex h-8 shrink-0 items-center gap-1.5 border-b border-sidebar-border px-2.5 text-[0.6875rem] font-semibold uppercase tracking-[0.08em] text-sidebar-foreground/75');
  h.append(icon(ListTree,'size-3.5 shrink-0 text-muted-foreground'),document.createTextNode(title));
  if(count!==undefined)h.append(node('span','rounded-full bg-primary/10 px-1.5 text-[10px] font-normal text-primary',String(count)));
  return h;
}
