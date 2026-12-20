import * as React from 'react';
import { createRoot } from 'react-dom/client';
import * as monaco from '@theia/monaco-editor-core';
import type { EditorProps } from './props';
import { formulas, type Formula } from '../common/inline-math';
import { referenceAt, types } from './reference-hover';
import { render } from './math';
import { Thumbnail } from './ImageLibrary';
import { TablePreview } from './TableEditor';

function Equation({ latex }: { latex: string }) {
  const node = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    if (node.current && !render(node.current, { latex, start: 0, end: 0, display: true }))
      node.current.textContent = latex;
  }, [latex]);
  return <div className="zt-reference-equation" ref={node} />;
}

function Preview({
  hit,
  root,
  service,
  names,
}: Pick<EditorProps, 'root' | 'service' | 'names'> & { hit: NonNullable<ReturnType<typeof referenceAt>> }) {
  const { item, asset, table } = hit;
  const [label, icon] = types[item.kind];
  // A pasted spreadsheet can be thousands of rows. A tooltip only needs a
  // sample, never an offscreen rendering of the whole source table.
  const sample =
    table && (table.rows.length > 6 || table.rows[0].length > 6)
      ? { ...table, rows: table.rows.slice(0, 6).map((row) => row.slice(0, 6)) }
      : table;
  return (
    <>
      <div className="zt-reference-heading">
        <i aria-hidden className={'codicon codicon-' + icon} />
        {label}
        <code>@{item.displayName}</code>
      </div>
      {item.kind === 'equation' ? (
        <Equation latex={item.title} />
      ) : (
        <div className="zt-reference-title">{names.display(item.title)}</div>
      )}
      {item.block?.kind === 'code' && (
        <pre className="zt-hover-code">{item.block.source.split('\n').slice(0, 10).join('\n')}</pre>
      )}
      {asset && (
        <div className="zt-reference-image">
          <Thumbnail asset={asset} root={root} service={service} />
        </div>
      )}
      {sample && (
        <div className="zt-reference-table">
          <TablePreview table={sample} display={names.display} />
        </div>
      )}
      {table && sample !== table && (
        <small className="zt-reference-count">
          仅预览部分单元格，共 {table.rows.length} 行 × {table.rows[0].length} 列
        </small>
      )}
      {item.chapterLabel && item.title !== item.chapterLabel && (
        <div className="zt-reference-chapter">{item.chapterLabel}</div>
      )}
    </>
  );
}

// One mouse target owns the preview. Source stays in Monaco and remains
// selectable even while an asynchronous image or table is being laid out.
export function editorHover(
  editor: monaco.editor.IStandaloneCodeEditor,
  props: () => EditorProps,
  fenced: (model: monaco.editor.ITextModel, line: number) => boolean,
  completing: () => boolean,
) {
  const model = editor.getModel()!;
  const host = editor.getDomNode()!;
  function popup(name: string) {
    const node = document.createElement('div');
    node.className = name;
    node.setAttribute('role', 'tooltip');
    node.hidden = true;
    (host.closest('.zt-workspace') || host).append(node);
    return node;
  }
  const math = popup('zt-formula-popup');
  const reference = popup('zt-reference-popup');
  const root = createRoot(reference);
  let current: HTMLElement | undefined,
    location = -1;
  let version = -1,
    ranges: Formula[] = [];
  let x = 0,
    y = 0;
  function hide() {
    if (!current) return;
    current.hidden = true;
    if (current === reference) root.render(null);
    current = undefined;
    location = -1;
  }
  function place() {
    if (!current) return;
    const w = current.offsetWidth,
      h = current.offsetHeight;
    current.style.left = Math.max(6, Math.min(x - 12, window.innerWidth - w - 10)) + 'px';
    current.style.top = Math.max(6, y > h + 24 ? y - h - 16 : Math.min(y + 22, window.innerHeight - h - 8)) + 'px';
  }
  const observer = new ResizeObserver(place);
  observer.observe(reference);
  observer.observe(math);
  const events = [
    editor.onDidChangeModelContent(hide),
    editor.onDidScrollChange(hide),
    editor.onDidLayoutChange(hide),
    editor.onDidBlurEditorText(hide),
    editor.onMouseLeave(hide),
    editor.onMouseDown(hide),
    editor.onKeyDown(hide),
    editor.onMouseMove((e) => {
      if (
        completing() ||
        e.target.type !== monaco.editor.MouseTargetType.CONTENT_TEXT ||
        e.event.browserEvent.buttons
      )
        return hide();
      // Monaco's position is the nearest caret. Its range identifies the
      // actual character even on the right half of the final glyph.
      const pos = e.target.range?.getStartPosition() ?? e.target.position;
      if (version !== model.getVersionId()) {
        version = model.getVersionId();
        ranges = formulas(model.getValue());
      }
      const offset = model.getOffsetAt(pos);
      const formula = ranges.find((f) => offset >= f.start && offset < f.end);
      if (formula) {
        if (current === math && location === formula.start) return;
        hide();
        if (!render(math, formula)) return;
        current = math;
        location = formula.start;
      } else {
        const hit = referenceAt(model.getLineContent(pos.lineNumber), pos.column - 1, props(), pos.lineNumber);
        if (!hit) return hide();
        const start = offset - pos.column + 1 + hit.offset;
        if (current === reference && location === start) return;
        hide();
        if (fenced(model, pos.lineNumber)) return;
        current = reference;
        location = start;
        reference.dataset.key = hit.item.key;
        reference.dataset.kind = hit.item.kind;
        root.render(
          <Preview
            names={props().names}
            key={hit.item.key}
            hit={hit}
            root={props().root}
            service={props().service}
          />,
        );
      }
      x = e.event.browserEvent.clientX;
      y = e.event.browserEvent.clientY;
      current.hidden = false;
      place();
    }),
  ];
  return () => {
    events.forEach((e) => e.dispose());
    observer.disconnect();
    reference.remove();
    math.remove();
    // Editor cleanup may itself run inside a React commit.
    queueMicrotask(() => root.unmount());
  };
}
