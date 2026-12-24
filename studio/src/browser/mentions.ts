import * as monaco from '@theia/monaco-editor-core';
import { proseLines } from '../common/images';
import type { Target } from '../common/protocol';
import type { EditorProps } from './props';

// Use each view's actual space after the resource token. An injected string
// is measured in source columns before CSS is applied and can wrap the link
// halfway through a word, even when the smaller caption would fit on one line.
function captionWidget(
  editor: monaco.editor.IStandaloneCodeEditor,
  position: monaco.Position,
  props: EditorProps,
  target: Target,
  text: string,
): monaco.editor.IContentWidget {
  const host = document.createElement('div');
  const row = document.createElement('div');
  row.className = 'zt-caption';
  host.append(row);
  const size = Math.round(props.fontSize * 0.82);
  row.style.fontSize = size + 'px';
  row.style.height = editor.getOption(monaco.editor.EditorOption.lineHeight) + 'px';
  const hint = document.createElement('span');
  hint.className = 'zt-caption-hint';
  hint.title = hint.textContent = text;
  const link = document.createElement('button');
  link.className = 'zt-caption-link';
  const gear = document.createElement('i');
  gear.className = 'codicon codicon-settings-gear';
  gear.setAttribute('aria-hidden', 'true');
  link.append(gear, '点此进行设置');
  link.title = target.kind === 'equation' ? '编辑公式名称和内容' : '编辑' + text.split('：')[0];
  link.setAttribute('aria-label', link.title + '，' + text);
  link.onclick = () => props.onSettings(target);
  row.append(hint, link);
  return {
    getId: () => 'zufe.caption.' + position.lineNumber,
    getDomNode: () => host,
    getPosition: () => ({ position, preference: [monaco.editor.ContentWidgetPositionPreference.EXACT] }),
    suppressMouseDown: true,
    afterRender(_, coordinate) {
      if (!coordinate) return;
      const { contentWidth, verticalScrollbarWidth } = editor.getLayoutInfo();
      const space = contentWidth - verticalScrollbarWidth - coordinate.left + editor.getScrollLeft() - 8;
      row.style.width = Math.max(0, space) + 'px';
      hint.hidden = space < size * 10;
      link.classList.toggle('zt-caption-gear', space < size * 7.5);
    },
  };
}

// Widgets cannot enter the clipboard, undo buffer, exported PDF or Typst sources.
export function mentionHints(editor: monaco.editor.IStandaloneCodeEditor, props: EditorProps) {
  const model = editor.getModel()!;
  const targets = new Map<number, Target>();
  const citations = new Set<string>();
  for (const target of props.targets) {
    if (target.kind === 'bib') citations.add(target.key);
    if (target.chapterId === props.chapterId && target.line && (target.block || target.table || target.assetPath))
      targets.set(target.line, target);
  }
  const ranges: monaco.editor.IModelDeltaDecoration[] = [];
  const widgets: monaco.editor.IContentWidget[] = [];
  const lines = model.getLinesContent();
  proseLines(lines, (line, i) => {
    if (!line.includes('@')) return;
    const n = i + 1;
    for (const { from, to, block, key } of props.names.mentions(line)) {
      const range = new monaco.Range(n, from + 1 - Number(block), n, to + 1 + Number(block));
      const inlineClassName = citations.has(key) ? 'zt-citation-token' : block ? 'zt-block-token' : 'zt-ref-token';
      ranges.push({ range, options: { inlineClassName } });
      if (!block || props.readOnly || line.trim() !== line.slice(from - 1, to + 1)) continue;
      const target = targets.get(n);
      if (!target) continue;
      const canonical =
        target.block?.key ??
        target.table?.key ??
        (target.assetPath
          ? 'fig-' + props.assets.find((a) => a.path === target.assetPath)?.reference
          : target.key);
      if (canonical !== key && target.key !== key) continue;
      const equation = target.kind === 'equation';
      const label = equation
        ? ''
        : target.kind === 'code'
          ? '代码题注：'
          : target.kind === 'figure'
            ? '图注：'
            : '表注：';
      const value = equation
        ? target.block?.name || target.displayName || props.names.displayName(key)
        : props.names.display(target.kind === 'code' ? target.caption || '未设置' : target.title || '未设置');
      widgets.push(
        captionWidget(editor, range.getEndPosition(), props, target, label + value.replace(/\s+/g, ' ')),
      );
    }
  });
  const collection = editor.createDecorationsCollection(ranges);
  for (const widget of widgets) editor.addContentWidget(widget);
  return () => {
    for (const widget of widgets) editor.removeContentWidget(widget);
    collection.clear();
  };
}
