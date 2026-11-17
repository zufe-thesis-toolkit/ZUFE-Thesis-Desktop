import type { Editor } from '@tiptap/core';
import { NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state';
import type { Mapping } from '@tiptap/pm/transform';
import { editorBlocks, moveEditorBlock } from '../blockhandle';
import type { Project, ThesisInfo } from '../thesis';
import type { ThesisEditorRequest } from '../host-types';
import type { ThesisEditorOptions } from '../host-types';
import type { Compilation } from './native';
import { createPageInput } from './page-input';
import { createCoverPage } from './cover-page';
import { paintPreedit } from './page-preedit';
import { LivePageText } from './page-live-text';
import { glyphCaret, hitGlyph, lineEdgePosition, mapPageGlyphs, selectionRects, verticalGlyphPosition, type CaretPoint, type PageGlyph, type PagePosition } from './page-geometry';

const PX = 96 / 72;
interface Anchor { id: string; page: number; x: number; y: number; edge: string; height: number; fontSize: number; fontFamily: string; baselineOffset?: number }
interface BlockRect { id: string; page: number; x: number; y: number; width: number; height: number }
interface SurfaceOptions {
  container: HTMLElement; root: HTMLElement; pages: HTMLElement; loading: HTMLElement; editor: Editor;
  getProject(): Project;
  onRequest(request: ThesisEditorRequest): void;
  onInfo(patch: Partial<ThesisInfo>): void;
  onError(error: unknown): void;
  onImage(file: File): void;
  onMoveToSection(id: string, sectionId: string): void;
  renderDatePicker?: ThesisEditorOptions['renderDatePicker'];
  onInputPaint?: ThesisEditorOptions['onInputPaint'];
}
export interface PageSurface {
  applyTransaction(transaction: Transaction, revision: number): void;
  refreshSelection(): void;
  setCompilation(compilation: Compilation | null): void;
  setZoom(zoom: number): void;
  focusInput(): void;
  focusBlock(id: string): void;
  focusCover(): void;
  flush(): void;
  destroy(): void;
}
function div(className: string): HTMLDivElement { const node = document.createElement('div'); node.className = className; return node; }
function style(node: HTMLElement, property: 'left' | 'top' | 'height' | 'width', value: number): void {
  const pixels = `${value}px`;
  if (node.style[property] !== pixels) node.style[property] = pixels;
}
function anchor(mapping: Record<string, unknown>): Anchor | null {
  const value = (mapping.value ?? mapping) as Record<string, unknown>;
  const point = (mapping.position ?? value.position ?? mapping) as Record<string, unknown>;
  const id = String(value['zufe-editor'] ?? value.id ?? value.blockId ?? '');
  const page = Number(point.page ?? value.page), x = Number(point.x ?? value.x), y = Number(point.y ?? value.y);
  return id && Number.isInteger(page) && page > 0 && Number.isFinite(x) && Number.isFinite(y)
    ? { id, page, x, y, edge: String(value.role ?? value.edge ?? value.phase ?? 'start'), height: Number(value.height) || 12, fontSize: Number(value.fontSize) || 12, fontFamily: String(value.fontFamily ?? ''), baselineOffset: typeof value.baselineOffset === 'number' ? value.baselineOffset : undefined } : null;
}
function pageSize(svg: string) {
  const values = /viewBox=["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)["']/.exec(svg);
  return { width: Number(values?.[1]) || 595.28, height: Number(values?.[2]) || 841.89 };
}

/** The SVG is never hidden, replaced by HTML text, or restyled on focus.
 * Only caret/selection/drag affordances are layered on compiler coordinates. */
export function createPageSurface(options: SurfaceOptions): PageSurface {
  const { root, pages, editor, container, loading } = options;
  const events = new AbortController();
  let compilation: Compilation | null = null;
  let preparedCompilation: Compilation | null = null;
  const liveText = new LivePageText();
  let glyphs: PageGlyph[] = [];
  let points: Anchor[] = [];
  let blocks: BlockRect[] = [];
  const history = new Map<number, Mapping>();
  const pendingInputs = new Map<number, number>();
  let inputStartedAt: number | null = null;
  let scale = 1, autoFit = true, destroyed = false;
  let affinity: -1 | 1 = 1;
  let selecting: { pointerId: number; anchor: number } | null = null;
  let preferredX: number | undefined;
  const provisionalCarets = new Map<string, CaretPoint>();
  let compositionText = '';
  let dragId: string | null = null;
  let dropTarget: { id: string; after: boolean } | null = null;
  let pointerDrag: { id: string; pointerId: number; x: number; y: number; active: boolean } | null = null;
  let sectionDrop: HTMLElement | null = null;
  let pointerPosition: { x: number; y: number } | null = null;
  let scrollFrame: number | null = null;
  let suppressGripClick: { id: string; until: number } | null = null;
  const caret = div('zufe-page-caret'); caret.hidden = true;
  const preedit = div('zufe-page-preedit'); preedit.hidden = true;
  const dropLine = div('zufe-page-drop'); dropLine.hidden = true;
  const cover = createCoverPage({ getInfo: () => options.getProject().info, onChange: options.onInfo, onEditingChanged: () => refreshSelection(), renderDatePicker: options.renderDatePicker,
    onHistory: redo => { if (redo) editor.commands.redo(); else editor.commands.undo(); },
  });
  const renderedSources = new WeakMap<HTMLElement, string>();
  const blockElements = new Map<string, { hit: HTMLElement; grip: HTMLButtonElement | null }>();
  const input = createPageInput(editor, {
    onSelectionChanged(change) { if (!change.preserveVerticalColumn) preferredX = undefined; refreshSelection(); },
    onComposition(value) { compositionText = value.active ? value.text : ''; refreshSelection(); },
    onMoveVertical(direction, extend) {
      const positions = navigationPositions();
      preferredX ??= currentCaret()?.x;
      const target = verticalGlyphPosition(positions, editor.state.selection.head, direction, preferredX);
      if (target !== null) select(extend ? editor.state.selection.anchor : target, target);
    },
    onHomeEnd(edge, extend) {
      const target = lineEdgePosition(navigationPositions(), editor.state.selection.head, edge);
      if (target !== null) select(extend ? editor.state.selection.anchor : target, target);
    },
    onRequestReference: () => options.onRequest('citation'),
  });
  root.append(input.element);
  if (options.onInputPaint) for (const type of ['beforeinput', 'keydown', 'paste', 'cut', 'compositionend']) {
    input.element.addEventListener(type, () => { inputStartedAt = performance.now(); }, { capture: true, signal: events.signal });
  }
  function position(id: string): number {
    let found = -1; editor.state.doc.descendants((node, pos) => { if (node.attrs.id === id) found = pos; }); return found;
  }
  function select(from: number, to = from): void {
    const { doc } = editor.state;
    const clamp = (value: number) => Math.max(0, Math.min(doc.content.size, value));
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.between(doc.resolve(clamp(from)), doc.resolve(clamp(to)))));
  }
  function setBlockSelection(id: string): void {
    let pos = position(id); if (pos < 0) return;
    let node = editor.state.doc.nodeAt(pos)!;
    if (node.type.name === 'thesisSection') { pos++; node = editor.state.doc.nodeAt(pos)!; }
    editor.view.dispatch(editor.state.tr.setSelection(node.isAtom && NodeSelection.isSelectable(node)
      ? NodeSelection.create(editor.state.doc, pos) : TextSelection.near(editor.state.doc.resolve(pos + 1))));
  }
  function pageElement(page: number): HTMLElement | undefined { return pages.children[page - 1] as HTMLElement | undefined; }
  function locate(node: HTMLElement, point: { page: number; x: number; y: number; width?: number; height: number }) {
    const page = pageElement(point.page); if (!page) { node.hidden = true; return; }
    if (node.parentElement !== page) page.append(node);
    if (node.hidden) node.hidden = false;
    style(node, 'left', point.x * PX * scale); style(node, 'top', point.y * PX * scale);
    style(node, 'height', point.height * PX * scale);
    if (point.width !== undefined) style(node, 'width', point.width * PX * scale);
  }
  function emptyCaret(id: string, pos: number): CaretPoint | null {
    const point = points.find(point => point.id === id && point.edge === 'caret');
    if (point) return { ...point, font: compilation?.layout?.fonts.find(font => font.family.toLowerCase() === point.fontFamily.toLowerCase())?.id ?? -1, position: pos + 1 };
    return provisionalCarets.get(id) ?? null;
  }
  function navigationPositions(): PagePosition[] {
    const empty = editorBlocks(editor.state.doc).flatMap(block => {
      if (!block.node.isTextblock || block.node.content.size) return [];
      const point = emptyCaret(String(block.node.attrs.id), block.pos);
      return point ? [{ ...point, from: block.pos + 1, to: block.pos + 1, width: 0, baselineX: point.x, baselineY: point.y + (point.baselineOffset ?? point.height * .8), advanceX: 0 }] : [];
    });
    return [...glyphs, ...empty];
  }
  function currentCaret(): CaretPoint | null {
    const selection = editor.state.selection;
    if (selection instanceof NodeSelection) return null;
    const selected = editorBlocks(editor.state.doc).find(block => selection.head >= block.pos && selection.head <= block.pos + block.node.nodeSize);
    if (!selected) return null;
    const id = String(selected.node.attrs.id);
    // A split paragraph's old suffix still has its former visual coordinates.
    // It must not win over the new paragraph's insertion point.
    return glyphCaret(glyphs.filter(glyph => glyph.blockId === id), selection.head, affinity)
      ?? emptyCaret(id, selected.pos);
  }
  function refreshSelection(): void {
    if (destroyed) return;
    pages.querySelectorAll('.zufe-page-selection').forEach(node => node.remove());
    const selection = editor.state.selection;
    if (!selection.empty) for (const rect of selectionRects(glyphs, selection.from, selection.to)) locate(div('zufe-page-selection'), rect);
    const focused = document.activeElement === input.element && !cover.isEditing;
    const point = currentCaret();
    if (point) {
      locate(caret, { ...point, width: 1.5 / (PX * scale) }); caret.hidden = !focused || !selection.empty;
      const page = pageElement(point.page)!;
      input.setPosition(page.offsetLeft + point.x * PX * scale, page.offsetTop + point.y * PX * scale, point.height * PX * scale);
      locate(preedit, point);
      const font = compilation?.layout?.fonts.find(font => font.id === point.font);
      const family = point.fontFamily || font?.family;
      paintPreedit(preedit, compositionText, { ...point, fontWeight: font?.weight, fontStyle: font?.style }, family ? `'ZUFE ${family}', '${family}', serif` : 'var(--zufe-paper-fonts)', PX * scale);
    } else { caret.hidden = true; preedit.hidden = true; }
  }
  input.element.addEventListener('focus', refreshSelection, { signal: events.signal });
  input.element.addEventListener('blur', refreshSelection, { signal: events.signal });
  function focusInput(): void { cover.deactivate(); input.focus(); refreshSelection(); }
  function focusBlock(id: string): void {
    affinity = 1; setBlockSelection(id); focusInput();
    const selected = editorBlocks(editor.state.doc).find(block => editor.state.selection.from >= block.pos && editor.state.selection.from < block.pos + block.node.nodeSize);
    const rect = blocks.find(block => block.id === selected?.node.attrs.id);
    const page = rect && pageElement(rect.page);
    if (rect && page) reveal(page.offsetTop + rect.y * PX * scale, Math.min(rect.height, 24) * PX * scale);
  }
  function reveal(top: number, height: number): void {
    const bottom = root.scrollTop + root.clientHeight;
    if (top < root.scrollTop + 12) root.scrollTop = Math.max(0, top - 12);
    else if (root.clientHeight && top + height > bottom - 12) root.scrollTop = Math.max(0, top - 12);
  }
  function pagePoint(event: MouseEvent): { page: number; x: number; y: number } | null {
    const target = pointerDrag?.active || selecting ? document.elementFromPoint?.(event.clientX, event.clientY) ?? event.target : event.target;
    const element = target instanceof Element ? target.closest<HTMLElement>('.zufe-paper') : null;
    let page = element;
    if (!page || !pages.contains(page)) page = [...pages.children].find(child => {
      const rect = child.getBoundingClientRect(); return event.clientY >= rect.top && event.clientY <= rect.bottom && event.clientX >= rect.left && event.clientX <= rect.right;
    }) as HTMLElement | undefined ?? null;
    if (!page && (pointerDrag?.active || selecting)) {
      const candidates = [...pages.children].filter(child => { const rect = child.getBoundingClientRect(); return event.clientX >= rect.left - 40 && event.clientX <= rect.right + 40; });
      page = candidates.sort((a,b) => {
        const distance = (element: Element) => { const box = element.getBoundingClientRect(); return Math.max(box.top-event.clientY,0,event.clientY-box.bottom); };
        return distance(a)-distance(b);
      })[0] as HTMLElement | undefined ?? null;
    }
    if (!page) return null;
    const rect = page.getBoundingClientRect();
    return { page: [...pages.children].indexOf(page) + 1, x: (event.clientX - rect.left) / (PX * scale), y: (event.clientY - rect.top) / (PX * scale) };
  }
  function pointerHit(event: MouseEvent) {
    const point = pagePoint(event); if (!point) return null;
    const element = selecting ? document.elementFromPoint?.(event.clientX,event.clientY) ?? event.target : event.target;
    const target = element instanceof Element ? element.closest<HTMLElement>('.zufe-block-hit')?.dataset.blockId : undefined;
    const pos = target ? position(target) : -1, node = pos >= 0 ? editor.state.doc.nodeAt(pos) : null;
    const pool = node ? navigationPositions().filter(glyph => glyph.from > pos && glyph.to < pos + node.nodeSize) : navigationPositions();
    const hit = hitGlyph(pool, point.page, point.x, point.y);
    return { point, hit, target };
  }
  pages.addEventListener('pointerdown', event => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button,.zufe-cover-hit,.zufe-cover-editor'))) return;
    const found = pointerHit(event); if (!found) return;
    event.preventDefault(); preferredX = undefined;
    const blockPos = found.target ? position(found.target) : -1;
    const block = blockPos >= 0 ? editor.state.doc.nodeAt(blockPos) : null;
    if (block?.isAtom && found.target) setBlockSelection(found.target);
    else if (found.hit) {
      affinity = found.hit.affinity;
      const from = event.shiftKey ? editor.state.selection.anchor : found.hit.position;
      select(from, found.hit.position); selecting = { pointerId: event.pointerId, anchor: from };
      pages.setPointerCapture?.(event.pointerId);
    } else if (found.target) setBlockSelection(found.target);
    focusInput();
  }, { signal: events.signal });
  pages.addEventListener('pointermove', event => {
    if (!selecting || selecting.pointerId !== event.pointerId) return;
    const found = pointerHit(event); if (!found?.hit) return;
    affinity = found.hit.affinity; select(selecting.anchor, found.hit.position);
    pointerPosition = { x:event.clientX,y:event.clientY }; scheduleAutoScroll();
  }, { signal: events.signal });
  const stopSelecting = () => { selecting = null; if (!pointerDrag) stopAutoScroll(); };
  pages.addEventListener('pointerup', stopSelecting, { signal: events.signal });
  pages.addEventListener('pointercancel', stopSelecting, { signal: events.signal });
  pages.addEventListener('dblclick', event => {
    if (event.target instanceof Element && event.target.closest('.zufe-cover-hit,button')) return;
    const found = pointerHit(event); if (!found) return;
    const blockPos = found.target ? position(found.target) : -1;
    if (blockPos >= 0 && editor.state.doc.nodeAt(blockPos)?.isAtom) { setBlockSelection(found.target!); options.onRequest('object'); return; }
    if (!found.hit) return;
    const point = editor.state.doc.resolve(found.hit.position);
    if (!point.parent.isTextblock) { options.onRequest('object'); return; }
    const text = point.parent.textBetween(0, point.parent.content.size, '', '\uFFFC');
    const segments = [...new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)];
    const word = segments.find(item => item.index <= point.parentOffset && item.index + item.segment.length > point.parentOffset);
    if (word) select(point.start() + word.index, point.start() + word.index + word.segment.length);
  }, { signal: events.signal });

  function clearDrop(): void { dropTarget = null; dropLine.hidden = true; sectionDrop?.classList.remove('zufe-section-drop-active'); sectionDrop = null; }
  function updateDrop(event: MouseEvent): void {
    clearDrop();
    pointerPosition = { x:event.clientX,y:event.clientY };
    const target = document.elementFromPoint?.(event.clientX, event.clientY);
    sectionDrop = target?.closest<HTMLElement>('[data-zufe-section-drop]') ?? null;
    if (sectionDrop) { stopAutoScroll(); sectionDrop.classList.add('zufe-section-drop-active'); return; }
    const point = pagePoint(event); if (!point) { stopAutoScroll(); return; }
    const candidates = blocks.filter(block => block.page === point.page && block.id !== dragId);
    if (!candidates.length) return;
    // Choose an insertion edge, not the centre of an arbitrarily tall block.
    const edges = candidates.flatMap(block => [{ block, after: false, y: block.y }, { block, after: true, y: block.y + block.height }]);
    const nearestEdge = edges.reduce((a, b) => Math.abs(point.y - a.y) <= Math.abs(point.y - b.y) ? a : b);
    const nearest = nearestEdge.block, after = nearestEdge.after;
    dropTarget = { id: nearest.id, after };
    locate(dropLine, { ...nearest, y: nearest.y + (after ? nearest.height : 0), height: 1.4 });
    scheduleAutoScroll();
  }
  function stopAutoScroll(): void {
    if (scrollFrame !== null) cancelAnimationFrame(scrollFrame);
    scrollFrame = null; pointerPosition = null;
  }
  function scheduleAutoScroll(): void {
    if (scrollFrame !== null || typeof requestAnimationFrame === 'undefined' || (!pointerDrag?.active && !selecting)) return;
    scrollFrame = requestAnimationFrame(() => {
      scrollFrame = null;
      if (!pointerPosition || (!pointerDrag?.active && !selecting)) return;
      const viewport = root.getBoundingClientRect(), edge = 44;
      const y = pointerPosition.y;
      const delta = y < viewport.top+edge ? -Math.min(20,(viewport.top+edge-y)/2) : y > viewport.bottom-edge ? Math.min(20,(y-viewport.bottom+edge)/2) : 0;
      if (!delta || !root.clientHeight) return;
      const before = root.scrollTop; root.scrollTop += delta;
      if (root.scrollTop === before) return;
      const event = new MouseEvent('pointermove',{clientX:pointerPosition.x,clientY:pointerPosition.y});
      if (pointerDrag?.active) updateDrop(event);
      else if (selecting) { const hit = pointerHit(event)?.hit; if (hit && editor.state.selection.head !== hit.position) { affinity=hit.affinity; select(selecting.anchor,hit.position); } }
      scheduleAutoScroll();
    });
  }
  function cancelDrag(): void { pointerDrag = null; dragId = null; stopAutoScroll(); clearDrop(); render(); }
  function commitDrop(id: string): void {
    if (sectionDrop?.dataset.zufeSectionDrop) options.onMoveToSection(id, sectionDrop.dataset.zufeSectionDrop);
    else if (dropTarget) {
      const from = position(id), target = position(dropTarget.id);
      const node = target >= 0 ? editor.state.doc.nodeAt(target) : null;
      const tr = node && moveEditorBlock(editor.state, from, target + (dropTarget.after ? node.nodeSize : 0));
      if (tr) { editor.view.dispatch(tr); focusInput(); }
    }
    dragId = null; clearDrop();
  }
  document.addEventListener('pointermove', event => {
    if (!pointerDrag || pointerDrag.pointerId !== event.pointerId) return;
    if (!pointerDrag.active && Math.hypot(event.clientX - pointerDrag.x, event.clientY - pointerDrag.y) < 4) return;
    pointerDrag.active = true; dragId = pointerDrag.id; event.preventDefault(); updateDrop(event);
  }, { signal: events.signal });
  document.addEventListener('pointerup', event => {
    if (!pointerDrag || pointerDrag.pointerId !== event.pointerId) return;
    const moved = pointerDrag.active, id = pointerDrag.id;
    if (moved) { updateDrop(event); commitDrop(id); suppressGripClick={id,until:performance.now()+250}; }
    pointerDrag = null; stopAutoScroll();
    render();
  }, { signal: events.signal });
  document.addEventListener('pointercancel', cancelDrag, { signal: events.signal });
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && pointerDrag) { event.preventDefault(); cancelDrag(); } }, { signal: events.signal });
  window.addEventListener('blur', () => { if (pointerDrag) cancelDrag(); stopSelecting(); }, { signal: events.signal });
  pages.addEventListener('dragover', event => {
    if (!dragId && !event.dataTransfer?.types.includes('application/x-zufe-block')) return;
    event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    updateDrop(event);
  }, { signal: events.signal });
  pages.addEventListener('drop', event => {
    const id = event.dataTransfer?.getData('application/x-zufe-block') || dragId;
    if (id && dropTarget) {
      event.preventDefault(); commitDrop(id);
    } else {
      const image = [...event.dataTransfer?.files ?? []].find(file => file.type.startsWith('image/'));
      if (image) { event.preventDefault(); options.onRequest('resource'); }
    }
    dragId = null; clearDrop();
  }, { signal: events.signal });
  pages.addEventListener('dragend', () => { dragId = null; clearDrop(); }, { signal: events.signal });
  pages.addEventListener('dragleave', event => { if (!pages.contains(event.relatedTarget as Node | null)) clearDrop(); }, { signal: events.signal });

  function buildBlocks(): void {
    blocks = [];
    for (const start of points.filter(point => point.edge === 'start' && !point.id.startsWith('field:'))) {
      const pos = position(start.id); if (pos < 0) continue;
      const node = editor.state.doc.nodeAt(pos); if (!node || node.type.name === 'thesisSection') continue;
      const end = points.find(point => point.id === start.id && point.edge === 'end');
      for (let page = start.page; page <= (end?.page ?? start.page); page++) {
        const pageGlyphs = glyphs.filter(glyph => glyph.blockId === start.id && glyph.page === page);
        const empty = emptyCaret(start.id, pos);
        const top = pageGlyphs.length ? Math.min(...pageGlyphs.map(glyph => glyph.y)) : empty?.page === page ? empty.y : page === start.page ? start.y : 90;
        const bottom = pageGlyphs.length ? Math.max(...pageGlyphs.map(glyph => glyph.y + glyph.height)) : empty?.page === page ? empty.y + empty.height : end?.page === page ? Math.max(end.y, top + 14) : 755;
        const objectTop = node.isTextblock ? top : Math.min(top, page === start.page ? start.y : top);
        const objectBottom = node.isTextblock ? bottom : Math.max(bottom, page === end?.page ? end.y : bottom);
        blocks.push({ id: start.id, page, x: start.x, y: objectTop, width: 453.54, height: Math.max(14, objectBottom - objectTop) });
      }
    }
  }
  function render(): void {
    if (!compilation || destroyed || pointerDrag?.active) return;
    const renderStarted = performance.now();
    const readingIndex = [...pages.children].findIndex(page => (page as HTMLElement).offsetTop + (page as HTMLElement).offsetHeight > root.scrollTop);
    const reading = pages.children[readingIndex] as HTMLElement | undefined;
    const fraction = reading?.offsetHeight ? (root.scrollTop - reading.offsetTop) / reading.offsetHeight : 0;
    const oldScale = scale;
    if (autoFit && container.clientWidth > 48) scale = Math.max(.2, Math.min(1.5, (container.clientWidth - 48) / (Math.max(595.28, ...compilation.pages.map(svg => pageSize(svg).width)) * PX)));
    loading.hidden = true;
    for (const [index, svg] of compilation.pages.entries()) {
      let page = pageElement(index + 1);
      if (!page) { page = div('zufe-paper'); page.dataset.page = String(index + 1); pages.append(page); }
      let rendered = page.querySelector<HTMLElement>('.zufe-paper-render');
      if (!rendered) { rendered = div('zufe-paper-render'); rendered.setAttribute('aria-hidden', 'true'); page.prepend(rendered); }
      if (renderedSources.get(rendered) !== svg) {
        rendered.innerHTML = svg; renderedSources.set(rendered, svg);
      }
      const size = pageSize(svg); style(page, 'width', size.width * PX * scale); style(page, 'height', size.height * PX * scale);
    }
    while (pages.children.length > compilation.pages.length) pages.lastElementChild?.remove();
    if (preparedCompilation !== compilation) {
      liveText.prepare([...pages.children] as HTMLElement[],compilation.layout,glyphs); preparedCompilation=compilation;
      delete root.dataset.localInputRevision; delete root.dataset.localInputDurationMs;
    }
    buildBlocks();
    const liveBlocks = new Set<string>();
    for (const rect of blocks) {
      const key = `${rect.page}:${rect.id}`; liveBlocks.add(key);
      const node = editor.state.doc.nodeAt(position(rect.id));
      const blank = node?.isTextblock && !node.textContent;
      let elements = blockElements.get(key);
      if (!elements) {
        const hit = div('zufe-block-hit'); hit.dataset.blockId = rect.id;
        elements = { hit, grip: null }; blockElements.set(key, elements);
      }
      const hit = elements.hit;
      hit.setAttribute('aria-label', blank ? '空段落' : '编辑论文内容块');
      locate(hit, rect);
      if (points.find(point => point.id === rect.id && point.edge === 'start')?.page !== rect.page) {
        elements.grip?.remove(); elements.grip = null; continue;
      }
      let grip = elements.grip;
      if (!grip) {
      grip = document.createElement('button'); grip.type = 'button'; grip.className = 'zufe-block-grip'; grip.draggable = true;
      elements.grip = grip;
      grip.dataset.blockId = rect.id; grip.title = '拖动内容块'; grip.setAttribute('aria-label', '拖动内容块');
      grip.innerHTML = '<svg viewBox="0 0 16 20" width="12" height="16" aria-hidden="true"><g fill="currentColor"><circle cx="5" cy="4" r="1.4"/><circle cx="11" cy="4" r="1.4"/><circle cx="5" cy="10" r="1.4"/><circle cx="11" cy="10" r="1.4"/><circle cx="5" cy="16" r="1.4"/><circle cx="11" cy="16" r="1.4"/></g></svg>';
      grip.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.preventDefault(); event.stopPropagation();
        pointerDrag = { id: rect.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, active: false };
        (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
      });
      grip.addEventListener('dragstart', event => { dragId = rect.id; event.dataTransfer?.setData('application/x-zufe-block', rect.id); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; });
      grip.addEventListener('click', event => {
        if (suppressGripClick?.id === rect.id && performance.now() < suppressGripClick.until) { event.preventDefault(); suppressGripClick=null; return; }
        setBlockSelection(rect.id); focusInput();
      });
      }
      const firstLine = glyphs.find(glyph => glyph.blockId === rect.id && glyph.page === rect.page)
        ?? emptyCaret(rect.id, position(rect.id));
      locate(grip, { ...rect, x: rect.x - 21, y: firstLine ? firstLine.y + firstLine.height / 2 - 10 : rect.y, width: 18, height: 20 });
    }
    for (const [key, elements] of blockElements) if (!liveBlocks.has(key)) {
      elements.hit.remove(); elements.grip?.remove(); blockElements.delete(key);
    }
    const coverPage = pageElement(points.find(point => point.id.startsWith('field:'))?.page ?? 1);
    if (coverPage && !coverPage.querySelector('.zufe-cover-settings')) {
      const settings = document.createElement('button'); settings.type = 'button'; settings.className = 'zufe-cover-settings'; settings.textContent = '编辑论文信息';
      settings.addEventListener('click', () => options.onRequest('metadata')); coverPage.append(settings);
    }
    cover.update({ compilation, pages: [...pages.children] as HTMLElement[], scale: PX * scale });
    refreshSelection();
    if (options.onInputPaint && pendingInputs.size && typeof requestAnimationFrame !== 'undefined') {
      const paintedRevision = compilation.revision;
      const paintedCompilation = compilation;
      const domReady = performance.now();
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (destroyed) return;
        for (const [revision, start] of pendingInputs) if (revision <= paintedRevision) {
          pendingInputs.delete(revision); options.onInputPaint?.(revision, performance.now() - start, {
            inputToCompilationMs: (paintedCompilation.inputTiming?.receivedAt ?? renderStarted) - start,
            generateMs: paintedCompilation.inputTiming?.generateMs ?? 0,
            invokeMs: paintedCompilation.inputTiming?.invokeMs ?? 0,
            nativeCompileMs: paintedCompilation.layout?.milliseconds ?? 0,
            nativeReadMs: paintedCompilation.layout?.readMilliseconds ?? 0,
            nativeWorkerMs: paintedCompilation.layout?.workerMilliseconds ?? 0,
            renderMs: domReady - renderStarted, paintWaitMs: performance.now() - domReady,
          });
        }
      }));
    }
    if (oldScale !== scale && reading?.isConnected) root.scrollTop = reading.offsetTop + fraction * reading.offsetHeight;
  }
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { if (autoFit) render(); });
  resize?.observe(container);
  return {
    applyTransaction(transaction, revision) {
      if (transaction.docChanged) {
        if (options.onInputPaint) {
          const now = performance.now();
          pendingInputs.set(revision, inputStartedAt !== null && now - inputStartedAt < 100 ? inputStartedAt : now);
          inputStartedAt = null;
        }
        preferredX = undefined;
        const beforeGlyphs = glyphs;
        history.set(revision, transaction.mapping);
        const editStarted=performance.now();
        const change = transaction.steps[0]?.toJSON() as {from?:number} | undefined;
        const oldPoint = change?.from !== undefined ? transaction.before.resolve(change.from) : null;
        const empty = oldPoint?.depth ? emptyCaret(String(oldPoint.parent.attrs.id ?? ''),oldPoint.before()) : null;
        const live = liveText.apply(transaction,glyphs,empty,revision);
        if (live) {
          glyphs=live.glyphs;
          if (oldPoint?.parent.attrs.id) provisionalCarets.set(String(oldPoint.parent.attrs.id),live.caret);
          root.dataset.localInputRevision=String(revision); root.dataset.localInputDurationMs=String(performance.now()-editStarted);
        } else { liveText.invalidate(); glyphs = glyphs.flatMap(glyph => {
          const from = transaction.mapping.mapResult(glyph.from, 1), to = transaction.mapping.mapResult(glyph.to, -1);
          return (from.deletedAcross && to.deletedAcross) || to.pos <= from.pos ? [] : [{ ...glyph, from: from.pos, to: to.pos }];
        }); }
        const currentBlocks = editorBlocks(editor.state.doc);
        const ids = new Set(currentBlocks.map(block => String(block.node.attrs.id)));
        for (const id of provisionalCarets.keys()) if (!ids.has(id)) provisionalCarets.delete(id);
        const selected = currentBlocks.find(block => transaction.selection.head > block.pos && transaction.selection.head < block.pos + block.node.nodeSize);
        if (selected?.node.isTextblock && !selected.node.content.size && !emptyCaret(String(selected.node.attrs.id), selected.pos)) {
          const first = beforeGlyphs.find(glyph => glyph.blockId === selected.node.attrs.id);
          if (first) provisionalCarets.set(String(selected.node.attrs.id), { page: first.page, x: first.x, y: first.y, height: first.height, fontSize: first.fontSize, font: first.font, baselineOffset: first.baselineY - first.y, position: selected.pos + 1 });
        }
        if (selected?.node.type.name === 'paragraph' && !points.some(point => point.id === selected.node.attrs.id)) {
          const previous = currentBlocks[currentBlocks.indexOf(selected) - 1];
          const line = previous && (glyphs.filter(glyph => glyph.blockId === previous.node.attrs.id && glyph.to <= selected.pos).at(-1) ?? provisionalCarets.get(String(previous.node.attrs.id)));
          const start = previous && points.find(point => point.id === previous.node.attrs.id && point.edge === 'start');
          if (line) provisionalCarets.set(String(selected.node.attrs.id), { page: line.page, x: start ? start.x + 24 : line.x, y: line.y + 22.032, height: line.height, fontSize: line.fontSize, font: line.font, baselineOffset: 'baselineY' in line ? line.baselineY - line.y : line.baselineOffset, position: selected.pos + 1 });
        }
      }
    },
    refreshSelection,
    setCompilation(next) {
      if (next && liveText.active && next.revision < options.getProject().revision) return;
      compilation = next;
      if (!next) { liveText.clear(); preparedCompilation=null; pages.replaceChildren(); blockElements.clear(); loading.hidden = false; glyphs = []; points = []; return; }
      glyphs = mapPageGlyphs(next.layout, (next.sourceMap ?? []).filter(entry => !entry.blockId.startsWith('field:')));
      for (const [revision, mapping] of history) {
        if (revision <= next.revision) { history.delete(revision); continue; }
        glyphs = glyphs.flatMap(glyph => {
          const from = mapping.mapResult(glyph.from, 1), to = mapping.mapResult(glyph.to, -1);
          return (from.deletedAcross && to.deletedAcross) || to.pos <= from.pos ? [] : [{ ...glyph, from: from.pos, to: to.pos }];
        });
      }
      points = next.mappings.map(anchor).filter((value): value is Anchor => value !== null);
      if (next.revision >= options.getProject().revision) provisionalCarets.clear();
      render();
    },
    setZoom(zoom) { autoFit = false; scale = Math.max(.2, Math.min(2, zoom)); render(); },
    focusInput, focusBlock,
    focusCover() { cover.deactivate(); input.element.blur(); root.scrollTop = 0; },
    flush() { cover.flush(); },
    destroy() { destroyed = true; stopAutoScroll(); liveText.clear(); resize?.disconnect(); events.abort(); cover.destroy(); input.destroy(); caret.remove(); preedit.remove(); dropLine.remove(); },
  };
}
