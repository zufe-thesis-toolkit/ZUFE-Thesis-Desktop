import '@fontsource/geist/400.css';
import '@fontsource/geist/500.css';
import '@fontsource/geist/600.css';
import './workbench/oleafly.css';
import './workbench/upstream-editor.css';
import './workbench/styles.css';
import { Editor, type JSONContent } from '@tiptap/core';
import { TextSelection, NodeSelection, type Transaction } from '@tiptap/pm/state';
import { buildExtensions } from './editor';
import { installBubbleMenu } from './bubble';
import { setSearch, searchNav, replaceCurrent, replaceAll, searchStatus } from './search';
import { createProject, validateProject, generateProject, buildRegistry, findBrokenReferences, parseBibTeX, serializeBibTeX, walkDocument, type Project, type Section, type BibliographyEntry } from './thesis';
import { invoke, directory, pdfPath, type Compilation } from './workbench/native';
import { referenceDisplay } from './workbench/reference-display';
import { shouldOpenReference } from './workbench/reference-trigger';
import { isDesktop } from './desktop';
import { setFragmentProject } from './typst';
import { createShell, sidebarHeading, icon } from './workbench/oleafly-shell';
import { FileText, Plus, BookOpen } from 'lucide';
import { mountRibbon, type RibbonController } from './workbench/ribbon';
import { installBlockHandle } from './blockhandle';
import { planProjection } from './workbench/projection';

const root = document.querySelector<HTMLDivElement>('#app')!;
function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] { const n = document.createElement(tag); n.className = cls; n.textContent = text; return n; }
function button(text: string, run: () => unknown, cls = '') { const b = el('button', cls, text); b.type = 'button'; b.onclick = () => { try { const r = run(); if (r instanceof Promise) void r.catch(error); } catch (e) { error(e); } }; return b; }
function input(value: string, label: string, commit: (v: string) => void, multiline = false) {
  const wrap = el('label','field'); wrap.append(el('span','',label));
  const i = multiline ? el('textarea') : el('input'); i.value = value;i.dataset.autoCommit='true'; i.setAttribute('aria-label',label); i.onchange = () => commit(i.value); wrap.append(i); return wrap;
}
let project = createProject();
let path: string | null = null;
let editor: Editor;
let editorEvents: AbortController | undefined;
let activeBlock: string | null = null;
let compilation: Compilation | null = null;
let saveTimer: ReturnType<typeof setTimeout>;
let compileTimer: ReturnType<typeof setTimeout>;
let compiling = false;
let compileAgain = false;
let savedRevision = -1;
let saveChain: Promise<unknown> = Promise.resolve();
let closeApproved = false;
let fileBusy=false;
let zoom = .7;
let previewZoom=.7;
let viewMode:'editor'|'split'|'preview'='split';
let outlineVisible=true;
let ribbon:RibbonController|undefined;
const safely=(run:()=>unknown)=>()=>{try{const result=run();if(result instanceof Promise)void result.catch(error);}catch(e){error(e);}};
const shell=createShell({open:safely(openProject),save:safely(saveProject),export:safely(exportDialog),compile:safely(compile),metadata:metadataDialog,bibliography:bibliographyDialog,find:findDialog,toggleOutline,setView,zoom:delta=>setZoom(previewZoom+delta,'preview')});
const {header,workspace:body,outline,writing,leftScroll,leftPages,editorWrap,editorHost,rightPages,compileStatus,title,saveStatus,status}=shell;
const toolbar=el('div','toolbar-host');
const messages=el('div','messages');messages.setAttribute('role','status');messages.onclick=dismiss;
root.replaceChildren(header,toolbar,body,shell.statusElement,messages);
const emptyPreview=el('div','preview-empty');emptyPreview.append(icon(FileText,'size-8 text-muted-foreground/40'),el('b','','排版预览'),el('p','','保存论文后，在这里查看与导出一致的页面。'),button('保存论文',saveProject));rightPages.append(emptyPreview);
function setView(mode:'editor'|'split'|'preview'){viewMode=mode;shell.updateView(mode);ribbon?.update();}
function toggleOutline(){outlineVisible=!outlineVisible;shell.sidebar.hidden=!outlineVisible;shell.reopen.hidden=outlineVisible;ribbon?.update();}
let draggingPane=false;
shell.splitter.onpointerdown=e=>{draggingPane=true;shell.splitter.setPointerCapture(e.pointerId);};
shell.splitter.onpointermove=e=>{if(!draggingPane)return;const left=writing.getBoundingClientRect().left;const total=body.getBoundingClientRect().right-left;const width=Math.max(300,Math.min(total-300,e.clientX-left));writing.style.flex='0 0 '+width+'px';};
shell.splitter.onpointerup=()=>{draggingPane=false;};

function error(e: unknown) { messages.textContent = e instanceof Error ? e.message : String(e); messages.classList.add('shown'); }
function info(s: string) { messages.textContent = s; messages.classList.add('shown'); }
function dismiss() { messages.classList.remove('shown'); }
messages.onclick = dismiss;
function setZoom(value:number,pane:'editor'|'preview'='editor'){
  const bounded=Math.max(.35,Math.min(2,value));
  if(pane==='editor'){zoom=bounded;document.documentElement.style.setProperty('--paper-scale',String(zoom));if(!editorWrap.classList.contains('projection'))editorWrap.style.zoom=String(zoom);}
  else previewZoom=bounded;
  shell.zoomLabel.textContent=Math.round(previewZoom*100)+'%';ribbon?.update();if(compilation)renderPages();
}

