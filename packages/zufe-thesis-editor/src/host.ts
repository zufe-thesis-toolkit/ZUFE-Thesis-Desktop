import { Editor, type JSONContent } from '@tiptap/core';
import { NodeSelection, TextSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { buildExtensions } from './editor';
import { installBubbleMenu } from './bubble';
import { deleteEditorBlock, duplicateEditorBlock, editorBlocks, installBlockHandle, moveEditorBlock } from './blockhandle';
import { replaceAll, replaceCurrent, searchNav, searchStatus, setSearch } from './search';
import { buildRegistry, createSection, normalizeDocument, findBrokenReferences, safeAssetPath, validateProject, type Project, type Section } from './thesis';
import { referenceDisplay } from './workbench/reference-display';
import { shouldOpenReference } from './workbench/reference-trigger';
import { planProjection, type ProjectionAnchor } from './workbench/projection';
import type { Compilation } from './workbench/native';
import type { ThesisCommand, ThesisEditorHandle, ThesisEditorMode, ThesisEditorOptions, ThesisEditorRequest, ThesisEditorState } from './host-types';

const PT_TO_PX = 96 / 72;
const sectionOrder = ['abstract-cn', 'abstract-en', 'body', 'conclusion', 'appendix', 'acknowledgements'];
const sectionNames = { 'abstract-cn': '中文摘要', 'abstract-en': '英文摘要', body: '正文', conclusion: '结论', appendix: '附录', acknowledgements: '致谢' };
function element(tag: string, className: string): HTMLElement { const node = document.createElement(tag); node.className = className; return node; }
function editorDocument(project: Project): JSONContent {
  return { type: 'doc', attrs: { info: project.info, bibliography: project.bibliography }, content: [...project.sections].sort((a, b) => sectionOrder.indexOf(a.kind) - sectionOrder.indexOf(b.kind)).map(section => ({
    type: 'thesisSection', attrs: { id: section.id, kind: section.kind, title: section.title, enabled: section.enabled },
    content: section.content.content?.length ? section.content.content : [{ type: 'paragraph' }],
  })) };
}
function parseAnchor(mapping: Record<string, unknown>): ProjectionAnchor | null {
  const value = (mapping.value ?? mapping) as Record<string, unknown>;
  const point = (mapping.position ?? value.position ?? mapping) as Record<string, unknown>;
  const id = String(value['zufe-editor'] ?? value.id ?? value.blockId ?? '');
  const page = Number(point.page ?? value.page), x = Number(point.x ?? value.x), y = Number(point.y ?? value.y);
  if (!id || !Number.isInteger(page) || page < 1 || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  return { id, page, x, y, edge: String(value.role ?? value.edge ?? value.phase ?? 'start') };
}

/** A document surface only. Oleafly owns the application shell, dialogs and settings. */
export function mountThesisEditor(container: HTMLElement, options: ThesisEditorOptions): ThesisEditorHandle {
  let project = validateProject(options.project);
  let compilation: Compilation | null = null;
  let mode: ThesisEditorMode = 'accurate';
  let fallbackReason: string | null = null;
  let selecting = false;
  let autoFit = true;
  let activeBlock: string | null = null;
  let zoom = 1;
  let destroyed = false;
  let deferredRender = false;
  let editor!: Editor;
  let registry = buildRegistry(project);
  let brokenReferences = findBrokenReferences(project).length;
  const projectionKey = new PluginKey<{ ids: string[]; numbers: Record<string, string> }>('thesisProjection');
  const instanceId = crypto.randomUUID();
  const events = new AbortController();
  const root = element('div', 'zufe-thesis-editor');
  const pages = element('div', 'zufe-pages');
  const loading = element('div', 'zufe-page-loading'); loading.textContent = '正在准备论文页面…'; loading.setAttribute('role', 'status');
  const sheet = element('div', 'zufe-sheet');
  const host = element('div', 'zufe-content'); sheet.append(host); sheet.hidden = true; root.append(loading, pages, sheet); container.append(root);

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
      references: registry.map(target => ({ ...target })), brokenReferences, mode, fallbackReason, search: searchStatus(editor),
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
    { title: '引用图表与章节', keywords: 'reference 引用', run: () => request('reference') },
    { title: '引用文献', keywords: 'citation bibliography 文献', run: () => request('citation') },
  ];
  editor = new Editor({
    element: host, content: editorDocument(project), editable: options.editable ?? true,
    extensions: buildExtensions(slashItems, true, { renderMath: options.renderMath, onStructureRejected: message => report(new Error(message)) }),
    onUpdate: changed,
    onSelectionUpdate: () => { syncProjection(); notifyState(); options.onSelection?.(state()); },
    onTransaction: () => { if (editor && deferredRender && !editor.view.composing) renderPages(); },
    editorProps: {
      attributes: { 'data-zufe-editor': instanceId, 'aria-label': '论文正文' },
      handleTextInput(view, from, _to, text) {
        if (!shouldOpenReference(view.state, from, text, view.composing)) return false;
        queueMicrotask(() => { if (!destroyed) request('citation'); }); return true;
      },
      handleKeyDown(view, event) {
        if (activeBlock && !view.composing && !event.isComposing && /^Arrow/.test(event.key)) {
          const point = view.state.selection.$head;
          if (event.shiftKey || point.parentOffset === 0 || point.parentOffset === point.parent.content.size) enterFallback('正在局部选择相邻内容，完成后可返回论文页面。');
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
  editor.registerPlugin(new Plugin({
    key: projectionKey,
    state: {
      init: () => ({ ids: [], numbers: {} }),
      apply: (tr, value) => tr.getMeta(projectionKey) ?? value,
    },
    props: {
      decorations(state) {
        const active = projectionKey.getState(state)!;
        const decorations: Decoration[] = [];
        state.doc.forEach((section, offset) => {
          let visible = false;
          section.forEach((block, relative) => {
            const id = String(block.attrs.id);
            if (!active.ids.includes(id)) return;
            visible = true; const pos = offset + relative + 1;
            decorations.push(Decoration.node(pos, pos + block.nodeSize, { class: 'zufe-active-block', ...(block.type.name === 'heading' ? { 'data-heading-number': active.numbers[id] ?? '' } : {}) }));
          });
          if (visible) decorations.push(Decoration.node(offset, offset + section.nodeSize, { class: 'zufe-active-section' }));
        });
        return DecorationSet.create(state.doc, decorations);
      },
    },
  }));
  installBubbleMenu(editor, () => request('link')); installBlockHandle(editor, sheet);
  pages.addEventListener('pointerdown', event => {
    if (activeBlock && compilation?.revision === project.revision && event.target instanceof Element && event.target.closest('.zufe-paper-render')) setMode('accurate');
  }, { signal: events.signal });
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
  function allAnchors(): ProjectionAnchor[] { return compilation?.mappings.map(parseAnchor).filter((anchor): anchor is ProjectionAnchor => !!anchor) ?? []; }
  function anchors(): ProjectionAnchor[] { return allAnchors().filter(anchor => !anchor.id.startsWith('field:')); }
  function moveSheet(parent: HTMLElement, first = false): void {
    const before = first ? parent.firstChild : null;
    if (sheet.parentElement === parent && (!first || before === sheet)) return;
    const focused = document.activeElement instanceof HTMLElement && sheet.contains(document.activeElement) ? document.activeElement : null;
    parent.insertBefore(sheet, before);
    if (focused?.isConnected) { focused.focus({ preventScroll: true }); if (focused === editor.view.dom) editor.view.focus(); }
  }
  function decorateBlocks(ids: string[]): void {
    const numbers: Record<string, string> = {};
    for (const id of ids) numbers[id] = compilation?.references.find(reference => reference.label === `sec:${id}`)?.number ?? '';
    const previous = projectionKey.getState(editor.state);
    if (previous && JSON.stringify(previous) === JSON.stringify({ ids, numbers })) return;
    editor.view.dispatch(editor.state.tr.setMeta(projectionKey, { ids, numbers }).setMeta('addToHistory', false));
  }
  function clearActive(): void { decorateBlocks([]); }
  function clearMasks(): void { pages.querySelectorAll('.zufe-block-mask').forEach(node => node.remove()); }
  function markActive(pos: number): void {
    const node = editor.state.doc.nodeAt(pos);
    decorateBlocks(node?.attrs.id ? [String(node.attrs.id)] : []);
  }
  function markLocalSelection(): void {
    const blocks = editorBlocks(editor.state.doc);
    const selection = editor.state.selection;
    const selected = blocks.filter(block => selection.ranges.some(range => range.$from.pos < block.pos + block.node.nodeSize && range.$to.pos >= block.pos));
    // Keep adjacent paragraphs available for Enter, Backspace and arrow movement.
    const first = Math.max(0, blocks.indexOf(selected[0]) - 1);
    const last = Math.min(blocks.length, blocks.indexOf(selected[selected.length - 1]) + 2);
    decorateBlocks(blocks.slice(first, last).map(block => String(block.node.attrs.id)));
  }
  function enterFallback(reason: string): void {
    mode = 'continuous'; fallbackReason = reason;
    clearMasks(); sheet.classList.remove('zufe-projection'); sheet.style.cssText = '';
    sheet.hidden = false; moveSheet(root, !!compilation); pages.hidden = !compilation; loading.hidden = true;
    sheet.classList.toggle('zufe-local-input', !!compilation);
    if (compilation) markLocalSelection();
    else clearActive();
    notifyState();
  }
  function setMode(next: ThesisEditorMode): void {
    if (next === 'continuous') { enterFallback('正在局部输入，完成后可返回论文页面。'); return; }
    mode = 'accurate'; fallbackReason = null; activeBlock = null; clearActive(); clearMasks();
    sheet.classList.remove('zufe-projection', 'zufe-local-input'); sheet.style.cssText = '';
    moveSheet(root); sheet.hidden = true; pages.hidden = false; loading.hidden = !!compilation; notifyState();
  }
  function blockRect(anchor: ProjectionAnchor, nodeType?: string) {
    const end = allAnchors().find(item => item.id === anchor.id && item.edge === 'end');
    const field = anchor.id.startsWith('field:');
    const width = field && end && end.x > anchor.x ? end.x - anchor.x : anchor.width ?? 453.54;
    const minimum = field ? 22 : nodeType === 'heading' ? 34 : 22.032;
    const height = end?.page === anchor.page && end.y > anchor.y ? end.y - anchor.y : minimum;
    return { x: anchor.x, y: anchor.y, width, height: Math.max(minimum, height) };
  }
  function projectBlock(id: string, pos: number, anchor: ProjectionAnchor): boolean {
    const page = pages.children[anchor.page - 1]; if (!(page instanceof HTMLElement)) return false;
    const end = anchors().find(item => item.id === id && item.edge === 'end');
    if (end && end.page !== anchor.page) { enterFallback('这段内容跨越多页，正在局部输入；完成后返回论文页面。'); return false; }
    const node = editor.state.doc.nodeAt(pos);
    const rect = blockRect(anchor, node?.type.name);
    const returningToPage = mode === 'continuous' || sheet.parentElement !== page;
    mode = 'accurate'; fallbackReason = null; activeBlock = id;
    sheet.hidden = false; pages.hidden = false; loading.hidden = true;
    sheet.classList.remove('zufe-local-input'); sheet.classList.add('zufe-projection'); markActive(pos); moveSheet(page);
    clearMasks();
    const mask = element('div', 'zufe-block-mask'); mask.dataset.blockId = id;
    mask.style.left = `${rect.x * PT_TO_PX * zoom}px`; mask.style.top = `${rect.y * PT_TO_PX * zoom}px`;
    mask.style.width = `${rect.width * PT_TO_PX * zoom}px`; mask.style.height = `${rect.height * PT_TO_PX * zoom}px`; page.append(mask);
    sheet.style.left = `${rect.x * PT_TO_PX * zoom}px`; sheet.style.top = `${rect.y * PT_TO_PX * zoom}px`;
    sheet.style.width = `${rect.width * PT_TO_PX * zoom}px`; sheet.style.minHeight = `${rect.height * PT_TO_PX * zoom}px`;
    sheet.style.setProperty('--zufe-edit-scale', String(zoom));
    sheet.dataset.blockId = id;
    // Reparenting a focused editor preserves its selection but not its visible
    // viewport. Reveal only a newly returned/moved block, after its page geometry
    // is set; normal compilation of the same block must not scroll the reader.
    if (returningToPage) queueMicrotask(() => {
      if (!destroyed && mode === 'accurate' && sheet.parentElement === page && sheet.dataset.blockId === id) sheet.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    });
    return true;
  }
  function syncProjection(relocate = false): void {
    if (!editor || destroyed || selecting || !activeBlock) return;
    const plan = planProjection({ state: editor.state, activeBlockId: activeBlock, revision: project.revision, composing: editor.view.composing, relocate,
      layout: compilation ? { revision: compilation.revision, pageCount: compilation.pages.length, anchors: anchors() } : null });
    if (plan.kind === 'continuous') enterFallback(plan.reason === 'multiple-pages' ? '这段内容跨越多页，正在局部输入；完成后返回论文页面。' : '正在局部输入相邻内容；排版更新后可返回论文页面。');
    else if (plan.kind === 'keep') { if (mode === 'continuous') markLocalSelection(); else markActive(plan.block.pos); }
    else if (plan.kind === 'project') {
      if (!projectBlock(plan.block.id, plan.block.pos, plan.anchor)) enterFallback('此处暂时需要局部输入，完成后可返回论文页面。');
    }
  }
  function focusBlock(id: string): void {
    flush(); let pos = position(id); if (pos < 0) return;
    let node = editor.state.doc.nodeAt(pos)!;
    if (node.type.name === 'thesisSection') { pos++; node = editor.state.doc.nodeAt(pos)!; id = String(node.attrs.id); }
    const containing = editorBlocks(editor.state.doc).find(block => pos >= block.pos && pos < block.pos + block.node.nodeSize);
    if (!containing) return;
    selecting = true;
    editor.view.dispatch(editor.state.tr.setSelection(node.isAtom && NodeSelection.isSelectable(node) ? NodeSelection.create(editor.state.doc, pos) : TextSelection.near(editor.state.doc.resolve(pos + 1))));
    selecting = false; activeBlock = String(containing.node.attrs.id);
    const anchor = compilation?.revision === project.revision ? anchors().find(item => item.id === activeBlock && item.edge !== 'end') : undefined;
    if (anchor) projectBlock(activeBlock, containing.pos, anchor);
    else enterFallback('正在局部输入新内容，排版更新后可返回论文页面。');
    editor.view.focus(); (editor.view.nodeDOM(pos) as HTMLElement | null)?.scrollIntoView?.({ block: 'center' }); notifyState();
  }
  function pageSize(svg: string): { width: number; height: number } {
    const values = /viewBox=["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)["']/.exec(svg);
    return { width: Number(values?.[1]) || 595.28, height: Number(values?.[2]) || 841.89 };
  }
  function fitPages(): void {
    if (!autoFit || !compilation) return;
    const width = Math.max(...compilation.pages.map(svg => pageSize(svg).width), 595.28);
    const available = container.clientWidth - 48;
    if (available > 0) zoom = Math.max(.2, Math.min(1.5, available / (width * PT_TO_PX)));
  }
  function renderPages(): void {
    if (!compilation || destroyed) return;
    if (editor.view.composing) { deferredRender = true; return; }
    deferredRender = false; loading.hidden = true;
    const previousZoom = zoom;
    const readingPage = [...pages.children].findIndex(page => page instanceof HTMLElement && page.offsetTop + page.offsetHeight > root.scrollTop);
    const readingElement = pages.children[readingPage] as HTMLElement | undefined;
    const readingFraction = readingElement?.offsetHeight ? (root.scrollTop - readingElement.offsetTop) / readingElement.offsetHeight : 0;
    fitPages();
    for (const [index, svg] of compilation.pages.entries()) {
      let page = pages.children[index] as HTMLElement | undefined;
      if (!page) { page = element('div', 'zufe-paper'); pages.append(page); }
      page.querySelectorAll(':scope > .zufe-paper-render,:scope > .zufe-block-hit,:scope > .zufe-block-mask').forEach(item => item.remove());
      const rendered = element('div', 'zufe-paper-render'); rendered.setAttribute('aria-hidden', 'true'); rendered.innerHTML = svg; page.prepend(rendered);
      const size = pageSize(svg);
      page.style.width = `${size.width * PT_TO_PX * zoom}px`; page.style.height = `${size.height * PT_TO_PX * zoom}px`;
    }
    const points = allAnchors();
    const emptyLocations = new Map<string, string>();
    const locationKey = (point: ProjectionAnchor) => `${point.page}:${point.x.toFixed(2)}:${point.y.toFixed(2)}`;
    for (const point of points.filter(anchor => anchor.edge !== 'end' && !anchor.id.startsWith('field:'))) {
      const pos = position(point.id); const node = pos >= 0 ? editor.state.doc.nodeAt(pos) : null;
      if (node?.isTextblock && !node.textContent && (!emptyLocations.has(locationKey(point)) || point.id === activeBlock)) emptyLocations.set(locationKey(point), point.id);
    }
    for (const start of points.filter(anchor => anchor.edge !== 'end')) {
      const end = points.find(anchor => anchor.id === start.id && anchor.edge === 'end');
      const field = start.id.startsWith('field:');
      const pos = field ? -1 : position(start.id);
      const node = pos >= 0 ? editor.state.doc.nodeAt(pos) : null;
      const blank = node?.isTextblock && !node.textContent;
      // Several empty paragraphs can legitimately have the same zero-height
      // Typst location. Keep one reachable insertion surface without shifting PDF layout.
      if (blank && emptyLocations.get(locationKey(start)) !== start.id) continue;
      const rect = blockRect(start, node?.type.name);
      for (let pageNumber = start.page; pageNumber <= (end?.page ?? start.page); pageNumber++) {
        const page = pages.children[pageNumber - 1] as HTMLElement | undefined; if (!page) continue;
        const top = pageNumber === start.page ? rect.y : 110;
        const bottom = pageNumber === (end?.page ?? start.page) ? (pageNumber === start.page ? top + rect.height : end!.y) : 760;
        const hit = document.createElement('button'); hit.type = 'button'; hit.className = 'zufe-block-hit'; hit.dataset.blockId = start.id;
        const fieldNames: Record<string, string> = { title: '论文题目', subtitle: '副标题', author: '姓名', 'student-id': '学号', supervisor: '指导教师', department: '学院', major: '专业', class: '班级', date: '日期' };
        const label = field ? `填写${fieldNames[start.id.slice(6)] ?? '论文信息'}` : blank ? '点击填写此处内容' : '编辑论文内容块';
        hit.title = label; hit.setAttribute('aria-label', label);
        if (blank) { hit.classList.add('zufe-empty-hit'); hit.textContent = '点击开始输入'; }
        hit.style.left = `${rect.x * PT_TO_PX * zoom}px`; hit.style.top = `${top * PT_TO_PX * zoom}px`;
        hit.style.width = `${rect.width * PT_TO_PX * zoom}px`; hit.style.height = `${Math.max(18, bottom - top) * PT_TO_PX * zoom}px`;
        hit.onclick = event => {
          if (field) { request('metadata'); return; }
          focusBlock(start.id);
          if (event.detail > 0 && mode === 'accurate' && node?.isTextblock) {
            const point = editor.view.posAtCoords({ left: event.clientX, top: event.clientY });
            const current = position(start.id); const block = current >= 0 ? editor.state.doc.nodeAt(current) : null;
            if (point && block && point.pos > current && point.pos < current + block.nodeSize) editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(editor.state.doc.resolve(point.pos))));
          }
        };
        if (!field) {
          hit.draggable = true; hit.ondragstart = event => event.dataTransfer?.setData('application/x-zufe-block', start.id);
          hit.ondragover = event => event.preventDefault(); hit.ondrop = event => { event.preventDefault(); const id = event.dataTransfer?.getData('application/x-zufe-block'); if (id) dispatch({ type: 'moveBlock', id, before: start.id }); };
        }
        page.append(hit);
      }
    }
    syncProjection(true);
    while (pages.children.length > compilation.pages.length) { const last = pages.lastElementChild!; if (last.contains(sheet)) enterFallback('当前内容正在重新分页。'); last.remove(); }
    if (mode === 'accurate' && !activeBlock) { pages.hidden = false; sheet.hidden = true; }
    if (zoom !== previousZoom && readingElement?.isConnected) root.scrollTop = readingElement.offsetTop + readingFraction * readingElement.offsetHeight;
    updateBadges(); notifyState();
  }
  function setCompilation(next: Compilation | null): void {
    if (next && next.revision !== project.revision) return;
    compilation = next;
    if (next) renderPages();
    else { setMode('accurate'); pages.replaceChildren(); }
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
          if (!['body', 'appendix'].includes(command.kind)) return false;
          const section = createSection(command.kind, command.title ?? (command.kind === 'body' ? '新章节' : sectionNames[command.kind]));
          if (command.kind === 'body') section.content = normalizeDocument({ type: 'doc', content: [
            { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: section.title }] }, { type: 'paragraph' },
          ] });
          const node = editor.schema.nodeFromJSON(editorDocument({ ...project, sections: [section] }).content![0]);
          let insertion = editor.state.doc.content.size;
          editor.state.doc.forEach((existing, offset) => {
            if (insertion === editor.state.doc.content.size && sectionOrder.indexOf(String(existing.attrs.kind)) > sectionOrder.indexOf(command.kind)) insertion = offset;
          });
          editor.view.dispatch(editor.state.tr.insert(insertion, node)); setMode('continuous'); focusBlock(section.id); return true;
        }
        case 'updateSection': {
          const pos = position(command.id), node = pos >= 0 ? editor.state.doc.nodeAt(pos) : null;
          if (node?.type.name !== 'thesisSection' || ('title' in command.patch && node.attrs.kind !== 'body')) return false;
          editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...command.patch, id: node.attrs.id })); return true;
        }
        case 'moveSection': {
          const from = position(command.id), to = position(command.before); if (from < 0 || to < 0 || from === to) return false;
          const node = editor.state.doc.nodeAt(from)!, target = editor.state.doc.nodeAt(to)!;
          if (node.type.name !== 'thesisSection' || !['body', 'appendix'].includes(String(node.attrs.kind)) || target.type !== node.type || node.attrs.kind !== target.attrs.kind) return false;
          const tr = editor.state.tr.delete(from, from + node.nodeSize); tr.insert(tr.mapping.map(to), node); editor.view.dispatch(tr); return true;
        }
        case 'deleteSection': {
          const pos = position(command.id), node = pos >= 0 ? editor.state.doc.nodeAt(pos) : null;
          if (node?.type.name !== 'thesisSection' || !['body', 'appendix'].includes(String(node.attrs.kind)) || editor.state.doc.childCount === 1) return false;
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
  const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { if (compilation && autoFit) renderPages(); });
  resizeObserver?.observe(container);
  updateBadges(); notifyState();
  return {
    editor, getProject: snapshot, getState: state, dispatch, flush,
    setEditable: editable => { editor.setEditable(editable); notifyState(); },
    setCompilation, updateCompilation: setCompilation, setMode, focusBlock,
    setZoom: scale => { autoFit = false; zoom = Math.max(.35, Math.min(2, scale)); root.style.setProperty('--zufe-scale', String(zoom)); renderPages(); },
    destroy: () => { if (destroyed) return; flush(); destroyed = true; resizeObserver?.disconnect(); events.abort(); editor.destroy(); root.remove(); },
  };
}
