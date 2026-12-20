import * as monaco from '@theia/monaco-editor-core';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import '../../src/browser/math.css';
import { formulas, type Formula } from '../common/inline-math';

function render(node: HTMLElement, f: Formula) {
  try {
    katex.render(f.latex, node, {
      displayMode: f.display,
      throwOnError: true,
      trust: false,
      strict: 'ignore',
      maxSize: 12,
      maxExpand: 500,
    });
    return true;
  } catch {
    return false;
  }
}

type Editor = monaco.editor.IStandaloneCodeEditor;
let sequence = 0;
// Only the visual layer changes. Cursor movement, paste, undo, split views
// and saving all operate on the untouched Markdown/LaTeX model.
export function mathWidgets(editor: Editor) {
  const model = editor.getModel()!;
  const host = editor.getDomNode()!;
  const id = 'zt-math-' + ++sequence;
  const styles = document.createElement('style');
  document.head.append(styles);
  const hover = document.createElement('div');
  hover.className = 'zt-formula-popup';
  hover.hidden = true;
  (host.closest('.zt-workspace') || host).append(hover);
  let math: Formula[] = [];
  let version = -1;
  let editing: Formula | undefined;
  let preview: Formula | undefined;
  let frame = 0;
  const dec = editor.createDecorationsCollection();
  const widgets: monaco.editor.IContentWidget[] = [];
  const zones: string[] = [];
  const hide = () => {
    hover.hidden = true;
    preview = undefined;
  };
  function tip(f: Formula, x: number, y: number) {
    if (preview !== f) {
      hide();
      if (!render(hover, f)) return;
      hover.hidden = false;
      preview = f;
    }
    hover.style.left = Math.max(6, Math.min(x - 12, window.innerWidth - hover.offsetWidth - 10)) + 'px';
    hover.style.top = (y - hover.offsetHeight > 24 ? y - hover.offsetHeight - 16 : y + 22) + 'px';
  }
  function clear() {
    hide();
    for (const w of widgets.splice(0)) editor.removeContentWidget(w);
    if (zones.length) editor.changeViewZones((a) => zones.splice(0).forEach((zone) => a.removeZone(zone)));
  }
  function locate(position: monaco.IPosition | null) {
    if (!position) return;
    const offset = model.getOffsetAt(position);
    return math.find((f) => offset >= f.start && offset < f.end);
  }
  function refresh(force = false) {
    const changed = version !== model.getVersionId();
    if (changed) {
      version = model.getVersionId();
      math = formulas(model.getValue());
    }
    const current = editor.hasTextFocus() ? locate(editor.getPosition()) : undefined;
    if (!force && !changed && editing === current) return;
    editing = current;
    clear();
    const marks: monaco.editor.IModelDeltaDecoration[] = [];
    const rules: string[] = [];
    const height = editor.getOption(monaco.editor.EditorOption.lineHeight);
    const font = editor.getOption(monaco.editor.EditorOption.fontSize);
    const limit = Math.max(50, editor.getLayoutInfo().contentWidth - 30);
    const spacing = new Map<number, number>();
    for (const [i, f] of math.entries()) {
      if (f === current) continue;
      const start = model.getPositionAt(f.start),
        end = model.getPositionAt(f.end);
      const node = document.createElement('span');
      node.className = 'zt-formula';
      node.setAttribute('aria-label', '公式，点击编辑 ' + f.latex);
      node.style.fontSize = font + 'px';
      if (!render(node, f)) continue;
      const widgetId = id + '-' + i;
      node.style.visibility = 'hidden';
      host.append(node);
      const width = Math.ceil(node.getBoundingClientRect().width);
      const naturalHeight = Math.ceil(node.getBoundingClientRect().height);
      node.remove();
      node.style.visibility = '';
      const multiline = end.lineNumber - start.lineNumber;
      const extra = Math.max(0, naturalHeight + 4 - height * (1 + multiline));
      if (extra > 0) spacing.set(end.lineNumber, Math.max(extra, spacing.get(end.lineNumber) ?? 0));
      node.style.minHeight = Math.max(height * (1 + multiline), naturalHeight + 4) + 'px';
      node.style.maxWidth = limit + 'px';
      node.onmousedown = (event) => {
        event.preventDefault();
        event.stopPropagation();
        editor.focus();
        editor.setPosition(model.getPositionAt(f.start + (f.display ? 2 : 1)));
        refresh();
      };
      node.onmouseenter = (e) => tip(f, e.clientX, e.clientY);
      node.onmouseleave = hide;
      const w: monaco.editor.IContentWidget = {
        getId: () => widgetId,
        getDomNode: () => node,
        suppressMouseDown: true,
        getPosition: () => ({
          position: start,
          preference: [monaco.editor.ContentWidgetPositionPreference.EXACT],
        }),
      };
      const spacer = 'zt-space-' + widgetId;
      rules.push(
        '.monaco-editor .' + spacer + '{display:inline-block;width:' + Math.min(limit, width + 3) + 'px}',
      );
      marks.push({
        range: monaco.Range.fromPositions(start, end),
        options: {
          inlineClassName: 'zt-formula-mask',
          inlineClassNameAffectsLetterSpacing: true,
          afterContentClassName: spacer,
        },
      });
      widgets.push(w);
    }
    styles.textContent = rules.join('\n');
    dec.set(marks);
    if (spacing.size)
      editor.changeViewZones((a) => {
        for (const [line, px] of spacing)
          zones.push(a.addZone({ afterLineNumber: line, heightInPx: px, domNode: document.createElement('div') }));
      });
    for (const w of widgets) editor.addContentWidget(w);
  }
  let disposed = false;
  function schedule() {
    if (frame || disposed) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      refresh(true);
    });
  }
  const actions = [
    editor.onDidChangeModelContent(schedule),
    editor.onDidChangeCursorPosition(() => {
      if (!frame) refresh();
    }),
    editor.onDidFocusEditorText(() => refresh()),
    editor.onDidBlurEditorText(() => refresh()),
    editor.onDidChangeConfiguration((e) => {
      if (e.hasChanged(monaco.editor.EditorOption.fontSize) || e.hasChanged(monaco.editor.EditorOption.lineHeight))
        schedule();
    }),
    editor.onDidLayoutChange(schedule),
    editor.onDidScrollChange(hide),
    editor.onMouseLeave(hide),
    editor.onMouseMove((e) => {
      if ((e.event.target as HTMLElement)?.closest?.('.zt-formula')) return;
      const f = locate(e.target.position);
      if (f) tip(f, e.event.browserEvent.clientX, e.event.browserEvent.clientY);
      else hide();
    }),
  ];
  schedule();
  void document.fonts.ready.then(schedule);
  document.fonts.addEventListener('loadingdone', schedule);
  return () => {
    disposed = true;
    cancelAnimationFrame(frame);
    document.fonts.removeEventListener('loadingdone', schedule);
    actions.forEach((a) => a.dispose());
    clear();
    dec.clear();
    styles.remove();
    hover.remove();
  };
}
