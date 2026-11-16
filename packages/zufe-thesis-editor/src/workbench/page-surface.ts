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
import { glyphCaret, hitGlyph, lineEdgePosition, mapPageGlyphs, selectionRects, verticalGlyphPosition, type CaretPoint, type PageGlyph } from './page-geometry';

const PX = 96 / 72;
interface Anchor { id: string; page: number; x: number; y: number; edge: string }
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
function anchor(mapping: Record<string, unknown>): Anchor | null {
  const value = (mapping.value ?? mapping) as Record<string, unknown>;
  const point = (mapping.position ?? value.position ?? mapping) as Record<string, unknown>;
  const id = String(value['zufe-editor'] ?? value.id ?? value.blockId ?? '');
  const page = Number(point.page ?? value.page), x = Number(point.x ?? value.x), y = Number(point.y ?? value.y);
  return id && Number.isInteger(page) && page > 0 && Number.isFinite(x) && Number.isFinite(y)
    ? { id, page, x, y, edge: String(value.role ?? value.edge ?? value.phase ?? 'start') } : null;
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
  let glyphs: PageGlyph[] = [];
  let points: Anchor[] = [];
  let blocks: BlockRect[] = [];
  const history = new Map<number, Mapping>();
  let scale = 1, autoFit = true, destroyed = false;
  let affinity: -1 | 1 = 1;
  let selecting: { pointerId: number; anchor: number } | null = null;
  let preferredX: number | undefined;
  let lastCaret: CaretPoint | null = null;
  let compositionText = '';
  let dragId: string | null = null;
  let dropTarget: { id: string; after: boolean } | null = null;
  let pointerDrag: { id: string; pointerId: number; x: number; y: number; active: boolean } | null = null;
  let sectionDrop: HTMLElement | null = null;
  const caret = div('zufe-page-caret'); caret.hidden = true;
  const preedit = div('zufe-page-preedit'); preedit.hidden = true;
  const dropLine = div('zufe-page-drop'); dropLine.hidden = true;
  const cover = createCoverPage({ getInfo: () => options.getProject().info, onChange: options.onInfo, onEditingChanged: () => refreshSelection(), renderDatePicker: options.renderDatePicker });
  const renderedSources = new WeakMap<HTMLElement, string>();
  const input = createPageInput(editor, {
    onSelectionChanged: refreshSelection,
    onComposition(value) { compositionText = value.active ? value.text : ''; refreshSelection(); },
    onMoveVertical(direction, extend) {
      preferredX ??= glyphCaret(glyphs, editor.state.selection.head, affinity)?.x;
      const target = verticalGlyphPosition(glyphs, editor.state.selection.head, direction, preferredX);
      if (target !== null) select(extend ? editor.state.selection.anchor : target, target);
    },
    onHomeEnd(edge, extend) {
      const target = lineEdgePosition(glyphs, editor.state.selection.head, edge);
      if (target !== null) select(extend ? editor.state.selection.anchor : target, target);
    },
    onRequestReference: () => options.onRequest('citation'),
  });
  root.append(input.element);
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
    node.hidden = false;
    node.style.left = `${point.x * PX * scale}px`; node.style.top = `${point.y * PX * scale}px`;
    node.style.height = `${point.height * PX * scale}px`;
    if (point.width !== undefined) node.style.width = `${point.width * PX * scale}px`;
  }
  function fallbackCaret(): CaretPoint | null {
    const selection = editor.state.selection;
    const selected = editorBlocks(editor.state.doc).find(block => selection.head >= block.pos && selection.head <= block.pos + block.node.nodeSize);
    const start = points.find(point => point.id === selected?.node.attrs.id && point.edge !== 'end');
    if (!start) return null;
    // Empty paragraphs have no glyph. Their insertion marker is emitted by the
    // template and reserves the same paragraph baseline without HTML measurement.
    return { page: start.page, x: start.x + (selected?.node.type.name === 'paragraph' ? 24 : 0), y: start.y, height: 12, fontSize: 12, font: 0, position: selection.head };
  }
  function refreshSelection(): void {
    if (destroyed) return;
    pages.querySelectorAll('.zufe-page-selection').forEach(node => node.remove());
    const selection = editor.state.selection;
    if (!selection.empty) for (const rect of selectionRects(glyphs, selection.from, selection.to)) locate(div('zufe-page-selection'), rect);
    const focused = document.activeElement === input.element && !cover.isEditing;
    const point = glyphCaret(glyphs, selection.head, affinity) ?? lastCaret ?? fallbackCaret();
    if (point) {
      lastCaret = point;
      locate(caret, point); caret.hidden = !focused || !selection.empty;
      const page = pageElement(point.page)!;
      input.setPosition(page.offsetLeft + point.x * PX * scale, page.offsetTop + point.y * PX * scale, point.height * PX * scale);
      locate(preedit, point); preedit.textContent = compositionText; preedit.hidden = !compositionText;
      const font = compilation?.layout?.fonts.find(font => font.id === point.font);
      preedit.style.fontSize = `${point.fontSize * PX * scale}px`;
      preedit.style.fontFamily = font ? `'ZUFE ${font.family}', '${font.family}', serif` : 'var(--zufe-paper-fonts)';
    } else { caret.hidden = true; preedit.hidden = true; }
  }
  input.element.addEventListener('focus', refreshSelection, { signal: events.signal });
  input.element.addEventListener('blur', refreshSelection, { signal: events.signal });
  function focusInput(): void { cover.deactivate(); input.focus(); refreshSelection(); }
  function focusBlock(id: string): void {
    lastCaret = null; affinity = 1; setBlockSelection(id); focusInput();
    const selected = editorBlocks(editor.state.doc).find(block => editor.state.selection.from >= block.pos && editor.state.selection.from < block.pos + block.node.nodeSize);
    const rect = blocks.find(block => block.id === selected?.node.attrs.id);
    const page = rect && pageElement(rect.page);
    if (rect && page) reveal(page.offsetTop + rect.y * PX * scale, Math.min(rect.height, 24) * PX * scale);
  }
  function reveal(top: number, height: number): void {
    const bottom = root.scrollTop + root.clientHeight;
    if (top < root.scrollTop + 12) root.scrollTop = Math.max(0, top - 12);
    else if (root.clientHeight && top + height > bottom - 12) root.scrollTop = top + height - root.clientHeight + 12;
  }
  function pagePoint(event: MouseEvent): { page: number; x: number; y: number } | null {
    const target = pointerDrag?.active ? document.elementFromPoint(event.clientX, event.clientY) : event.target;
    const element = target instanceof Element ? target.closest<HTMLElement>('.zufe-paper') : null;
    let page = element;
    if (!page || !pages.contains(page)) page = [...pages.children].find(child => {
      const rect = child.getBoundingClientRect(); return event.clientY >= rect.top && event.clientY <= rect.bottom && event.clientX >= rect.left && event.clientX <= rect.right;
    }) as HTMLElement | undefined ?? null;
    if (!page) return null;
    const rect = page.getBoundingClientRect();
    return { page: [...pages.children].indexOf(page) + 1, x: (event.clientX - rect.left) / (PX * scale), y: (event.clientY - rect.top) / (PX * scale) };
  }
  function pointerHit(event: MouseEvent) {
    const point = pagePoint(event); if (!point) return null;
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('.zufe-block-hit')?.dataset.blockId : undefined;
    const pool = target ? glyphs.filter(glyph => glyph.blockId === target) : glyphs;
    const hit = hitGlyph(pool, point.page, point.x, point.y);
    return { point, hit, target };
  }
  pages.addEventListener('pointerdown', event => {
    if (event.button !== 0 || (event.target instanceof Element && event.target.closest('button,.zufe-cover-hit,.zufe-cover-editor'))) return;
    const found = pointerHit(event); if (!found) return;
    event.preventDefault(); preferredX = undefined; lastCaret = null;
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
    if (editor.state.selection instanceof NodeSelection) { options.onRequest('object'); return; }
    affinity = found.hit.affinity; select(selecting.anchor, found.hit.position);
    const viewport = root.getBoundingClientRect();
    if (event.clientY < viewport.top + 24) root.scrollTop -= 14;
    else if (event.clientY > viewport.bottom - 24) root.scrollTop += 14;
  }, { signal: events.signal });
  const stopSelecting = () => { selecting = null; };
  pages.addEventListener('pointerup', stopSelecting, { signal: events.signal });
  pages.addEventListener('pointercancel', stopSelecting, { signal: events.signal });
  pages.addEventListener('dblclick', event => {
    if (event.target instanceof Element && event.target.closest('.zufe-cover-hit,button')) return;
    const found = pointerHit(event); if (!found?.hit) return;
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
    const target = document.elementFromPoint?.(event.clientX, event.clientY);
    sectionDrop = target?.closest<HTMLElement>('[data-zufe-section-drop]') ?? null;
    if (sectionDrop) { sectionDrop.classList.add('zufe-section-drop-active'); return; }
    const point = pagePoint(event); if (!point) return;
    const candidates = blocks.filter(block => block.page === point.page && block.id !== dragId);
    if (!candidates.length) return;
    const nearest = candidates.reduce((a, b) => Math.abs(point.y - a.y - a.height / 2) < Math.abs(point.y - b.y - b.height / 2) ? a : b);
    const after = point.y > nearest.y + nearest.height / 2;
    dropTarget = { id: nearest.id, after };
    locate(dropLine, { ...nearest, y: nearest.y + (after ? nearest.height : 0), height: 1.4 });
    const viewport = root.getBoundingClientRect();
    if (event.clientY < viewport.top + 40) root.scrollTop -= 20;
    else if (event.clientY > viewport.bottom - 40) root.scrollTop += 20;
  }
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
    if (moved) { updateDrop(event); commitDrop(id); }
    pointerDrag = null;
    if (moved) render();
  }, { signal: events.signal });
  document.addEventListener('pointercancel', () => { pointerDrag = null; dragId = null; clearDrop(); }, { signal: events.signal });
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
      if (image) { event.preventDefault(); const hit = pointerHit(event)?.hit; if (hit) select(hit.position); options.onImage(image); }
    }
    dragId = null; clearDrop();
  }, { signal: events.signal });
  pages.addEventListener('dragend', () => { dragId = null; clearDrop(); }, { signal: events.signal });
  pages.addEventListener('dragleave', event => { if (!pages.contains(event.relatedTarget as Node | null)) clearDrop(); }, { signal: events.signal });

  function buildBlocks(): void {
    blocks = [];
    for (const start of points.filter(point => point.edge !== 'end' && !point.id.startsWith('field:'))) {
      const pos = position(start.id); if (pos < 0) continue;
      const node = editor.state.doc.nodeAt(pos); if (!node || node.type.name === 'thesisSection') continue;
      const end = points.find(point => point.id === start.id && point.edge === 'end');
      for (let page = start.page; page <= (end?.page ?? start.page); page++) {
        const pageGlyphs = glyphs.filter(glyph => glyph.blockId === start.id && glyph.page === page);
        const top = pageGlyphs.length ? Math.min(...pageGlyphs.map(glyph => glyph.y), page === start.page ? start.y : Infinity) : page === start.page ? start.y : 90;
        const bottom = pageGlyphs.length ? Math.max(...pageGlyphs.map(glyph => glyph.y + glyph.height), end?.page === page ? end.y : -Infinity) : end?.page === page ? Math.max(end.y, top + 14) : 755;
        blocks.push({ id: start.id, page, x: start.x, y: top, width: 453.54, height: Math.max(14, bottom - top) });
      }
    }
  }
  function render(): void {
    if (!compilation || destroyed || pointerDrag) return;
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
      const size = pageSize(svg); page.style.width = `${size.width * PX * scale}px`; page.style.height = `${size.height * PX * scale}px`;
      page.querySelectorAll('.zufe-block-hit,.zufe-block-grip,.zufe-cover-settings').forEach(node => node.remove());
    }
    while (pages.children.length > compilation.pages.length) pages.lastElementChild?.remove();
    buildBlocks();
    const emptyLocations = new Set<string>();
    for (const rect of blocks) {
      const node = editor.state.doc.nodeAt(position(rect.id));
      const blank = node?.isTextblock && !node.textContent;
      const key = `${rect.page}:${rect.x}:${rect.y}`;
      if (blank && emptyLocations.has(key)) continue;
      if (blank) emptyLocations.add(key);
      const hit = div('zufe-block-hit'); hit.dataset.blockId = rect.id;
      hit.setAttribute('aria-label', blank ? '点击开始输入' : '编辑论文内容块');
      if (blank) { hit.classList.add('zufe-empty-hit'); hit.textContent = '点击开始输入'; }
      locate(hit, rect);
      if (points.find(point => point.id === rect.id && point.edge !== 'end')?.page !== rect.page) continue;
      const grip = document.createElement('button'); grip.type = 'button'; grip.className = 'zufe-block-grip'; grip.draggable = true;
      grip.dataset.blockId = rect.id; grip.title = '拖动内容块'; grip.setAttribute('aria-label', '拖动内容块');
      grip.innerHTML = '<svg viewBox="0 0 16 20" width="12" height="16" aria-hidden="true"><g fill="currentColor"><circle cx="5" cy="4" r="1.4"/><circle cx="11" cy="4" r="1.4"/><circle cx="5" cy="10" r="1.4"/><circle cx="11" cy="10" r="1.4"/><circle cx="5" cy="16" r="1.4"/><circle cx="11" cy="16" r="1.4"/></g></svg>';
      locate(grip, { ...rect, x: rect.x - 21, width: 18, height: 20 });
      grip.addEventListener('pointerdown', event => {
        if (event.button !== 0) return;
        event.preventDefault(); event.stopPropagation();
        pointerDrag = { id: rect.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, active: false };
        grip.setPointerCapture?.(event.pointerId);
      });
      grip.addEventListener('dragstart', event => { dragId = rect.id; event.dataTransfer?.setData('application/x-zufe-block', rect.id); if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'; });
      grip.addEventListener('click', () => { setBlockSelection(rect.id); focusInput(); });
    }
    const coverPage = pageElement(points.find(point => point.id.startsWith('field:'))?.page ?? 1);
    if (coverPage) {
      const settings = document.createElement('button'); settings.type = 'button'; settings.className = 'zufe-cover-settings'; settings.textContent = '编辑论文信息';
      settings.addEventListener('click', () => options.onRequest('metadata')); coverPage.append(settings);
    }
    cover.update({ compilation, pages: [...pages.children] as HTMLElement[], scale: PX * scale });
    refreshSelection();
    if (oldScale !== scale && reading?.isConnected) root.scrollTop = reading.offsetTop + fraction * reading.offsetHeight;
  }
  const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { if (autoFit) render(); });
  resize?.observe(container);
  return {
    applyTransaction(transaction, revision) {
      if (transaction.docChanged) {
        history.set(revision, transaction.mapping);
        glyphs = glyphs.flatMap(glyph => {
          const from = transaction.mapping.mapResult(glyph.from, 1), to = transaction.mapping.mapResult(glyph.to, -1);
          return from.deletedAcross && to.deletedAcross ? [] : [{ ...glyph, from: from.pos, to: Math.max(from.pos, to.pos) }];
        });
      }
      refreshSelection();
    },
    refreshSelection,
    setCompilation(next) {
      compilation = next;
      if (!next) { pages.replaceChildren(); loading.hidden = false; glyphs = []; points = []; return; }
      glyphs = mapPageGlyphs(next.layout, (next.sourceMap ?? []).filter(entry => !entry.blockId.startsWith('field:')));
      for (const [revision, mapping] of history) {
        if (revision <= next.revision) { history.delete(revision); continue; }
        glyphs = glyphs.map(glyph => ({ ...glyph, from: mapping.map(glyph.from, 1), to: mapping.map(glyph.to, -1) }));
      }
      points = next.mappings.map(anchor).filter((value): value is Anchor => value !== null);
      render();
    },
    setZoom(zoom) { autoFit = false; scale = Math.max(.2, Math.min(2, zoom)); render(); },
    focusInput, focusBlock,
    focusCover() { cover.deactivate(); input.element.blur(); root.scrollTop = 0; },
    flush() { cover.flush(); },
    destroy() { destroyed = true; resize?.disconnect(); events.abort(); cover.destroy(); input.destroy(); caret.remove(); preedit.remove(); dropLine.remove(); },
  };
}