function asEditorDoc(p:Project): JSONContent { return { type:'doc',attrs:{info:p.info,bibliography:p.bibliography},content:p.sections.map(s=>({type:'thesisSection',attrs:{id:s.id,kind:s.kind,title:s.title,enabled:s.enabled},content:s.content.content?.length?s.content.content:[{type:'paragraph'}]})) }; }
function syncProject() {
  const doc=editor.getJSON(); project.info=doc.attrs!.info;project.bibliography=doc.attrs!.bibliography;
  project.sections=(doc.content??[]).map(n=>({ ...n.attrs, content:{type:'doc',content:n.content??[]} })) as Section[];
}
function change() {
  syncProject();project.revision++; title.textContent=project.info.title||'未命名论文';saveStatus.textContent='未保存';
  syncProjection();renderOutline(); updateReferenceBadges();ribbon?.update();clearTimeout(saveTimer);clearTimeout(compileTimer);
  saveTimer=setTimeout(()=>{void saveProject(false).catch(error);},1000);
  compileTimer=setTimeout(()=>{if(!editor.view.composing)void compile();},280);
}
function mount(p:Project) {
  clearTimeout(saveTimer);clearTimeout(compileTimer);
  editorEvents?.abort();editorEvents=new AbortController();
  ribbon?.destroy();editor?.destroy(); project=p;activeBlock=null;compilation=null;leftPages.replaceChildren();rightPages.replaceChildren(emptyPreview);delete leftPages.dataset.ready;
  const items = [
    {title:'正文',keywords:'段落 text',run:(e:Editor)=>e.chain().focus().setParagraph().run()},
    {title:'一级标题',keywords:'chapter h1 章节',run:(e:Editor)=>e.chain().focus().setHeading({level:1}).run()},
    {title:'二级标题',keywords:'h2 小节',run:(e:Editor)=>e.chain().focus().setHeading({level:2}).run()},
    {title:'表格',keywords:'table 表',run:(e:Editor)=>e.chain().focus().insertTable({rows:3,cols:3,withHeaderRow:true}).run()},
    {title:'图片',keywords:'image 图',run:()=>pickImage()},
    {title:'公式',keywords:'math equation',run:(e:Editor)=>e.chain().focus().insertContent({type:'mathBlock',attrs:{src:'x^2 + y^2 = z^2'}}).run()},
    {title:'代码',keywords:'code',run:(e:Editor)=>e.chain().focus().insertContent({type:'codeListing',attrs:{language:'python'},content:[{type:'text',text:'print("Hello")'}]}).run()},
    {title:'引用',keywords:'reference citation',run:()=>referenceDialog()},
  ];
  editor=new Editor({ element:editorHost, extensions:buildExtensions(items,true),content:asEditorDoc(p),onUpdate:change,onSelectionUpdate:()=>{syncProjection();renderContext();},
    editorProps:{handleTextInput:(view,from,_to,text)=>{if(shouldOpenReference(view.state,from,text,view.composing)){queueMicrotask(()=>{if(!view.isDestroyed)referenceDialog();});return true;}return false;},handlePaste:(_v,event)=>{const image=[...event.clipboardData?.files??[]].find(f=>f.type.startsWith('image/'));if(image){void insertImage(image).catch(error);return true;}return false;}} });
  installBubbleMenu(editor,linkDialog);
  installBlockHandle(editor,editorWrap);
  setFragmentProject(path);void loadProjectFonts().catch(error);
  editorHost.addEventListener('compositionend',()=>{syncProjection();clearTimeout(compileTimer);compileTimer=setTimeout(()=>void compile(),280);},{signal:editorEvents.signal});
  editorHost.addEventListener('keydown',event=>{
    if(!activeBlock||event.isComposing||editor.view.composing)return;
    if(event.shiftKey&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))continuous();
    else if(['ArrowUp','ArrowDown'].includes(event.key)){
      // Other blocks are hidden in the page overlay. Let ProseMirror navigate
      // its complete document instead of placing a caret in an invisible node.
      continuous();
    }
  },{signal:editorEvents.signal});
  editorHost.addEventListener('drop',e=>{const f=e.dataTransfer?.files[0];if(f?.type.startsWith('image/')){e.preventDefault();void insertImage(f).catch(error);}},{signal:editorEvents.signal});
  continuous();renderToolbar();renderOutline();title.textContent=p.info.title||'未命名论文';updateReferenceBadges();void compile();
}
function renderToolbar(){
  ribbon?.destroy();
  ribbon=mountRibbon(()=>editor,{
    new:newProject,open:openProject,save:saveProject,saveAs:saveCopy,export:exportDialog,image:pickImage,reference:referenceDialog,bibliography:bibliographyDialog,find:findDialog,object:objectDialog,link:linkDialog,metadata:metadataDialog,font:fontDialog,
    continuous,accurate,togglePreview:()=>setView(viewMode==='editor'?'split':'editor'),toggleOutline,
    setZoom:(pane,percent)=>setZoom(percent/100,pane),
    state:()=>({mode:leftPages.hidden?'continuous':'accurate',previewVisible:viewMode!=='editor',outlineVisible,editorZoom:Math.round(zoom*100),previewZoom:Math.round(previewZoom*100),saveStatus:saveStatus.textContent??'',bibliographyPresent:!!project.bibliography.length,references:buildRegistry(project).filter(target=>target.available).map(target=>({target:target.id,label:referenceDisplay(target,compilation,project.revision).text}))}),gotoReference:target=>{const item=buildRegistry(project).find(item=>item.id===target||item.label===target);if(item?.kind==='bibliography')bibliographyDialog();else if(item)jumpToBlock(item.id);},error,
  });
  toolbar.replaceChildren(ribbon.element);
}
function renderContext(){ribbon?.update();}
function continuous(){ activeBlock=null;if(viewMode==='preview')setView('split');editorWrap.classList.remove('projection');editorWrap.style.cssText='';editorWrap.style.zoom=String(zoom);leftScroll.append(editorWrap);editorWrap.hidden=false;leftPages.hidden=true;editorHost.querySelectorAll('.active-block,.active-section').forEach(e=>e.classList.remove('active-block','active-section'));ribbon?.update(); }
function accurate(){if(!compilation){info('打开或保存论文文件夹后，将显示 Typst 的准确页面。');return;}activeBlock=null;editorWrap.hidden=true;leftPages.hidden=false;ribbon?.update();}
function positionOf(id:string){let result=-1;editor.state.doc.descendants((n,pos)=>{if(n.attrs.id===id)result=pos;});return result;}
function projectBlock(id:string,pos:number,rectangle:{page:number;x:number;y:number;width?:number}){
  const dom=editor.view.nodeDOM(pos);if(!(dom instanceof HTMLElement))return;
  const paper=leftPages.children[rectangle.page-1] as HTMLElement|undefined;if(!paper)return;
  activeBlock=id;leftPages.hidden=false;editorWrap.hidden=false;editorWrap.classList.add('projection');editorWrap.style.zoom='1';
  editorHost.querySelectorAll('.active-block,.active-section').forEach(e=>e.classList.remove('active-block','active-section'));
  dom.classList.add('active-block');dom.closest('section[data-thesis-section]')?.classList.add('active-section');
  paper.append(editorWrap);editorWrap.style.left=rectangle.x*zoom+'px';editorWrap.style.top=rectangle.y*zoom+'px';editorWrap.style.width=(rectangle.width??453.54)*zoom+'px';editorWrap.style.setProperty('--edit-scale',String(zoom));
}
function syncProjection(relocate=false){
  if(!editor)return;
  const plan=planProjection({state:editor.state,activeBlockId:activeBlock,revision:project.revision,layout:compilation?{revision:compilation.revision,pageCount:compilation.pages.length,anchors:compilation.mappings.map(parseAnchor).filter((a):a is Anchor=>!!a)}:null,composing:editor.view.composing,relocate});
  if(plan.kind==='continuous'){const focused=editor.isFocused;continuous();if(focused){editor.view.focus();editor.view.domAtPos(editor.state.selection.from).node.parentElement?.scrollIntoView({block:'nearest'});}}
  else if(plan.kind==='project')projectBlock(plan.block.id,plan.block.pos,plan.anchor);
}
function activateBlock(id:string,rectangle?:{page:number;x:number;y:number;width?:number},extend=false,point?:{left:number;top:number}){
  const pos=positionOf(id);if(pos<0)return;
  const node=editor.state.doc.nodeAt(pos)!;
  if(extend){continuous();editor.commands.setTextSelection({from:Math.min(editor.state.selection.from,pos+1),to:Math.max(editor.state.selection.to,pos+node.nodeSize-1)});return;}
  if(rectangle&&compilation)projectBlock(id,pos,rectangle);
  else{continuous();(editor.view.nodeDOM(pos) as HTMLElement)?.scrollIntoView({block:'center'});}
  const at=point?editor.view.posAtCoords(point)?.pos:undefined;
  const valid=at!==undefined&&at>pos&&at<pos+node.nodeSize;
  editor.view.dispatch(editor.state.tr.setSelection(valid?TextSelection.near(editor.state.doc.resolve(at)):node.isTextblock?TextSelection.create(editor.state.doc,pos+1):NodeSelection.create(editor.state.doc,pos)));editor.commands.focus();
}
let selectedSection:string|null=null;
function jumpToBlock(id:string){
  const anchor=compilation?.mappings.map(parseAnchor).find(a=>a?.id===id&&a.edge!=='end');
  if(viewMode==='preview')setView('split');
  activateBlock(id,!leftPages.hidden?anchor??undefined:undefined);
  if(anchor&&!leftPages.hidden)(leftPages.children[anchor.page-1] as HTMLElement)?.scrollIntoView({block:'start'});
}
function renderOutline(){
  outline.replaceChildren(sidebarHeading('论文结构',project.sections.filter(s=>s.enabled).length));
  const cover=button('封面与论文信息',metadataDialog,'nav-item');cover.prepend(icon(FileText));
  const coverRow=el('div','section-row');coverRow.append(cover);outline.append(coverRow);
  for(const s of project.sections){
    const row=el('div','section-row');row.draggable=s.kind==='body'||s.kind==='appendix';
    row.ondragstart=e=>e.dataTransfer?.setData('application/x-zufe-section',s.id);
    row.ondragover=e=>e.preventDefault();row.ondrop=e=>{e.preventDefault();const id=e.dataTransfer?.getData('application/x-zufe-section');if(id)moveSection(id,s.id);};
    const b=button('',()=>{selectedSection=s.id;const first=s.content.content?.[0]?.attrs?.id;if(typeof first==='string')jumpToBlock(first);else{continuous();const pos=positionOf(s.id);if(pos>=0){editor.commands.setTextSelection(pos+2);(editor.view.nodeDOM(pos) as HTMLElement)?.scrollIntoView({block:'start'});}}renderOutline();},'nav-item'+(selectedSection===s.id?' active':''));
    b.append(icon(FileText),el('span','',s.title||sectionName(s.kind)));if(!s.enabled){b.style.opacity='.45';b.title='此部分暂不输出';}
    const more=button('⋯',()=>sectionDialog(s),'subtle');more.setAttribute('aria-label','设置'+(s.title||sectionName(s.kind)));row.append(b,more);outline.append(row);
    if(s.enabled){for(const n of s.content.content??[]){if(n.type==='heading'){outline.append(button(String((n.content??[]).map(c=>c.text??'').join('')),()=>{selectedSection=s.id;jumpToBlock(n.attrs?.id as string);},'outline-heading'));}}}
  }
  const extra=el('div','mx-2 my-3 border-t border-sidebar-border pt-2');
  for(const [label,run]of [['添加章节',()=>addSection('body')],['添加附录',()=>addSection('appendix')]] as const){const b=button(label,run,'nav-item text-muted-foreground');b.prepend(icon(Plus));extra.append(b);}
  outline.append(extra,sidebarHeading('参考文献',project.bibliography.length));
  const bib=button('管理参考文献',bibliographyDialog,'nav-item');bib.prepend(icon(BookOpen));const bibRow=el('div','section-row');bibRow.append(bib);outline.append(bibRow);
}

