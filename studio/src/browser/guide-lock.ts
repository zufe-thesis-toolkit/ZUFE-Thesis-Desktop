// One set of rectangles drives both the spotlight and the input guard.
// A native dialog is a top layer, so the shield lives inside the active dialog.
export type Region = { node: HTMLElement; rect: DOMRect };
export const practiceResult = '.zt-quick [role=option][data-heading="引言"]';
const controls = 'button:enabled, input:enabled, textarea:enabled, select:enabled, [tabindex="0"]';

export function guideLock(layer: HTMLElement) {
  const shade = layer.querySelector<HTMLElement>('.zt-guide-shade')!;
  const card = layer.querySelector<HTMLElement>('.zt-guide-card')!;
  const events = new AbortController();
  let regions: Region[] = [];
  let preview: HTMLElement | null = null;
  const blocked = (event: Event) => {
    event.preventDefault();
    event.stopImmediatePropagation();
  };
  const contains = (node: Node) => card.contains(node) || regions.some((r) => r.node.contains(node));
  function containTab(event: KeyboardEvent) {
    const focusable = [...regions.map((r) => r.node), card]
      .flatMap((el) => (el.matches(controls) ? [el] : [...el.querySelectorAll<HTMLElement>(controls)]))
      .filter((el) => el.getClientRects().length);
    blocked(event);
    const at = focusable.indexOf(document.activeElement as HTMLElement);
    focusable[(at + (event.shiftKey ? -1 : 1) + focusable.length) % focusable.length]?.focus({
      preventScroll: true,
    });
  }
  function guard(event: Event) {
    const node = event.target;
    if (!(node instanceof Node)) return;
    if (event.type === 'cancel') return blocked(event);
    if (event.type === 'wheel' || event.type === 'touchmove') {
      if (!card.contains(node) && !preview?.contains(node)) blocked(event);
      return;
    }
    if (event.type === 'focusin') {
      if (!contains(node) && node instanceof HTMLElement && !node.matches('dialog,body')) {
        // A field that selects its text on focus would otherwise refocus itself.
        event.stopImmediatePropagation();
        node.blur();
      }
      return;
    }
    if (event instanceof KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229) {
        if (!contains(node)) blocked(event);
        return;
      }
      if (event.key === 'Tab') return containTab(event);
      if (
        contains(node) &&
        node instanceof Element &&
        node.matches('[role=spinbutton]') &&
        ['ArrowUp', 'ArrowDown'].includes(event.key)
      )
        return;
      if (!contains(node) || /^(Arrow|Page|Home|End|Escape|F\d+$)/.test(event.key)) return blocked(event);
      const typing = node instanceof Element && node.closest('input,textarea,.monaco-editor');
      const writing = node instanceof Element && node.closest('.monaco-editor');
      if (event.key === 'Enter' && node instanceof Element && node.matches('.zt-quick input')) {
        const selected = node.closest('dialog')?.querySelector('[role=option][aria-selected=true]');
        // Typing and pressing Enter can happen before the next spotlight frame.
        if (!selected?.matches(practiceResult)) return blocked(event);
      }
      if (event.ctrlKey || event.metaKey) {
        const shortcuts = writing ? ['c', 'v'] : ['a', 'c', 'v', 'x', 'y', 'z'];
        if (!typing || !shortcuts.includes(event.key.toLowerCase())) blocked(event);
      } else if (!typing && !['Enter', ' '].includes(event.key)) blocked(event);
      // Enter must not submit a partially filled dialog. Search and keyword
      // entry use Enter themselves and are not submit fields.
      if (event.key === 'Enter' && node instanceof HTMLInputElement && node.form) blocked(event);
      return;
    }
    if (event.type === 'submit') {
      const submitter = (event as SubmitEvent).submitter;
      if (!submitter || !contains(submitter)) blocked(event);
      return;
    }
    if (!contains(node)) return blocked(event);
    if (
      node instanceof Element &&
      node.closest('.monaco-editor') &&
      (event.type === 'cut' ||
        (event instanceof InputEvent && /^(history|deleteWord|deleteSoft|deleteHard)/.test(event.inputType)))
    )
      return blocked(event);
    if (event.type === 'contextmenu' || event.type === 'auxclick' || event.type === 'dblclick')
      return blocked(event);
    if (card.contains(node)) return;
    if (event instanceof MouseEvent) {
      if (node instanceof Element && node.closest('.zt-quick [role=option]') && !node.closest(practiceResult))
        return blocked(event);
      if (event.button > 0 || event.detail > 1) return blocked(event);
      if (event.type === 'dragstart' && !(node instanceof Element && node.closest('[data-guide][draggable=true]')))
        return blocked(event);
      if (
        node instanceof Element &&
        node.closest('.monaco-editor') &&
        (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey)
      )
        return blocked(event);
      if (event.type === 'click' && node instanceof Element && node.closest('[data-guide][draggable=true]'))
        return blocked(event);
      // Keyboard activation has no pointer coordinates. Check both hit area
      // and ownership for mouse events, including captures and nested buttons.
      if (event.type === 'click' && !event.detail) return;
      if (
        !regions.some(
          ({ node: el, rect: r }) =>
            el.contains(node) &&
            event.clientX >= r.left &&
            event.clientX <= r.right &&
            event.clientY >= r.top &&
            event.clientY <= r.bottom,
        )
      )
        return blocked(event);
      if (node instanceof Element && node.closest('.zt-caption-link:not([data-coach]),.scrollbar'))
        return blocked(event);
    }
  }
  for (const type of [
    'wheel',
    'touchmove',
    'keydown',
    'beforeinput',
    'paste',
    'cut',
    'focusin',
    'submit',
    'cancel',
    'contextmenu',
    'auxclick',
    'dblclick',
    'click',
    'pointerdown',
    'mousedown',
    'dragstart',
    'dragover',
    'drop',
  ]) {
    window.addEventListener(type, guard, { capture: true, passive: false, signal: events.signal });
  }
  return {
    update(next: Region[], output: HTMLElement | null = null, readOnly: HTMLElement | null = null) {
      regions = next;
      // A second opening shows the real PDF. Permit scrolling there, but
      // never source navigation, drops or clicks through the spotlight.
      preview = output;
      const { innerWidth: w, innerHeight: h } = window;
      let path = 'M0 0H' + w + 'V' + h + 'H0Z';
      const holes = regions.map((r) => r.rect);
      if (readOnly) holes.push(readOnly.getBoundingClientRect());
      const pdf = preview?.getBoundingClientRect();
      if (pdf) holes.push(pdf);
      for (const r of holes) {
        if (!r.width || !r.height) continue;
        const l = Math.max(0, r.left),
          t = Math.max(0, r.top),
          // Clip a suggestion list at the preview edge. Overlapping holes in
          // an even-odd path would darken the overlap a second time.
          right = Math.min(
            w,
            r.right,
            pdf && pdf !== r && r.left < pdf.left && r.top >= pdf.top && r.bottom <= pdf.bottom
              ? pdf.left
              : Infinity,
          ),
          bottom = Math.min(h, r.bottom);
        if (right > l && bottom > t) path += 'M' + l + ' ' + t + 'V' + bottom + 'H' + right + 'V' + t + 'Z';
      }
      shade.style.clipPath = 'path(evenodd, "' + path + '")';
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && !focused.matches('body,dialog') && !contains(focused)) focused.blur();
    },
    dispose: () => events.abort(),
  };
}
