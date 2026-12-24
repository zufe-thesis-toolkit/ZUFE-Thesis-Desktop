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
  const hints: Array<{ range: monaco.Range; text: string; label: string }> = [];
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
      const label =
        target.kind === 'equation'
          ? '独立公式'
          : target.kind === 'code'
            ? '代码题注：'
            : target.kind === 'figure'
              ? '图注'
              : '表注';
      const text =
        target.kind === 'equation'
          ? label
          : target.kind === 'code'
            ? label + (target.caption || '未设置')
            : label + ' ' + (target.title || '未设置');
      hints.push({ range, text: props.names.display(text), label });
    }
  });
  const collection = editor.createDecorationsCollection();
  const cursorStops = monaco.editor.InjectedTextCursorStops.None;
  let columns = -1;
  // Monaco wraps injected text using editor columns before applying its
  // smaller CSS font. Reserve space for the whole link even in a split pane.
  function fit(layout: monaco.editor.EditorLayoutInfo) {
    if (columns === layout.viewportColumn) return;
    columns = layout.viewportColumn;
    const decorations = ranges.slice();
    for (const { range, text, label } of hints) {
      const end = range.collapseToEnd();
      const available = columns + 1 - editor.getVisibleColumnFromPosition(end.getEndPosition());
      const link = available >= 2 * text.length + 16 ? '点此进行设置' : '设置';
      const room = available - 2 * link.length;
      const limit = Math.min(30, Math.floor((room - 4) / 2));
      let hint = '';
      if (limit > label.length + 2) {
        const letters = Array.from(text);
        hint = '  ' + (letters.length > limit ? letters.slice(0, limit - 1).join('') + '…' : text) + '  ';
      } else if (room >= label.length * 2 + 1) {
        hint = ' ' + label + (label.endsWith('：') ? '' : ' ');
      }
      if (hint) {
        decorations.push({
          range,
          options: { after: { content: hint, inlineClassName: 'zt-caption-hint', cursorStops } },
        });
      }
      decorations.push({
        range: end,
        options: {
          showIfCollapsed: true,
          after: {
            content: (hint ? '' : '  ') + link,
            inlineClassName: 'zt-caption-link zt-edit-line-' + end.startLineNumber,
            cursorStops,
          },
        },
      });
    }
    collection.set(decorations);
  }
  fit(editor.getLayoutInfo());
  const resize = hints.length ? editor.onDidLayoutChange(fit) : undefined;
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
    resize?.dispose();
    collection.clear();
  };
}
