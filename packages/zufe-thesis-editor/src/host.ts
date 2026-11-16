import { Editor, type JSONContent } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { buildExtensions } from './editor';
import { installBubbleMenu } from './bubble';
import { deleteEditorBlock, duplicateEditorBlock, editorBlocks, installBlockHandle, moveEditorBlock } from './blockhandle';
import { replaceAll, replaceCurrent, searchNav, searchStatus, setSearch } from './search';
import { buildRegistry, createSection, findBrokenReferences, safeAssetPath, validateProject, type Project, type Section } from './thesis';
import { referenceDisplay } from './workbench/reference-display';
import { shouldOpenReference } from './workbench/reference-trigger';
import { planProjection, type ProjectionAnchor } from './workbench/projection';
import type { Compilation } from './workbench/native';
import type { ThesisCommand, ThesisEditorHandle, ThesisEditorMode, ThesisEditorOptions, ThesisEditorRequest, ThesisEditorState } from './host-types';

const PT_TO_PX = 96 / 72;
const sectionNames = { 'abstract-cn': '中文摘要', 'abstract-en': '英文摘要', body: '正文', conclusion: '结论', appendix: '附录', acknowledgements: '致谢' };
function element(tag: string, className: string): HTMLElement { const node = document.createElement(tag); node.className = className; return node; }
function editorDocument(project: Project): JSONContent {
  return { type: 'doc', attrs: { info: project.info, bibliography: project.bibliography }, content: project.sections.map(section => ({
    type: 'thesisSection', attrs: { id: section.id, kind: section.kind, title: section.title, enabled: section.enabled },
    content: section.content.content?.length ? section.content.content : [{ type: 'paragraph' }],
  })) };
}
function parseAnchor(mapping: Record<string, unknown>): ProjectionAnchor | null {
  const value = (mapping.value ?? mapping) as Record<string, unknown>;
  const point = (mapping.position ?? value.position ?? mapping) as Record<string, unknown>;
  const id = String(value['zufe-editor'] ?? value.id ?? value.blockId ?? '');
  const page = Number(point.page ?? value.page), x = Number(point.x ?? value.x), y = Number(point.y ?? value.y);
  if (!id || id.startsWith('field:') || !Number.isInteger(page) || page < 1 || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { id, page, x, y, edge: String(value.role ?? value.edge ?? value.phase ?? 'start') };
}

/** A document surface only. Oleafly owns the application shell, dialogs and settings. */
export function mountThesisEditor(container: HTMLElement, options: ThesisEditorOptions): ThesisEditorHandle {
  let project = validateProject(options.project);
  let compilation: Compilation | null = null;
  let mode: ThesisEditorMode = 'continuous';
  let activeBlock: string | null = null;
  let zoom = 1;
  let destroyed = false;
  let deferredRender = false;
  let editor!: Editor;
  let registry = buildRegistry(project);
  let brokenReferences = findBrokenReferences(project).length;
  const instanceId = crypto.randomUUID();
  const events = new AbortController();
  const root = element('div', 'zufe-thesis-editor');
  const pages = element('div', 'zufe-pages'); pages.hidden = true;
  const sheet = element('div', 'zufe-sheet');
  const host = element('div', 'zufe-content'); sheet.append(host); root.append(pages, sheet); container.append(root);

  const report = (error: unknown) => options.onError?.(error instanceof Error ? error : new Error(String(error)));
  function request(action: ThesisEditorRequest): void { flush(); options.onRequest?.(action); }
  function snapshot(): Project { return structuredClone(project); }
  function selectedBlock() {
    return editorBlocks(editor.state.doc).find(block => editor.state.selection.from >= block.pos && editor.state.selection.from < block.pos + block.node.nodeSize);
  }
  function state(): ThesisEditorState {
    const block = selectedBlock();
    const node = block?.node;
    return {
      canUndo: editor.can().undo(), canRedo: editor.can().redo(),
      bold: editor.isActive('bold'), italic: editor.isActive('italic'), underline: editor.isActive('underline'), strike: editor.isActive('strike'), code: editor.isActive('code'),
      inTable: editor.isActive('table'), headingLevel: editor.isActive('heading') ? Number(editor.getAttributes('heading').level) : 0,
      selectedBlockId: typeof node?.attrs.id === 'string' ? node.attrs.id : null,
      selection: { from: editor.state.selection.from, to: editor.state.selection.to },
      object: node && ['image', 'table', 'mathBlock', 'codeListing'].includes(node.type.name) ? { id: String(node.attrs.id), type: node.type.name, attrs: { ...node.attrs } } : null,
      references: registry.map(target => ({ ...target })), brokenReferences, mode, search: searchStatus(editor),
    };
  }
  function notifyState(): void { if (editor && !destroyed) options.onState?.(state()); }
  function updateBadges(): void {
    for (const badge of host.querySelectorAll<HTMLElement>('[data-ref]')) {
      const target = registry.find(item => item.id === badge.dataset.ref || item.label === badge.dataset.ref);
      const display = referenceDisplay(target, compilation, project.revision);
      badge.classList.toggle('broken-reference', display.broken); badge.classList.toggle('reference-pending', display.pending);
      badge.title = display.broken ? '引用目标已不存在或未包含在本稿中' : display.pending ? '排版完成后更新编号' : target?.title ?? '';
      if (badge.textContent !== display.text) badge.textContent = display.text;
    }
  }
  function changed(): void {
    const doc = editor.getJSON();
    project.info = structuredClone(doc.attrs!.info); project.bibliography = structuredClone(doc.attrs!.bibliography);
    project.sections = (doc.content ?? []).map(section => ({ ...section.attrs, content: { type: 'doc', content: section.content ?? [] } })) as Section[];
    project.revision++;
    registry = buildRegistry(project); brokenReferences = findBrokenReferences(project).length;
    updateBadges(); syncProjection(); options.onChange?.(snapshot()); notifyState();
  }
  const slashItems = [
    { title: '正文', keywords: '段落 text', run: () => dispatch({ type: 'setParagraph' }) },
    { title: '一级标题', keywords: 'chapter h1 章节', run: () => dispatch({ type: 'heading', level: 1 }) },
    { title: '二级标题', keywords: 'h2 小节', run: () => dispatch({ type: 'heading', level: 2 }) },
    { title: '表格', keywords: 'table 表', run: () => dispatch({ type: 'insertTable' }) },
    { title: '图片', keywords: 'image 图', run: () => request('image') },
    { title: '公式', keywords: 'math equation', run: () => dispatch({ type: 'insertMath', block: true }) },
    { title: '代码', keywords: 'code', run: () => dispatch({ type: 'insertCode' }) },
    { title: '脚注', keywords: 'footnote 注释', run: () => dispatch({ type: 'insertFootnote' }) },
    { title: '引用', keywords: 'reference citation', run: () => request('reference') },
  ];
  editor = new Editor({
    element: host, content: editorDocument(project), editable: options.editable ?? true,
    extensions: buildExtensions(slashItems, true, { renderMath: options.renderMath }),
    onUpdate: changed,
    onSelectionUpdate: () => { syncProjection(); notifyState(); options.onSelection?.(state()); },
    onTransaction: () => { if (editor && deferredRender && !editor.view.composing) renderPages(); },
    editorProps: {
      attributes: { 'data-zufe-editor': instanceId, 'aria-label': '论文正文' },
      handleTextInput(view, from, _to, text) {
        if (!shouldOpenReference(view.state, from, text, view.composing)) return false;
        queueMicrotask(() => { if (!destroyed) request('reference'); }); return true;
      },
      handleKeyDown(view, event) {
        if (activeBlock && !view.composing && !event.isComposing && /^Arrow/.test(event.key)) {
          const point = view.state.selection.$head;
          if (event.shiftKey || point.parentOffset === 0 || point.parentOffset === point.parent.content.size) setMode('continuous');
        }
        return false;
      },
      handlePaste(_view, event) {
        const file = [...event.clipboardData?.files ?? []].find(item => item.type.startsWith('image/'));
        if (!file) return false; void importImage(file).catch(report); return true;
      },
      handleDrop(view, event) {
        const file = [...event.dataTransfer?.files ?? []].find(item => item.type.startsWith('image/'));
        if (!file) return false;
        const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (hit) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(hit.pos))));
        void importImage(file).catch(report); return true;
      },
    },
  });
  installBubbleMenu(editor, () => request('link')); installBlockHandle(editor, sheet);
  host.addEventListener('compositionend', () => requestAnimationFrame(() => {
    if (destroyed) return;
    if (deferredRender) renderPages(); syncProjection();
  }), { signal: events.signal });

  function flush(): Project {
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && (root.contains(focused) || focused.closest<HTMLElement>('.zufe-popup')?.dataset.zufeEditor === instanceId)) {
      focused.dispatchEvent(new Event('zufe:commit-pending', { bubbles: true }));
      if (focused.matches('input,textarea,[contenteditable=true]:not(.ProseMirror)')) focused.blur();
    }
    return snapshot();
  }
  function position(id: string): number {
    let found = -1; editor.state.doc.descendants((node, pos) => { if (node.attrs.id === id) found = pos; }); return found;
  }
  function anchors(): ProjectionAnchor[] { return compilation?.mappings.map(parseAnchor).filter((anchor): anchor is ProjectionAnchor => !!anchor) ?? []; }
  function moveSheet(parent: HTMLElement): void {
    if (sheet.parentElement === parent) return;
    const focused = document.activeElement instanceof HTMLElement && sheet.contains(document.activeElement) ? document.activeElement : null;
    parent.append(sheet);
    if (focused?.isConnected) { focused.focus({ preventScroll: true }); if (focused === editor.view.dom) editor.view.focus(); }
  }
  function clearActive(): void { host.querySelectorAll('.zufe-active-block,.zufe-active-section').forEach(node => node.classList.remove('zufe-active-block', 'zufe-active-section')); }
  function markActive(pos: number): void {
    const dom = editor.view.nodeDOM(pos); if (!(dom instanceof HTMLElement)) return;
    clearActive(); dom.classList.add('zufe-active-block'); dom.closest('section[data-thesis-section]')?.classList.add('zufe-active-section');
  }
  function setMode(next: ThesisEditorMode): void {
    if (next === 'accurate' && !compilation) return;
    mode = next; activeBlock = null; clearActive(); sheet.classList.remove('zufe-projection'); sheet.style.cssText = '';
    moveSheet(root); sheet.hidden = next === 'accurate'; pages.hidden = next !== 'accurate'; notifyState();
  }
  function projectBlock(id: string, pos: number, anchor: ProjectionAnchor): boolean {
    const page = pages.children[anchor.page - 1]; if (!(page instanceof HTMLElement)) return false;
    activeBlock = id; sheet.hidden = false; pages.hidden = false; sheet.classList.add('zufe-projection'); markActive(pos); moveSheet(page);
    sheet.style.left = `${anchor.x * PT_TO_PX * zoom}px`; sheet.style.top = `${anchor.y * PT_TO_PX * zoom}px`;
    sheet.style.width = `${(anchor.width ?? 453.54) * PT_TO_PX * zoom}px`;
    sheet.style.setProperty('--zufe-edit-scale', String(zoom)); return true;
  }
  function syncProjection(relocate = false): void {
    if (!editor || destroyed || !activeBlock) return;
    const plan = planProjection({ state: editor.state, activeBlockId: activeBlock, revision: project.revision, composing: editor.view.composing, relocate,
      layout: compilation ? { revision: compilation.revision, pageCount: compilation.pages.length, anchors: anchors() } : null });
    if (plan.kind === 'continuous') setMode('continuous');
    else if (plan.kind === 'keep') markActive(plan.block.pos);
    else if (plan.kind === 'project' && !projectBlock(plan.block.id, plan.block.pos, plan.anchor)) setMode('continuous');
  }
  function focusBlock(id: string): void {
    flush(); let pos = position(id); if (pos < 0) return;
    let node = editor.state.doc.nodeAt(pos)!;
    if (node.type.name === 'thesisSection') { pos++; node = editor.state.doc.nodeAt(pos)!; id = String(node.attrs.id); }
    const containing = editorBlocks(editor.state.doc).find(block => pos >= block.pos && pos < block.pos + block.node.nodeSize);
    if (!containing) return;
    const anchor = compilation?.revision === project.revision ? anchors().find(item => item.id === containing.node.attrs.id && item.edge !== 'end') : undefined;
    if (mode === 'accurate' && anchor) projectBlock(String(containing.node.attrs.id), containing.pos, anchor);
    else setMode('continuous');
    editor.view.dispatch(editor.state.tr.setSelection(node.isAtom && NodeSelection.isSelectable(node) ? NodeSelection.create(editor.state.doc, pos) : TextSelection.near(editor.state.doc.resolve(pos + 1))));
    editor.view.focus(); (editor.view.nodeDOM(pos) as HTMLElement | null)?.scrollIntoView?.({ block: 'nearest' });
  }
  function renderPages(): void {
    if (!compilation || destroyed) return;
    if (editor.view.composing) { deferredRender = true; return; }
    deferredRender = false;
    for (const [index, svg] of compilation.pages.entries()) {
      let page = pages.children[index] as HTMLElement | undefined;
      if (!page) { page = element('div', 'zufe-paper'); pages.append(page); }
      page.querySelectorAll(':scope > .zufe-paper-render,:scope > .zufe-block-hit').forEach(item => item.remove());
      const rendered = element('div', 'zufe-paper-render'); rendered.innerHTML = svg; page.prepend(rendered);
      const image = rendered.querySelector('svg');
      const width = image?.viewBox?.baseVal.width || 595.28, height = image?.viewBox?.baseVal.height || 841.89;
      page.style.width = `${width * PT_TO_PX * zoom}px`; page.style.height = `${height * PT_TO_PX * zoom}px`;
    }
    const points = anchors();
    for (const start of points.filter(anchor => anchor.edge !== 'end')) {
      const end = points.find(anchor => anchor.id === start.id && anchor.edge === 'end');
      for (let pageNumber = start.page; pageNumber <= (end?.page ?? start.page); pageNumber++) {
        const page = pages.children[pageNumber - 1] as HTMLElement | undefined; if (!page) continue;
        const top = pageNumber === start.page ? start.y : 110;
        const bottom = pageNumber === (end?.page ?? start.page) ? (end?.y ?? top + 28) : 760;
        const hit = document.createElement('button'); hit.type = 'button'; hit.className = 'zufe-block-hit'; hit.title = '编辑此内容块'; hit.setAttribute('aria-label', '编辑论文内容块');
        hit.style.left = `${start.x * PT_TO_PX * zoom}px`; hit.style.top = `${top * PT_TO_PX * zoom}px`;
        hit.style.width = `${453.54 * PT_TO_PX * zoom}px`; hit.style.height = `${Math.max(18, bottom - top) * PT_TO_PX * zoom}px`;
        hit.onclick = event => { if (event.shiftKey) setMode('continuous'); focusBlock(start.id); };
        hit.draggable = true; hit.ondragstart = event => event.dataTransfer?.setData('application/x-zufe-block', start.id);
        hit.ondragover = event => event.preventDefault(); hit.ondrop = event => { event.preventDefault(); const id = event.dataTransfer?.getData('application/x-zufe-block'); if (id) dispatch({ type: 'moveBlock', id, before: start.id }); };
        page.append(hit);
      }
    }
    syncProjection(true);
    while (pages.children.length > compilation.pages.length) { const last = pages.lastElementChild!; if (last.contains(sheet)) setMode('continuous'); last.remove(); }
    updateBadges();
  }
  function setCompilation(next: Compilation | null): void {
    if (next && next.revision !== project.revision) return;
    compilation = next; if (next) renderPages(); else { setMode('continuous'); pages.replaceChildren(); }
    updateBadges(); notifyState();
  }
  async function importImage(file: File): Promise<void> {
    let bookmark = editor.state.selection.getBookmark();
    const map = ({ transaction }: { transaction: import('@tiptap/pm/state').Transaction }) => { bookmark = bookmark.map(transaction.mapping); };
    editor.on('transaction', map);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer()); if (destroyed) return;
      const extension = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/svg+xml': 'svg', 'image/webp': 'webp' } as Record<string, string>)[file.type];
      if (!extension) throw new Error('图片支持 PNG、JPEG、SVG 和 WebP。');
      let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
      const base64 = btoa(binary), path = `assets/${crypto.randomUUID()}.${extension}`;
      const current = editor.state.selection;
      const tr = editor.state.tr.setSelection(bookmark.resolve(editor.state.doc)).replaceSelectionWith(editor.schema.nodes.image.create({ id: crypto.randomUUID(), path, src: `data:${file.type};base64,${base64}`, width: 80 }));
      tr.setSelection(current.map(tr.doc, tr.mapping)); project.assets[path] = base64; editor.view.dispatch(tr);
    } finally { editor.off('transaction', map); }
  }

  function dispatch(command: ThesisCommand): boolean {
    if (destroyed) return false;
    try {
      flush();
      const chain = editor.chain().focus();
      switch (command.type) {
        case 'undo': return editor.commands.undo();
        case 'redo': return editor.commands.redo();
        case 'setParagraph': return chain.setParagraph().run();
        case 'heading': return chain.setHeading({ level: command.level }).run();
        case 'bold': return chain.toggleBold().run();
        case 'italic': return chain.toggleItalic().run();
        case 'underline': return chain.toggleUnderline().run();
        case 'strike': return chain.toggleStrike().run();
        case 'bulletList': return chain.toggleBulletList().run();
        case 'orderedList': return chain.toggleOrderedList().run();
        case 'blockquote': return chain.toggleBlockquote().run();
        case 'insertReference': return chain.insertContent(('targets' in command ? command.targets : [command.target]).map(target => ({ type: 'reference', attrs: { target } }))).run();
        case 'insertMath': return chain.insertContent({ type: command.block === false ? 'mathInline' : 'mathBlock', attrs: { src: command.source ?? 'x^2' } }).run();
        case 'insertCode': return chain.insertContent({ type: 'codeListing', attrs: { language: command.language ?? 'text', caption: command.caption ?? '' }, content: command.source ? [{ type: 'text', text: command.source }] : [] }).run();
        case 'insertFootnote': return chain.insertContent({ type: 'footnote', attrs: { content: command.content ?? '' } }).run();
        case 'insertTable': return chain.insertTable({ rows: Math.max(1, command.rows ?? 3), cols: Math.max(1, command.cols ?? 3), withHeaderRow: command.header ?? true }).run();
        case 'insertImage': {
          if (!safeAssetPath(command.path)) throw new Error('图片必须位于项目 assets 目录。');
          if (command.base64) project.assets[command.path] = command.base64;
          return chain.insertContent({ type: 'image', attrs: { id: crypto.randomUUID(), src: command.src, path: command.path, caption: command.caption ?? '', alt: command.caption ?? '', width: command.width ?? 80 } }).run();
        }
        case 'updateInfo': {
          const info = { ...project.info, ...command.patch };
          if (info.degree !== 'bachelor') info.reportStyle = 0;
          validateProject({ ...project, info }); editor.view.dispatch(editor.state.tr.setDocAttribute('info', info)); return true;
        }
        case 'setBibliography': {
          validateProject({ ...project, bibliography: command.entries });
          editor.view.dispatch(editor.state.tr.setDocAttribute('bibliography', structuredClone(command.entries))); return true;
        }
        case 'updateObject': {
          const pos = command.id ? position(command.id) : selectedBlock()?.pos ?? -1; if (pos < 0) return false;
          const node = editor.state.doc.nodeAt(pos)!;
          if (!['image', 'table', 'mathBlock', 'codeListing'].includes(node.type.name)) return false;
          const attrs: Record<string, unknown> = { ...node.attrs, ...command.attrs, id: node.attrs.id };
          if (node.type.name === 'image' && 'caption' in command.attrs) attrs.alt = command.attrs.caption;
          editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, attrs)); return true;
        }
        case 'addSection': {
          const section = createSection(command.kind, command.title ?? sectionNames[command.kind]);
          const node = editor.schema.nodeFromJSON(editorDocument({ ...project, sections: [section] }).content![0]);
          editor.view.dispatch(editor.state.tr.insert(editor.state.doc.content.size, node)); setMode('continuous'); focusBlock(section.id); return true;
        }
        case 'updateSection': {
          const pos = position(command.id), node = pos >= 0 ? editor.state.doc.nodeAt(pos) : null;
          if (node?.type.name !== 'thesisSection') return false;
          editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...command.patch, id: node.attrs.id })); return true;
        }
        case 'moveSection': {
          const from = position(command.id), to = position(command.before); if (from < 0 || to < 0 || from === to) return false;
          const node = editor.state.doc.nodeAt(from)!, target = editor.state.doc.nodeAt(to)!;
          if (node.type.name !== 'thesisSection' || target.type !== node.type || node.attrs.kind !== target.attrs.kind) return false;
          const tr = editor.state.tr.delete(from, from + node.nodeSize); tr.insert(tr.mapping.map(to), node); editor.view.dispatch(tr); return true;
        }
        case 'deleteSection': {
          const pos = position(command.id), node = pos >= 0 ? editor.state.doc.nodeAt(pos) : null;
          if (node?.type.name !== 'thesisSection' || editor.state.doc.childCount === 1) return false;
          editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize)); return true;
        }
        case 'moveBlock': {
          const tr = moveEditorBlock(editor.state, position(command.id), position(command.before)); if (!tr) return false; editor.view.dispatch(tr); return true;
        }
        case 'duplicateBlock': case 'deleteBlock': {
          const pos = command.id ? position(command.id) : selectedBlock()?.pos ?? -1;
          const tr = command.type === 'duplicateBlock' ? duplicateEditorBlock(editor.state, pos) : deleteEditorBlock(editor.state, pos);
          if (!tr) return false; editor.view.dispatch(tr); return true;
        }
        case 'setLink': return command.href ? chain.setLink({ href: command.href }).run() : chain.unsetLink().run();
        case 'color': return command.value ? chain.setColor(command.value).run() : chain.unsetColor().run();
        case 'highlight': return command.value ? chain.setHighlight({ color: command.value }).run() : chain.unsetHighlight().run();
        case 'find': setMode('continuous'); setSearch(editor, command.query); notifyState(); return true;
        case 'findNext': searchNav(editor, command.direction ?? 1); notifyState(); return true;
        case 'replace': if (command.all) replaceAll(editor, command.replacement); else replaceCurrent(editor, command.replacement); notifyState(); return true;
      }
    } catch (error) { report(error); return false; }
  }
  updateBadges(); notifyState();
  return {
    editor, getProject: snapshot, getState: state, dispatch, flush,
    setEditable: editable => { editor.setEditable(editable); notifyState(); },
    setCompilation, updateCompilation: setCompilation, setMode, focusBlock,
    setZoom: scale => { zoom = Math.max(.35, Math.min(2, scale)); root.style.setProperty('--zufe-scale', String(zoom)); renderPages(); },
    destroy: () => { if (destroyed) return; flush(); destroyed = true; events.abort(); editor.destroy(); root.remove(); },
  };
}
