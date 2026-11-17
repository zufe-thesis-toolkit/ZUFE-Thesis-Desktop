import { coverFieldFromAnchor, coverFieldPatch, coverFieldValue, isCoverDate, isKeywordField, type CoverField, type CoverFieldId } from '../thesis/cover-fields';
import type { ThesisInfo } from '../thesis/model';
import type { Compilation } from './native';
import type { GlyphLayout } from './layout-types';
import { glyphCaret, hitGlyph, selectionRects, type PageGlyph } from './page-geometry';
import { paintPreedit } from './page-preedit';

interface FieldRegion { field: CoverField; page: number; x: number; y: number; width: number; height: number; caretX?: number; fontSize?: number; fontFamily?: string; baselineOffset?: number }
export interface CoverPageOptions {
  getInfo(): ThesisInfo;
  onChange(patch: Partial<ThesisInfo>): void;
  onEditingChanged?(editing: boolean): void;
  onHistory?(redo: boolean): void;
  renderDatePicker?: (container: HTMLElement, value: string, onSelect: (date: string) => void) => () => void;
}
export interface CoverPageUpdate { compilation: Compilation; pages: readonly HTMLElement[]; scale: number }
export interface CoverPage {
  readonly isEditing: boolean;
  update(value: CoverPageUpdate): void;
  activate(fieldId: CoverFieldId, page?: number): boolean;
  flush(): void;
  deactivate(): void;
  destroy(): void;
}

/** Values are edited through a transparent native input. Compiler glyphs remain
 * visible; only the unfinished IME candidate is temporarily drawn at its native
 * insertion point. Field identity comes from template metadata. */
