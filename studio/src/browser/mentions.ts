import * as monaco from '@theia/monaco-editor-core';
import { proseLines } from '../common/images';
import type { Target } from '../common/protocol';
import type { EditorProps } from './props';

// Small inlay hints are decorations owned by each editor view, not text. They
// cannot enter the clipboard, undo buffer, exported PDF or Typst sources.
export function mentionHints(editor: monaco.editor.IStandaloneCodeEditor, props: EditorProps) {
  const host = editor.getDomNode()!;
  const model = editor.getModel()!;
  const targets = new Map<number, Target>();
  const citations = new Set<string>();
  for (const target of props.targets) {
    if (target.kind === 'bib') citations.add(target.key);
    if (target.chapterId === props.chapterId && target.line && (target.block || target.table || target.assetPath))
      targets.set(target.line, target);
  }
  const ranges: monaco.editor.IModelDeltaDecoration[] = [];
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
      const caption =
        target.kind === 'equation'
          ? '独立公式'
          : target.kind === 'code'
            ? '代码题注：' + (target.caption || '未设置')
            : (target.kind === 'figure' ? '图注 ' : '表注 ') + (target.title || '未设置');
      // Constrain the hint to the available line; the full caption can be
      // viewed on hover or by opening the settings action.
      const space = editor.getLayoutInfo().contentWidth - (editor.getOffsetForColumn(n, to + 2) || 0);
      const max = Math.min(
        30,
        Math.max(target.kind === 'code' ? 5 : 3, Math.floor((space - 116) / props.fontSize)),
      );
      const text = props.names.display(caption);
      const hint = text.length > max ? text.slice(0, max) + '…' : text;
      const cursorStops = monaco.editor.InjectedTextCursorStops.None;
      const end = range.collapseToEnd();
      ranges.push(
        {
          range,
          options: { after: { content: '   ' + hint + '   ', inlineClassName: 'zt-caption-hint', cursorStops } },
        },
        {
          range: end,
          options: {
            showIfCollapsed: true,
            after: { content: '点此进行设置', inlineClassName: 'zt-caption-link zt-edit-line-' + n, cursorStops },
          },
        },
      );
    }
  });
  const collection = editor.createDecorationsCollection(ranges);
  function open(e: MouseEvent) {
    if (e.button !== 0) return;
    const el = (e.target as Element)?.closest('.zt-caption-link');
    const line = el?.className.match(/zt-edit-line-(\d+)/)?.[1];
    const target = line && targets.get(Number(line));
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    props.onSettings(target);
  }
  host.addEventListener('mousedown', open, true);
  return () => {
    host.removeEventListener('mousedown', open, true);
    collection.clear();
  };
}