function sectionName(kind:string){return ({'abstract-cn':'中文摘要','abstract-en':'英文摘要',body:'正文',conclusion:'结论',appendix:'附录',acknowledgements:'致谢'} as Record<string,string>)[kind]??kind;}
function addSection(kind:Section['kind']){
  const node=editor.schema.nodes.thesisSection.create({id:crypto.randomUUID(),kind,title:sectionName(kind),enabled:true},editor.schema.nodes.paragraph.create());
  let at=editor.state.doc.content.size;editor.state.doc.forEach((n,pos)=>{if(n.attrs.kind===kind)at=pos+n.nodeSize;});
  editor.view.dispatch(editor.state.tr.insert(at,node));continuous();
}
function moveSection(id:string,before:string){const a=positionOf(id),b=positionOf(before);if(a<0||b<0||a===b)return;const n=editor.state.doc.nodeAt(a)!,target=editor.state.doc.nodeAt(b)!;if(n.attrs.kind!==target.attrs.kind)return;const tr=editor.state.tr.delete(a,a+n.nodeSize);tr.insert(tr.mapping.map(b),n);editor.view.dispatch(tr);}
function sectionDialog(s:Section){const panel=dialog(s.title||sectionName(s.kind));panel.append(input(s.title,'名称',value=>updateSection(s.id,{title:value})),button(s.enabled?'暂不输出此部分':'恢复输出',()=>{updateSection(s.id,{enabled:!s.enabled});closeDialog();}));}
function updateSection(id:string,attrs:Record<string,unknown>){const pos=positionOf(id);if(pos>=0)editor.view.dispatch(editor.state.tr.setNodeMarkup(pos,undefined,{...editor.state.doc.nodeAt(pos)!.attrs,...attrs}));}
let modal:HTMLDialogElement|null=null;
function dialog(label:string){closeDialog();modal=el('dialog','dialog');const head=el('div','dialog-head');head.append(el('h2','',label),button('关闭',closeDialog));modal.append(head);document.body.append(modal);modal.showModal();return modal;}
function closeDialog(){modal?.close();modal?.remove();modal=null;}
function setInfo(key:string,value:unknown){editor.view.dispatch(editor.state.tr.setDocAttribute('info',{...project.info,[key]:value}));}
function metadataDialog(){
  const panel=dialog('论文信息');const form=el('div','metadata-grid');
  const degree=el('select');degree.setAttribute('aria-label','学位');for(const [v,l]of [['bachelor','本科'],['master','硕士'],['doctor','博士']]){const o=el('option','',l);o.value=v;degree.append(o);}degree.value=project.info.degree;
  degree.onchange=()=>{setInfo('degree',degree.value);setInfo('reportStyle',0);metadataDialog();};
  const type=el('select');type.setAttribute('aria-label','论文类型');for(const [v,l]of [['0','学位论文'],['1','专业实践一'],['2','专业实践二']]){const o=el('option','',l);o.value=v;type.append(o);}type.value=String(project.info.reportStyle);type.disabled=project.info.degree!=='bachelor';type.onchange=()=>setInfo('reportStyle',Number(type.value));form.append(degree,type);
  const fields=[['title','论文题目'],['titleEn','英文题目'],['author','姓名'],['studentId','学号'],['department','学院'],['major','专业'],['supervisor','指导教师'],['class','班级'],['date','日期 YYYY-MM-DD']];
  for(const [key,label]of fields)form.append(input(String((project.info as unknown as Record<string,unknown>)[key]??''),label,v=>setInfo(key,v)));
  form.append(input(project.info.keywordsCn?.join('；')??'','中文关键词（分号分隔）',v=>setInfo('keywordsCn',v.split(/[;；]/).map(s=>s.trim()).filter(Boolean))),input(project.info.keywordsEn?.join('; ')??'','英文关键词（分号分隔）',v=>setInfo('keywordsEn',v.split(/[;；]/).map(s=>s.trim()).filter(Boolean))));
  panel.append(form);
}
function commitPendingInput(){
  const active=document.activeElement;
  if(!(active instanceof HTMLElement))return;
  active.dispatchEvent(new Event('zufe:commit-pending',{bubbles:true}));
  if(active.matches('.cover-field'))active.blur();
  else if(active.matches('[data-auto-commit],.ribbon input'))active.dispatchEvent(new Event('change',{bubbles:true}));
}
async function fileOperation(work:()=>Promise<void>){
  if(fileBusy)return;
  commitPendingInput();fileBusy=true;root.inert=true;editor.setEditable(false,false);
  try{await work();}finally{fileBusy=false;root.inert=false;editor.setEditable(true,false);}
}
async function preserveCurrent(){
  await saveChain;
  while(savedRevision!==project.revision&&(path||project.revision>0)){
    await saveProject();if(!path)return false;
  }
  return true;
}
async function newProject(){return fileOperation(async()=>{
  if(!await preserveCurrent())return;const dir=await directory();if(!dir)return;
  const p=createProject();await invoke('project_create',{path:dir,project:p});
  if(!await preserveCurrent())return;
  path=dir;savedRevision=p.revision;mount(p);editor.setEditable(false,false);await saveProject(false);metadataDialog();
});}
async function openProject(){return fileOperation(async()=>{
  if(!await preserveCurrent())return;const dir=await directory();if(!dir)return;
  const p=validateProject(await invoke('project_open',{path:dir}));
  if(!await preserveCurrent())return;
  path=dir;savedRevision=p.revision;mount(p);saveStatus.textContent='已打开';ribbon?.update();
});}
async function saveProject(prompt=true){
  commitPendingInput();syncProject(); if(!path){if(!prompt)return;const dir=await directory();if(!dir)return;await invoke('project_create',{path:dir,project});path=dir;}
  const target=path;const snapshot=structuredClone(project);const files=generateProject(snapshot,{preview:true});
  saveChain=saveChain.catch(()=>{}).then(()=>invoke('project_save',{path:target,project:snapshot,files}));
  await saveChain;if(path===target){savedRevision=snapshot.revision;saveStatus.textContent=savedRevision===project.revision?'已保存':'未保存';ribbon?.update();}if(prompt)void compile();
}
async function saveCopy(){return fileOperation(async()=>{
  await saveChain;syncProject();const folder=await directory();if(!folder)return;
  const snapshot=structuredClone(project);const files=generateProject(snapshot,{preview:true});
  await invoke('project_create',{path:folder,project:snapshot});
  await invoke('project_save',{path:folder,project:snapshot,files});
  path=folder;savedRevision=snapshot.revision;saveStatus.textContent='已保存副本';setFragmentProject(path);ribbon?.update();void loadProjectFonts().catch(error);void compile();
});}
async function compile(){
  if(!path){compileStatus.textContent=isDesktop()?'保存后开始排版':'桌面模式提供准确排版';return;}
  if(compiling){compileAgain=true;return;}if(editor.view.composing){compileAgain=true;return;}
  compiling=true;compileStatus.textContent='排版中…';const snapshot=structuredClone(project);const target=path;
  try { const result=await invoke<Compilation>('compile_project',{path:target,revision:snapshot.revision,files:generateProject(snapshot,{preview:true}),assets:snapshot.assets,anonymous:false});
    if(project.revision===snapshot.revision&&path===target){compilation=result;compileStatus.textContent=`${result.pages.length} 页${result.compatibility?'':' · 兼容模式未启用'}`;renderPages();ribbon?.update();compileStatus.textContent=result.pages.length+' 页'+(result.diagnostics?.length?' · 查看提示':'');compileStatus.title=result.diagnostics?.length?'点击查看排版提示':'排版已更新';compileStatus.onclick=()=>{if(!compilation?.diagnostics.length)return;const panel=dialog('排版提示');if(compilation.diagnostics.some(d=>d.includes('unknown font family')))panel.append(el('p','muted','部分论文字体尚未找到。选择字体目录后重新排版。'),button('选择论文字体',fontDialog));const details=el('pre','diagnostic-details',compilation.diagnostics.join('\n'));panel.append(details);};}
  }catch(e){compileStatus.textContent='排版未更新';error(e);}finally{compiling=false;if(compileAgain){compileAgain=false;void compile();}}
}
function renderPages(){
  if(!compilation)return;
  if(editor.view.composing){editorHost.addEventListener('compositionend',()=>requestAnimationFrame(renderPages),{once:true});return;}
  const wasAccurate=!leftPages.hidden;const hadFocus=editor.isFocused;
  // Move the editor out before replacing page elements, preserving its state and focus.
  leftScroll.append(editorWrap);leftPages.replaceChildren();rightPages.replaceChildren();
  for(const [i,svg] of compilation.pages.entries()){
    for(const destination of [leftPages,rightPages]){
      const page=el('div','paper');page.dataset.page=String(i+1);page.innerHTML=svg;
      const element=page.querySelector('svg');if(element){const box=element.viewBox.baseVal;const scale=destination===leftPages?zoom:previewZoom;page.style.width=`${box.width*scale}px`;page.style.height=`${box.height*scale}px`;element.style.width='100%';element.style.height='100%';}
      destination.append(page);
    }
  }
  const anchors=compilation.mappings.map(parseAnchor).filter((x):x is Anchor=>!!x);
  for(let i=0;i<anchors.length;i++){
    const a=anchors[i];if(a.edge==='end')continue;const end=anchors.slice(i+1).find(b=>b.id===a.id&&b.edge==='end');
    const lastPage=end?.page??a.page;
    for(let pageNumber=a.page;pageNumber<=lastPage;pageNumber++){
      const paper=leftPages.children[pageNumber-1] as HTMLElement|undefined;if(!paper)continue;
      const top=pageNumber===a.page?a.y:110;
      const bottom=pageNumber===lastPage?(end?.y??top+24):(paper.clientHeight/zoom-80);
      const rect={...a,page:pageNumber,y:top};
      const field=a.id.startsWith('field:');
      const hit=button('',()=>field?activateField(a.id,rect):activateBlock(a.id,rect),'block-hit');
      hit.title=field?'点击填写':'点击编辑此内容';hit.setAttribute('aria-label',field?'填写 '+a.id.slice(6):'编辑内容块');
      hit.style.left=String(a.x*zoom)+'px';hit.style.top=String(top*zoom)+'px';hit.style.width=String((field?260:453.54)*zoom)+'px';hit.style.height=String(Math.max(field?20:18,bottom-top)*zoom)+'px';
      hit.onclick=e=>field?activateField(a.id,rect):activateBlock(a.id,pageNumber===a.page?rect:a,e.shiftKey,pageNumber===a.page?{left:e.clientX,top:e.clientY}:undefined);
      if(!field){hit.draggable=true;hit.ondragstart=e=>e.dataTransfer?.setData('application/x-zufe-block',a.id);hit.ondragover=e=>e.preventDefault();hit.ondrop=e=>{e.preventDefault();const from=e.dataTransfer?.getData('application/x-zufe-block');if(from)moveBlock(from,a.id);};}
      paper.append(hit);
    }
  }
  // First successful render opens accurate mode; users can explicitly choose continuous editing.
  if(wasAccurate||(!leftPages.dataset.ready&&!hadFocus)){leftPages.hidden=false;editorWrap.hidden=true;leftPages.dataset.ready='true';}
  syncProjection(true);if(hadFocus)editor.view.focus();
  updateReferenceBadges();
}
interface Anchor{id:string;page:number;x:number;y:number;edge?:string}
function parseAnchor(m:Record<string,unknown>):Anchor|null{
  const v=(m.value??m) as Record<string,unknown>;const p=(m.position??v.position??m) as Record<string,unknown>;
  const id=String(v['zufe-editor']??v.id??v.blockId??'');const page=Number(p.page??v.page);const x=Number(p.x??v.x);const y=Number(p.y??v.y);
  return id&&Number.isFinite(page)&&Number.isFinite(x)&&Number.isFinite(y)?{id,page,x,y,edge:String(v.role??v.edge??v.phase??'start')}:null;
}
function activateField(id:string,rect:Anchor){
  const map:Record<string,string>={'student-id':'studentId','title-en':'titleEn','date-cn':'dateCn','date-en':'dateEn'};
  const key=map[id.slice(6)]??id.slice(6);const paper=leftPages.children[rect.page-1] as HTMLElement;
  const field=el('input','cover-field');field.setAttribute('aria-label',key);field.value=String((project.info as unknown as Record<string,unknown>)[key]??'');
  field.style.left=String(rect.x*zoom)+'px';field.style.top=String(rect.y*zoom)+'px';field.style.width=String(260*zoom)+'px';
  let cancelled=false;field.onkeydown=e=>{if(e.key==='Escape'){cancelled=true;field.blur();}if(e.key==='Enter'&&!e.isComposing)field.blur();};
  field.onblur=()=>{if(!cancelled)setInfo(key,field.value);field.remove();};paper.append(field);field.focus();field.select();
}
async function fontDialog(){
  if(!path){info('请先保存论文，再选择字体目录。');return;}
  const fonts=await invoke<{directory:string|null,missing:string[]}>('font_status',{path});const panel=dialog('论文字体');
  panel.append(el('p','',fonts.missing.length?'尚缺字体：'+fonts.missing.join('、'):'所需字体已找到'),el('p','muted',fonts.directory||'使用项目字体和本机字体'),button('选择字体目录',async()=>{const folder=await directory();if(folder){await invoke('project_set_fonts',{path,directory:folder});await loadProjectFonts();closeDialog();void compile();}},'primary'));
}
let loadedFaces:FontFace[]=[];
async function loadProjectFonts(){
  setFragmentProject(path);if(!isDesktop()||!path)return;
  const target=path;
  const faces=await invoke<{family:string;bytesBase64:string}[]>('font_faces',{path:target});
  const next=await Promise.all(faces.map(async item=>new FontFace(item.family,Uint8Array.from(atob(item.bytesBase64),c=>c.charCodeAt(0)).buffer).load()));
  if(path!==target)return;
  for(const face of loadedFaces)document.fonts.delete(face);
  for(const face of next)document.fonts.add(face);
  loadedFaces=next;
}
function moveBlock(from:string,to:string){const a=positionOf(from),b=positionOf(to);if(a<0||b<0||a===b)return;const node=editor.state.doc.nodeAt(a)!;const tr=editor.state.tr.delete(a,a+node.nodeSize);tr.insert(tr.mapping.map(b),node);editor.view.dispatch(tr);}
function updateReferenceBadges(){
  const registry=buildRegistry(project);
  for(const span of editorHost.querySelectorAll<HTMLElement>('[data-ref]')){
    const id=span.dataset.ref!;const entry=registry.find(e=>e.id===id||e.label===id);const display=referenceDisplay(entry,compilation,project.revision);
    span.classList.toggle('broken-reference',display.broken);span.classList.toggle('reference-pending',display.pending);
    span.title=display.broken?'删除此引用或重新选择目标':display.pending?'排版完成后显示编号':entry?.title??'';
    if(span.textContent!==display.text)span.textContent=display.text;
  }
  const issues=findBrokenReferences(project);status.textContent=`${project.sections.filter(s=>s.enabled).length} 个部分 · ${project.bibliography.length} 篇文献${issues.length?` · ${issues.length} 处引用需修复`:''}`;
}
function referenceDialog(){
  const selection=editor.state.selection;const panel=dialog('插入引用');const search=el('input');search.placeholder='搜索标题、作者或年份';search.setAttribute('aria-label','搜索引用');const list=el('div','reference-list');
  const group=el('select');group.setAttribute('aria-label','引用类型');for(const [value,name]of [['all','全部'],['bibliography','参考文献'],['object','图表、公式与章节']]){const option=el('option','',name);option.value=value;group.append(option);}
  const selected=new Set<string>();
  const insert=(ids:string[])=>{closeDialog();editor.chain().focus().setTextSelection({from:selection.from,to:selection.to}).insertContent(ids.map(target=>({type:'reference',attrs:{target}}))).run();};
  const submit=button('插入所选文献',()=>{if(selected.size)insert([...selected]);},'primary');submit.disabled=true;
  panel.append(search,group,list,submit);
  const draw=()=>{list.replaceChildren();let count=0;
    for(const target of buildRegistry(project)){
      if(!target.available||group.value==='bibliography'&&target.kind!=='bibliography'||group.value==='object'&&target.kind==='bibliography')continue;
      const bib=project.bibliography.find(entry=>entry.id===target.id);
      const name=bib?`${bib.fields.author??''} ${bib.fields.year??''} · ${target.title}`:referenceDisplay(target,compilation,project.revision).text;
      if(!`${name} ${target.title}`.toLowerCase().includes(search.value.toLowerCase()))continue;
      count++;
      if(target.kind==='bibliography'){
        const row=el('label','reference-item');const checkbox=el('input');checkbox.type='checkbox';checkbox.checked=selected.has(target.id);
        checkbox.onchange=()=>{if(checkbox.checked)selected.add(target.id);else selected.delete(target.id);submit.disabled=!selected.size;submit.textContent=`插入所选文献${selected.size?`（${selected.size}）`:''}`;};
        row.append(checkbox,document.createTextNode(name));list.append(row);
      }else list.append(button(name,()=>insert([target.id]),'reference-item'));
    }
    if(!count)list.append(el('p','muted','没有可引用的内容。可先添加图表、公式或文献。'));
  };search.oninput=draw;group.onchange=draw;draw();search.focus();
}
function bibliographyDialog(){
  const panel=dialog('文献库');const list=el('div','reference-list');const search=el('input');search.placeholder='搜索标题、作者或年份';search.setAttribute('aria-label','搜索文献库');
  const draw=()=>{list.replaceChildren();
    for(const entry of project.bibliography){
      const description=`${entry.fields.author??''} ${entry.fields.year??''}\n${entry.fields.title??entry.key}`;
      if(!description.toLowerCase().includes(search.value.toLowerCase()))continue;
      const uses: {sectionId:string;blockId:string;title:string}[]=[];
      for(const section of project.sections)for(const block of section.content.content??[])walkDocument(block,node=>{if(node.type==='reference'&&(node.attrs?.target===entry.id||node.attrs?.target===entry.key))uses.push({sectionId:section.id,blockId:String(block.attrs?.id??''),title:section.title});});
      const row=el('div','bib-row');row.append(el('div','',description),button('编辑',()=>editBibliography(entry.id)),button('引用',()=>{closeDialog();editor.chain().focus().insertContent({type:'reference',attrs:{target:entry.id}}).run();}),button(`使用位置 (${uses.length})`,()=>{const p=dialog('引用位置');if(!uses.length)p.append(el('p','muted','此文献尚未被引用。'));for(const use of uses)p.append(button(use.title,()=>{closeDialog();activateBlock(use.blockId||use.sectionId);},'reference-item'));}),button('删除',()=>{setBibliography(project.bibliography.filter(e=>e.id!==entry.id));bibliographyDialog();if(uses.length)info(`已移除文献，${uses.length} 处引用已标记失效。可以撤销恢复。`);}));list.append(row);
    }
    if(!list.children.length)list.append(el('p','muted','暂无匹配文献。'));
  };
  panel.append(button('新增文献',()=>editBibliography()),button('导入 BibTeX 文件',()=>{const f=el('input');f.type='file';f.accept='.bib';f.onchange=()=>{if(f.files?.[0])void f.files[0].text().then(importBibliography).catch(error);};f.click();}),button('粘贴 BibTeX',()=>{const p=dialog('粘贴 BibTeX');const text=el('textarea');text.rows=12;text.setAttribute('aria-label','BibTeX');p.append(text,button('导入',()=>importBibliography(text.value),'primary'));}),search,list);
  search.oninput=draw;draw();
}
function setBibliography(entries:Project['bibliography']){editor.view.dispatch(editor.state.tr.setDocAttribute('bibliography',entries));}
function importBibliography(text:string){const entries=parseBibTeX(text);const keys=new Set(project.bibliography.map(e=>e.key));const duplicate=entries.find(e=>keys.has(e.key));if(duplicate){error(`文献键重复：${duplicate.key}。请先修改或删除已有条目。`);return;}setBibliography([...project.bibliography,...entries]);bibliographyDialog();}
function editBibliography(id?:string){
  const existing=project.bibliography.find(e=>e.id===id);const draft:BibliographyEntry=structuredClone(existing??{id:crypto.randomUUID(),key:`ref-${crypto.randomUUID().slice(0,8)}`,type:'article',fields:{}});const panel=dialog(existing?'编辑文献':'新增文献');
  const type=el('select');type.setAttribute('aria-label','文献类型');const types=new Map([['article','期刊论文'],['book','图书'],['inproceedings','会议论文'],['thesis','学位论文'],['online','在线资源'],['report','报告'],['misc','其他']]);if(!types.has(draft.type))types.set(draft.type,draft.type);for(const [value,name]of types){const option=el('option','',name);option.value=value;type.append(option);}type.value=draft.type;type.onchange=()=>draft.type=type.value;panel.append(type);
  panel.append(input(draft.key,'文献键',v=>draft.key=v.trim()));for(const [k,label]of [['title','标题'],['author','作者（多人使用 and 分隔）'],['year','年份'],['journal','期刊'],['publisher','出版机构'],['booktitle','论文集标题'],['school','学位授予单位'],['doi','DOI'],['url','网址']])panel.append(input(draft.fields[k]??'',label,v=>{if(v)draft.fields[k]=v;else delete draft.fields[k];}));
  panel.append(button('保存文献',()=>{const entries=existing?project.bibliography.map(entry=>entry.id===draft.id?draft:entry):[...project.bibliography,draft];serializeBibTeX(entries);setBibliography(entries);bibliographyDialog();},'primary'));
}
async function pickImage(){const i=el('input');i.type='file';i.accept='image/png,image/jpeg,image/svg+xml,image/webp';i.onchange=()=>{if(i.files?.[0])void insertImage(i.files[0]).catch(error);};i.click();}
async function insertImage(file:File){
  const targetEditor=editor,targetProject=project;
  let insertion=targetEditor.state.selection.getBookmark();
  const track=({transaction}:{transaction:Transaction})=>{insertion=insertion.map(transaction.mapping);};
  targetEditor.on('transaction',track);
  try{
    const bytes=new Uint8Array(await file.arrayBuffer());
    if(targetEditor.isDestroyed||project!==targetProject)return;
    let binary='';for(const b of bytes)binary+=String.fromCharCode(b);const b64=btoa(binary);const ext=file.type==='image/jpeg'?'jpg':file.type==='image/svg+xml'?'svg':file.type==='image/webp'?'webp':'png';
    const filePath=`assets/${crypto.randomUUID()}.${ext}`;
    const state=targetEditor.state;
    const node=targetEditor.schema.nodes.image.create({id:crypto.randomUUID(),src:`data:${file.type};base64,${b64}`,path:filePath,width:80,alt:''});
    const tr=state.tr.setSelection(insertion.resolve(state.doc)).replaceSelectionWith(node);
    if(!tr.docChanged)throw new Error('此位置不能插入图片。');
    tr.setSelection(state.selection.map(tr.doc,tr.mapping));
    targetProject.assets[filePath]=b64;targetEditor.view.dispatch(tr);
  }finally{targetEditor.off('transaction',track);}
}
function objectDialog(){
  const {selection}=editor.state;let pos=selection.from;let node=editor.state.doc.nodeAt(pos);
  if(!node||!['image','table','mathBlock','codeListing'].includes(node.type.name)){for(let d=selection.$from.depth;d>0;d--){const n=selection.$from.node(d);if(['table','codeListing'].includes(n.type.name)){node=n;pos=selection.$from.before(d);break;}}}
  if(!node||!['image','table','mathBlock','codeListing'].includes(node.type.name)){info('先选择图片、表格、公式或代码块。');return;}
  const selected=node;const panel=dialog('对象属性');const set=(key:string,value:unknown)=>{const current=editor.state.doc.nodeAt(pos);if(current)editor.view.dispatch(editor.state.tr.setNodeMarkup(pos,undefined,{...current.attrs,[key]:value}));};
  panel.append(input(String(selected.attrs.caption||selected.attrs.alt||''),'题注',v=>{set('caption',v);if(selected.type.name==='image')set('alt',v);}),input(String(selected.attrs.note||''),'图注／表注',v=>set('note',v),true));
  if(selected.type.name==='image')panel.append(input(String(selected.attrs.width??80),'宽度百分比',v=>set('width',Math.min(100,Math.max(10,Number(v)||80)))));
  if(selected.type.name==='codeListing')panel.append(input(String(selected.attrs.language||'python'),'代码语言',v=>set('language',v)));
  if(selected.type.name==='table')panel.append(input(String(selected.attrs.headerRows??1),'表头行数',v=>set('headerRows',Math.max(1,Number(v)||1))));
}
function findDialog(){const panel=dialog('查找与替换');const q=el('input');q.setAttribute('aria-label','查找');const replacement=el('input');replacement.setAttribute('aria-label','替换为');const count=el('span');q.oninput=()=>{continuous();setSearch(editor,q.value);count.textContent=String(searchStatus(editor).count)+' 处';};panel.append(q,replacement,count,button('下一个',()=>searchNav(editor,1)),button('替换',()=>replaceCurrent(editor,replacement.value)),button('全部替换',()=>replaceAll(editor,replacement.value)));}
function linkDialog(){const p=dialog('链接');p.append(input(editor.getAttributes('link').href??'','网址',v=>{if(/^https?:\/\//i.test(v))editor.chain().focus().setLink({href:v}).run();else error('请输入 http 或 https 网址');}));}
function exportDialog(){
  const panel=dialog('导出论文');const label=el('label','check');const checkbox=el('input');checkbox.type='checkbox';
  label.append(checkbox,document.createTextNode(' 导出匿名版本'));
  panel.append(label,el('p','muted','匿名版本按模板隐藏身份字段与相关页面；原稿保持实名。正文和图片中的自述身份需自行检查。'),button('导出 PDF',()=>fileOperation(async()=>{
    const anonymous=checkbox.checked;commitPendingInput();syncProject();
    const snapshot=structuredClone(project);
    const broken=findBrokenReferences(snapshot,anonymous);if(broken.length)throw new Error(`有 ${broken.length} 处失效引用，请修复后导出。`);
    if(!snapshot.info.title.trim())throw new Error('请填写论文题目。');
    await saveProject();const target=path;if(!target)return;
    const fonts=await invoke<{missing:string[]}>('font_status',{path:target});
    if(fonts.missing.length)throw new Error('导出前请在「论文 → 字体检查」补齐字体：'+fonts.missing.join('、'));
    const output=await pdfPath(snapshot.info.title+(anonymous?'-匿名':''));if(!output)return;
    await invoke('export_project',{path:target,files:generateProject(snapshot,{preview:false,anonymous}),assets:snapshot.assets,anonymous,output});
    closeDialog();info('PDF 已导出。');
  }),'primary'));
}

document.addEventListener('keydown',e=>{if(fileBusy)return;if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='s'){e.preventDefault();void(e.shiftKey?saveCopy():saveProject()).catch(error);}if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='f'){e.preventDefault();findDialog();}if(e.key==='Escape'&&activeBlock)accurate();});
window.addEventListener('beforeunload',e=>{if(!closeApproved&&savedRevision!==project.revision&&path){e.preventDefault();e.returnValue='';}});
mount(project);setZoom(zoom);
if(isDesktop())void import('@tauri-apps/api/window').then(({getCurrentWindow})=>getCurrentWindow().onCloseRequested(async e=>{if(closeApproved)return;e.preventDefault();if(fileBusy)return;try{await fileOperation(async()=>{if(!await preserveCurrent())return;closeApproved=true;await getCurrentWindow().close();});}catch(err){error(err);}}));