export function createCoverPage(options: CoverPageOptions): CoverPage {
  const events = new AbortController();
  const input = document.createElement('input');
  input.type = 'text'; input.className = 'zufe-cover-input'; input.autocomplete = 'off'; input.spellcheck = false;
  input.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:20px;padding:0;margin:0;border:0;outline:0;opacity:0;color:transparent;caret-color:transparent;background:transparent;pointer-events:none;z-index:50;';
  const preedit = document.createElement('span'); preedit.className = 'zufe-page-preedit zufe-cover-preedit'; preedit.hidden = true;
  preedit.setAttribute('aria-hidden', 'true');
  const datePopover = document.createElement('div'); datePopover.className = 'zufe-cover-date-popover'; datePopover.hidden = true;
  datePopover.style.cssText = 'position:fixed;z-index:60;padding:10px;border:1px solid var(--border,#ddd);border-radius:8px;background:var(--popover,#fff);color:var(--popover-foreground,#222);box-shadow:0 8px 24px #0002;';
  const dateInput = document.createElement('input'); dateInput.type = 'date'; dateInput.setAttribute('aria-label', '提交日期');
  dateInput.style.cssText = 'font:inherit;color:inherit;background:transparent;border:1px solid var(--border,#ddd);border-radius:4px;padding:6px 8px;';
  datePopover.append(dateInput); document.body.append(input, datePopover);
  let destroyed = false, composing = false, dragAnchor: number | null = null;
  let composition: { from: number; to: number; original: string; text: string } | null = null;
  let disposeCalendar: (() => void) | undefined;
  let current: FieldRegion | null = null, committed = '';
  let pages: readonly HTMLElement[] = [], regions: FieldRegion[] = [], glyphs: PageGlyph[] = [], scale = 1;
  let fonts: GlyphLayout['fonts'] = [];
  const overlays: HTMLElement[] = [];
  const marks: HTMLElement[] = [];

  function pageElement(page: number): HTMLElement | undefined { return pages[page - 1]; }
  function activeGlyphs(): PageGlyph[] { return current ? glyphs.filter(glyph => glyph.blockId === `field:${current!.field.id}` && glyph.page === current!.page) : []; }
  function clearMarks(): void { for (const mark of marks.splice(0)) mark.remove(); }
  function addMark(page: number, x: number, y: number, width: number, height: number, caret = false): void {
    const parent = pageElement(page); if (!parent) return;
    const mark = document.createElement('span'); mark.className = caret ? 'zufe-cover-caret' : 'zufe-cover-selection';
    mark.style.cssText = `position:absolute;pointer-events:none;z-index:6;left:${x * scale}px;top:${y * scale}px;width:${caret ? 1.5 : Math.max(.5, width * scale)}px;height:${Math.max(1, height * scale)}px;background:${caret ? '#1e293b' : 'rgba(73,139,230,.25)'};`;
    parent.append(mark); marks.push(mark);
  }
  function positionInput(x: number, y: number, height: number): void {
    if (!current) return;
    const box = pageElement(current.page)?.getBoundingClientRect(); if (!box) return;
    input.style.left = `${box.left + x * scale}px`; input.style.top = `${box.top + y * scale}px`;
    input.style.height = `${height * scale}px`; input.style.fontSize = input.style.height;
  }
  function paint(): void {
    clearMarks(); preedit.hidden = true; if (!current) return;
    if (current.field.input === 'date') {
      const box = pageElement(current.page)?.getBoundingClientRect(); if (!box) return;
      datePopover.style.left = `${Math.max(8, Math.min(window.innerWidth - (datePopover.offsetWidth || 260) - 8, box.left + (current.x + current.width / 2) * scale - 120))}px`;
      datePopover.style.top = `${Math.max(8, Math.min(window.innerHeight - (datePopover.offsetHeight || 320) - 8, box.top + (current.y + current.height) * scale + 6))}px`;
      return;
    }
    const fieldGlyphs = activeGlyphs();
    const from = composition?.from ?? input.selectionStart ?? 0, to = composition?.to ?? input.selectionEnd ?? from;
    for (const rect of selectionRects(fieldGlyphs, from, to)) addMark(rect.page, rect.x, rect.y, rect.width, rect.height);
    const head = composition ? composition.from : input.selectionDirection === 'backward' ? from : to;
    const renderedEnd = Math.max(0, ...fieldGlyphs.map(glyph => glyph.to));
    const point = glyphCaret(fieldGlyphs, Math.min(head, renderedEnd), head === input.value.length ? -1 : 1);
    // Empty metadata has no glyph. Use its own template insertion point rather
    // than borrowing a nearby field or abstract paragraph's coordinates.
    const x = point?.x ?? current.caretX ?? current.x + current.width / 2;
    const height = point?.height ?? 16;
    const y = point?.y ?? current.y + Math.max(0, (current.height - height) / 2);
    if (from === to) addMark(current.page, x, y, 0, height, true);
    if (composition?.text) {
      const page = pageElement(current.page);
      if (page) {
        if (preedit.parentElement !== page) page.append(preedit);
        const font = fonts.find(font => font.id === point?.font);
        const family = font?.family ?? current.fontFamily;
        preedit.style.left = `${x * scale}px`; preedit.style.top = `${y * scale}px`;
        paintPreedit(preedit, composition.text, {
          height, fontSize: point?.fontSize ?? current.fontSize ?? height,
          baselineOffset: point?.baselineOffset ?? current.baselineOffset,
          fontWeight: font?.weight, fontStyle: font?.style,
        }, family ? `'ZUFE ${family}', '${family}', serif` : 'var(--zufe-paper-fonts)', scale);
      }
    }
    positionInput(x, y, height);
  }
  function flush(): void {
    if (!current || current.field.input !== 'text' || composing || destroyed || input.value === committed) return;
    committed = input.value;
    options.onChange(coverFieldPatch(current.field, committed));
  }
  function deactivate(): void {
    if (!current) return;
    // Blur asks the operating system to finish an active composition before the
    // field is released. The compositionend listener commits it exactly once.
    if (document.activeElement === input) input.blur();
    flush(); current = null; composing = false; composition = null; dragAnchor = null; datePopover.hidden = true; preedit.hidden = true; clearMarks();
    disposeCalendar?.(); disposeCalendar = undefined;
    options.onEditingChanged?.(false);
  }
  function activateRegion(region: FieldRegion, selection?: number): boolean {
    if (destroyed) return false;
    if (current?.field.id !== region.field.id || current?.page !== region.page) deactivate();
    const starting = !current;
    current = region;
    const value = coverFieldValue(options.getInfo(), region.field);
    if (region.field.input === 'date') {
      if (options.renderDatePicker) {
        disposeCalendar?.(); datePopover.replaceChildren(); datePopover.hidden = false;
        datePopover.style.padding = '0';
        disposeCalendar = options.renderDatePicker(datePopover, value, next => {
          if (!isCoverDate(next)) return;
          options.onChange(coverFieldPatch(region.field, next)); deactivate();
        });
        paint(); options.onEditingChanged?.(true); return true;
      }
      dateInput.value = isCoverDate(value) ? value : ''; datePopover.hidden = false; paint();
      dateInput.focus({ preventScroll: true });
      try { dateInput.showPicker?.(); } catch { /* Native input remains usable where showPicker is unsupported. */ }
    } else {
      if (starting) { input.value = value; committed = value; input.setAttribute('aria-label', region.field.label); }
      datePopover.hidden = true;
      const point = Math.max(0, Math.min(input.value.length, selection ?? input.value.length));
      input.setSelectionRange(point, point); paint(); input.focus({ preventScroll: true });
    }
    if (starting) options.onEditingChanged?.(true);
    return true;
  }
  function fieldPosition(region: FieldRegion, event: MouseEvent): number {
    const box = pageElement(region.page)?.getBoundingClientRect(); if (!box) return 0;
    const fieldGlyphs = glyphs.filter(glyph => glyph.blockId === `field:${region.field.id}` && glyph.page === region.page);
    return hitGlyph(fieldGlyphs, region.page, (event.clientX - box.left) / scale, (event.clientY - box.top) / scale)?.position ?? 0;
  }
  input.addEventListener('input', () => {
    if (composition) {
      const end = input.value.length - (composition.original.length - composition.to);
      composition.text = input.value.slice(composition.from, Math.max(composition.from, end));
    }
    if (!composing) flush(); paint();
  }, { signal: events.signal });
  input.addEventListener('compositionstart', () => {
    composing = true;
    const from = input.selectionStart ?? 0;
    composition = { from, to: input.selectionEnd ?? from, original: input.value, text: '' };
    paint();
  }, { signal: events.signal });
  input.addEventListener('compositionupdate', event => { if (composition) { composition.text = event.data; paint(); } }, { signal: events.signal });
  input.addEventListener('compositionend', () => { composing = false; composition = null; flush(); paint(); }, { signal: events.signal });
  function history(redo: boolean): void {
    if (!options.onHistory || composing || !current) return;
    const from = input.selectionStart ?? 0, to = input.selectionEnd ?? from;
    options.onHistory(redo);
    input.value = coverFieldValue(options.getInfo(), current.field); committed = input.value;
    input.setSelectionRange(Math.min(from, input.value.length), Math.min(to, input.value.length));
    paint();
  }
  input.addEventListener('beforeinput', event => {
    if (!options.onHistory || composing || !['historyUndo', 'historyRedo'].includes(event.inputType)) return;
    event.preventDefault(); event.stopPropagation(); history(event.inputType === 'historyRedo');
  }, { signal: events.signal });
  input.addEventListener('keydown', event => {
    if (event.isComposing || composing || event.keyCode === 229) return;
    if (options.onHistory && (event.metaKey || event.ctrlKey) && ['z', 'y'].includes(event.key.toLowerCase())) {
      event.preventDefault(); event.stopPropagation(); history(event.shiftKey || event.key.toLowerCase() === 'y'); return;
    }
    if (event.key === 'Enter' || event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); deactivate(); }
  }, { signal: events.signal });
  input.addEventListener('keyup', paint, { signal: events.signal });
  input.addEventListener('select', paint, { signal: events.signal });
  document.addEventListener('selectionchange', () => { if (document.activeElement === input) paint(); }, { signal: events.signal });
  document.addEventListener('pointermove', event => {
    if (dragAnchor === null || !current) return;
    const head = Math.max(0, Math.min(input.value.length, fieldPosition(current, event)));
    input.setSelectionRange(Math.min(dragAnchor, head), Math.max(dragAnchor, head), head < dragAnchor ? 'backward' : 'forward'); paint();
  }, { signal: events.signal });
  document.addEventListener('pointerup', () => { dragAnchor = null; }, { signal: events.signal });
  document.addEventListener('pointerdown', event => {
    if (!current || event.target === input || datePopover.contains(event.target as Node) || overlays.some(overlay => overlay.contains(event.target as Node))) return;
    deactivate();
  }, { signal: events.signal });
  window.addEventListener('scroll', paint, { capture: true, signal: events.signal });
  window.addEventListener('resize', paint, { signal: events.signal });
  dateInput.addEventListener('change', () => {
    if (!current || current.field.input !== 'date' || (dateInput.value && !isCoverDate(dateInput.value))) return;
    options.onChange(coverFieldPatch(current.field, dateInput.value)); deactivate();
  }, { signal: events.signal });
  dateInput.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); deactivate(); } }, { signal: events.signal });
  datePopover.addEventListener('keydown', event => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); deactivate(); } }, { signal: events.signal });
  // The shell calendar mounts asynchronously. Reposition after its measured
  // height is available so the final week never falls below the window.
  const calendarResize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(paint);
  calendarResize?.observe(datePopover);

  return {
    get isEditing() { return current !== null; },
    update(value) {
      if (destroyed) return;
      pages = value.pages; scale = value.scale > 0 ? value.scale : 1;
      fonts = value.compilation.layout?.fonts ?? [];
      // Cover fields use explicit template identities; abstract keywords are
      // displayed by Typst and edited only in the dedicated abstract window.
      glyphs = (value.compilation.layout?.pages ?? []).flatMap(page => page.glyphs.flatMap(glyph =>
        glyph.field && coverFieldFromAnchor(`field:${glyph.field.id}`)
          ? [{ ...glyph, page: page.number, from: glyph.field.from, to: glyph.field.to, blockId: `field:${glyph.field.id}` }] : []));
      const anchors = value.compilation.mappings.length ? value.compilation.mappings : value.compilation.layout?.anchors ?? [];
      regions = [];
      for (const anchor of anchors) {
        const field = coverFieldFromAnchor(String(anchor['zufe-editor'] ?? '')); if (!field || isKeywordField(field) || anchor.role === 'end') continue;
        const end = anchors.find(item => item['zufe-editor'] === anchor['zufe-editor'] && item.role === 'end' && item.page === anchor.page);
        const page = Number(anchor.page), x = Number(anchor.x), y = Number(anchor.y);
        const width = Number(end?.x) - x, height = Number(end?.y) - y;
        if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0 || !Number.isInteger(page) || !pageElement(page)) continue;
        regions.push({ field, page, x, y, width, height });
      }
      for (const overlay of overlays.splice(0)) overlay.remove();
      for (const region of regions) {
        const overlay = document.createElement('button'); overlay.type = 'button'; overlay.className = 'zufe-cover-field'; overlay.dataset.coverField = region.field.id;
        overlay.setAttribute('aria-label', region.field.input === 'date' ? '选择提交日期' : `编辑${region.field.label}`);
        overlay.title = region.field.input === 'date' ? '选择提交日期' : `填写${region.field.label}`;
        overlay.style.cssText = `position:absolute;z-index:5;left:${region.x * scale}px;top:${region.y * scale}px;width:${region.width * scale}px;height:${region.height * scale}px;padding:0;margin:0;border:0;outline:0;background:transparent;box-shadow:none;cursor:${region.field.input === 'date' ? 'pointer' : 'text'};`;
        overlay.addEventListener('pointerdown', event => {
          event.preventDefault(); event.stopPropagation();
          if (region.field.input === 'date') { activateRegion(region); return; }
          if (current?.field.id !== region.field.id || current?.page !== region.page) {
            activateRegion(region, fieldPosition(region, event));
          }
          const head = Math.max(0, Math.min(input.value.length, fieldPosition(region, event)));
          dragAnchor = event.shiftKey ? (input.selectionDirection === 'backward' ? input.selectionEnd : input.selectionStart) ?? head : head;
          input.setSelectionRange(Math.min(dragAnchor, head), Math.max(dragAnchor, head), head < dragAnchor ? 'backward' : 'forward');
          input.focus({ preventScroll: true }); paint();
        });
        overlay.addEventListener('dblclick', event => { event.preventDefault(); event.stopPropagation(); activateRegion(region, fieldPosition(region, event)); });
        overlay.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activateRegion(region); } });
        pageElement(region.page)!.append(overlay); overlays.push(overlay);
      }
      if (current) {
        const next = regions.find(region => region.field.id === current!.field.id && region.page === current!.page);
        if (!next) deactivate();
        else { current = next; paint(); }
      }
    },
    activate(fieldId, page) { const region = regions.find(region => region.field.id === fieldId && (page === undefined || region.page === page)); return !!region && activateRegion(region); },
    flush,
    deactivate,
    destroy() {
      if (destroyed) return;
      deactivate(); destroyed = true; events.abort(); calendarResize?.disconnect(); input.remove(); datePopover.remove(); preedit.remove(); clearMarks();
      for (const overlay of overlays.splice(0)) overlay.remove();
    },
  };
}
