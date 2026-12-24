import { useEffect, useRef } from 'react';
import * as monaco from '@theia/monaco-editor-core';
import '@theia/monaco-editor-core/esm/vs/editor/contrib/find/browser/findController.js';
import '@theia/monaco-editor-core/esm/vs/editor/contrib/suggest/browser/suggestController.js';
import '@theia/monaco-editor-core/esm/vs/editor/contrib/hover/browser/hoverContribution.js';
import { fenceAt } from '../common/code-blocks';
import type { EditorProps } from './props';
import { spreadsheetRows } from './paste';
import { referenceMenu } from './references';
import { mentionHints } from './mentions';
import { editorHover } from './hover';

const thesis = 'zufe-writing';
const bibliography = 'zufe-bibtex';
let initialized = false;
function setup() {
  if (initialized) return;
  initialized = true;
  monaco.languages.register({ id: thesis });
  monaco.languages.register({ id: bibliography });
  monaco.languages.setLanguageConfiguration(thesis, {
    wordPattern: /@[\w:-]+(?:\.[\w:-]+)*|@[\p{L}\p{N}_.:-]+|[\p{L}\p{N}_]+/gu,
  });
  monaco.languages.setMonarchTokensProvider(thesis, {
    defaultToken: '',
    tokenizer: {
      root: [
        [/^(\x60{3,}).*$/, 'type', '@code.$1'],
        [/^( {0,3}#{2,6}\s+.*?)(\s*\{#[^}]+\})$/, ['keyword', 'comment']],
        [/^ {0,3}#{2,6}\s+.*$/, 'keyword'],
        [/^ {0,3}#\s+.*$/, 'invalid'],
        [/!\[.*?\]\(.*?\)/, 'string'],
        [/\{#[\w.:-]+\}/, 'type'],
        [/\[\^[^\]]+\]|\^\[[^\]]+\]|\^[^\s^]+\^|~[^\s~]+~/, 'annotation'],
        [/@[\w:-]+(?:\.[\w:-]+)*/, 'tag'],
        [/\$\$/, 'number', '@math'],
        [/\$[^$\n]+\$/, 'number'],
        [/\*\*.*?\*\*/, 'strong'],
        [/\*[^*]+\*/, 'emphasis'],
        [/`[^`]+`/, 'string'],
        [/\|/, 'keyword'],
        [/^\s*[-+]\s/, 'keyword'],
      ],
      code: [
        [/^$S2\s*$/, 'type', '@pop'],
        [/(?:#|\/\/).*$/, 'comment'],
        [/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/, 'string'],
        [
          /\b(?:import|from|as|def|class|function|fn|let|const|var|if|then|else|for|in|while|return|break|continue|print|true|false|null|None|True|False)\b/,
          'keyword',
        ],
        [/\b\d+(?:\.\d+)?\b/, 'number'],
        [/\w+/, 'identifier'],
      ],
      math: [
        [/\$\$/, 'number', '@pop'],
        [/\\[A-Za-z]+/, 'keyword'],
        [/./, 'number'],
      ],
    },
  });
  monaco.languages.setMonarchTokensProvider(bibliography, {
    tokenizer: {
      root: [
        [/%.*/, 'comment'],
        [/@\w+/, 'keyword'],
        [/[\w.:-]+(?=\s*=)/, 'type'],
        [/"[^"]*"/, 'string'],
        [/[{}=,]/, 'delimiter'],
        [/\d+/, 'number'],
      ],
    },
  });
  for (const dark of [false, true]) {
    const heading = { foreground: dark ? '569CD6' : '000080', fontStyle: 'bold' };
    monaco.editor.defineTheme(dark ? 'zufe-night' : 'zufe-day', {
      base: dark ? 'vs-dark' : 'vs',
      inherit: true,
      rules: [
        { token: 'keyword', ...heading },
        { token: 'annotation', foreground: dark ? '89D185' : '187344' },
        { token: 'tag', foreground: dark ? 'DCDCAA' : '7837AA' },
        { token: 'type', foreground: dark ? '4EC9B0' : '007367' },
        { token: 'string', foreground: dark ? 'CE9178' : '157751' },
        { token: 'number', foreground: dark ? 'B5CEA8' : 'A34F14' },
        { token: 'strong', ...heading },
        { token: 'emphasis', fontStyle: 'italic' },
      ],
      colors: {
        'editor.background': dark ? '#1f1f1f' : '#ffffff',
        'editor.foreground': dark ? '#cccccc' : '#3b3b3b',
        'editorLineNumber.foreground': dark ? '#6e7681' : '#6e7681',
        'editorLineNumber.activeForeground': dark ? '#cccccc' : '#171184',
        'editor.lineHighlightBackground': dark ? '#252525' : '#f4f4f4',
        'editor.lineHighlightBorder': '#00000000',
        'editorCursor.foreground': dark ? '#aeafad' : '#000000',
      },
    });
  }
}

type Instance = monaco.editor.IStandaloneCodeEditor;
let syncing = false;
const models = new Map<string, monaco.editor.ITextModel>();
// Both split views receive React updates for the same Monaco model. A delayed
// render of a previous keystroke must never replace a newer buffer or move the
// caret backwards. Keep only values not yet acknowledged by the parent.
const pendingValues = new WeakMap<monaco.editor.ITextModel, Set<string>>();
// Both editor groups edit the same Monaco buffer. Keep undo history while navigating tabs.
function acquire(initial: EditorProps) {
  const existing = models.get(initial.id);
  if (existing) {
    models.delete(initial.id);
    models.set(initial.id, existing);
    return existing;
  }
  const model = monaco.editor.createModel(initial.value, initial.bib ? bibliography : thesis);
  models.set(initial.id, model);
  if (models.size > 24)
    for (const [id, old] of models) {
      if (!old.isAttachedToEditor() && old !== model) {
        old.dispose();
        models.delete(id);
        break;
      }
    }
  return model;
}
export function closeBuffers(root: string) {
  for (const [id, model] of models) {
    if (id.startsWith(root + '/') && !model.isAttachedToEditor()) {
      model.dispose();
      models.delete(id);
    }
  }
  for (const id of views.keys()) if (id.startsWith(root + '/')) views.delete(id);
}
const views = new Map<string, monaco.editor.ICodeEditorViewState>();
function insert(editor: Instance, text: string) {
  const range = editor.getSelection();
  if (!range) return;
  editor.focus();
  editor.pushUndoStop();
  editor.executeEdits('zufe', [{ range, text, forceMoveMarkers: true }]);
  editor.pushUndoStop();
  editor.focus();
}
function insideFence(model: monaco.editor.ITextModel, line: number) {
  const lines = model.getLinesContent();
  for (let i = 0; i < line; i++) {
    const block = fenceAt(lines, i);
    if (!block) continue;
    if (line <= block.endLine) return true;
    i = block.endLine - 1;
  }
  return false;
}

// A save may move footnote definitions to the end of the chapter. Keep each
// split editor anchored to its own paragraph, not to the old line number.
function preserveViews(model: monaco.editor.ITextModel, text: string) {
  const lines = text.split(/\r?\n/);
  function lineNumber(line: number) {
    const original = model.getLineContent(line);
    if (!original.trim() || lines[line - 1] === original) return line;
    if (line > lines.length && lines.at(-1)?.startsWith('{@')) return lines.length;
    const index = lines.indexOf(original);
    if (index >= 0 && lines.lastIndexOf(original) === index) return index + 1;
    if (lines.length < model.getLineCount()) {
      const adjusted = line + lines.length - model.getLineCount();
      if (adjusted > 0 && lines[adjusted - 1]?.startsWith('{@')) return adjusted;
    }
    return line;
  }
  function column(line: number, col: number) {
    const target = lines[lineNumber(line) - 1];
    return target?.startsWith('{@') && target !== model.getLineContent(line) && col > 1 ? target.length + 1 : col;
  }
  const views = monaco.editor
    .getEditors()
    .filter((view) => view.getModel() === model)
    .map((view) => ({
      view,
      state: view.saveViewState(),
      selections: view
        .getSelections()
        ?.map(
          (s) =>
            new monaco.Selection(
              lineNumber(s.selectionStartLineNumber),
              column(s.selectionStartLineNumber, s.selectionStartColumn),
              lineNumber(s.positionLineNumber),
              column(s.positionLineNumber, s.positionColumn),
            ),
        ),
    }));
  return () => {
    for (const { view, state, selections } of views) {
      if (state) view.restoreViewState(state);
      if (selections?.length) view.setSelections(selections);
    }
  };
}

export function Editor(props: EditorProps) {
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<Instance | null>(null);
  const menu = useRef<ReturnType<typeof referenceMenu> | undefined>(undefined);
  const last = useRef(props);
  last.current = props;
  useEffect(() => {
    setup();
    const initial = last.current;
    const host = container.current!;
    const model = acquire(initial);
    const viewId = initial.id + '#' + initial.group;
    const editor = monaco.editor.create(host, {
      model,
      automaticLayout: true,
      fixedOverflowWidgets: true,
      ariaLabel: initial.bib ? '文献源码' : '论文正文',
      fontFamily: 'Menlo, Consolas, "PingFang SC", "Microsoft YaHei", monospace',
      padding: { top: 4, bottom: 32 },
      minimap: { enabled: false },
      glyphMargin: false,
      folding: false,
      scrollBeyondLastLine: false,
      lineNumbersMinChars: 4,
      renderLineHighlight: 'line',
      guides: { indentation: false },
      contextmenu: false,
      // Theia cannot resolve Monaco's private model URIs as workspace files.
      // Use the manuscript's own reference hover instead of a workspace query.
      occurrencesHighlight: 'off',
      wordBasedSuggestions: 'off',
      quickSuggestions: false,
      suggestOnTriggerCharacters: true,
      suggest: { showStatusBar: false },
      unicodeHighlight: { ambiguousCharacters: false, invisibleCharacters: false, nonBasicASCII: false },
      scrollbar: { verticalScrollbarSize: 9, horizontalScrollbarSize: 9 },
      lightbulb: { enabled: monaco.editor.ShowLightbulbIconMode.Off },
    });
    instance.current = editor;
    const prev = views.get(viewId);
    if (prev) editor.restoreViewState(prev);
    const cursor = () => {
      const pos = editor.getPosition();
      if (pos) last.current.onCursor(pos.lineNumber, pos.column);
    };
    editor.onDidChangeCursorPosition(cursor);
    editor.onDidChangeCursorSelection(({ selection, source }) => {
      if (syncing || source === 'zufe.preview' || !editor.hasTextFocus()) return;
      last.current.onSelection(
        selection.isEmpty()
          ? undefined
          : {
              id: last.current.chapterId,
              start: model.getOffsetAt(selection.getStartPosition()),
              end: model.getOffsetAt(selection.getEndPosition()),
            },
      );
    });
    editor.onDidFocusEditorText(() => last.current.onFocus());
    cursor();
    const sub = editor.onDidChangeModelContent((event) => {
      if (syncing || !editor.hasTextFocus()) return;
      const value = editor.getValue();
      const pending = pendingValues.get(model) ?? new Set<string>();
      if (pending.size >= 32) pending.delete(pending.values().next().value!);
      pending.add(value);
      pendingValues.set(model, pending);
      const change = event.changes[0];
      const end = change ? model.getPositionAt(change.rangeOffset + change.text.length) : editor.getPosition()!;
      last.current.onChange(
        value,
        end.lineNumber,
        end.column,
        event.isUndoing || event.isRedoing,
        event.changes.length === 1 ? change.range : undefined,
      );
    });
    if (!initial.bib) menu.current = referenceMenu(editor, () => last.current, insideFence);
    const removeHover = initial.bib
      ? undefined
      : editorHover(
          editor,
          () => last.current,
          insideFence,
          () => !!menu.current?.active,
        );
    const paste = (event: ClipboardEvent) => {
      if (last.current.bib || last.current.readOnly || !event.clipboardData) return;
      const text = event.clipboardData.getData('text/plain');
      if (!text.includes('\t') || insideFence(model, editor.getPosition()!.lineNumber)) return;
      const rows = spreadsheetRows(text);
      if (rows) {
        event.preventDefault();
        event.stopPropagation();
        last.current.onTablePaste(rows);
      }
    };
    host.addEventListener('paste', paste, true);
    return () => {
      host.removeEventListener('paste', paste, true);
      const state = editor.saveViewState();
      if (state) views.set(viewId, state);
      if (views.size > 100) views.delete(views.keys().next().value!);
      menu.current?.dispose();
      menu.current = undefined;
      removeHover?.();
      sub.dispose();
      editor.dispose();
      if (!model.isAttachedToEditor()) pendingValues.delete(model);
      instance.current = null;
    };
  }, [props.id, props.bib]);
  useEffect(() => {
    menu.current?.refresh();
  }, [props.targets, props.assets, props.tables, props.readOnly]);
  useEffect(() => {
    const editor = instance.current!;
    const model = editor.getModel()!;
    const matches = editor.getValue() === props.value;
    if (!matches && pendingValues.get(model)?.has(props.value)) return;
    pendingValues.delete(model);
    if (matches) return;
    syncing = true;
    try {
      const restore = preserveViews(model, props.value);
      editor.pushUndoStop();
      editor.executeEdits(
        'zufe.normalize',
        [{ range: model.getFullModelRange(), text: props.value }],
        editor.getSelections() ?? undefined,
      );
      editor.pushUndoStop();
      restore();
    } finally {
      syncing = false;
    }
  }, [props.id, props.value]);
  useEffect(() => {
    instance.current?.updateOptions({
      theme: props.dark ? 'zufe-night' : 'zufe-day',
      fontSize: props.fontSize,
      lineHeight: Math.ceil(props.fontSize * 1.55),
      lineNumbers: props.lineNumbers ? 'on' : 'off',
      wordWrap: props.wrap ? 'on' : 'off',
      readOnly: props.readOnly ?? false,
    });
  }, [props.id, props.dark, props.fontSize, props.lineNumbers, props.wrap, props.readOnly]);
  useEffect(() => {
    const editor = instance.current;
    if (!editor || props.bib) return;
    return mentionHints(editor, props);
  }, [props.id, props.value, props.targets, props.bib, props.fontSize, props.readOnly]);
  useEffect(() => {
    const model = instance.current?.getModel();
    if (!model) return;
    monaco.editor.setModelMarkers(
      model,
      thesis,
      props.issues
        .filter((i) => i.line)
        .map((i) => {
          const line = Math.min(model.getLineCount(), Math.max(1, i.line!));
          const max = model.getLineMaxColumn(line);
          const start = Math.min(Math.max(1, i.column ?? 1), max);
          return {
            message: i.message,
            severity: i.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
            startLineNumber: line,
            endLineNumber: line,
            startColumn: start,
            endColumn: Math.min(Math.max(start + 1, i.endColumn ?? max), max),
          };
        }),
    );
  }, [props.id, props.issues]);
  useEffect(() => {
    if (!props.jump) return;
    const editor = instance.current!;
    if ('range' in props.jump) {
      const { range, keepFocus } = props.jump;
      const model = editor.getModel()!;
      if (props.chapterId !== range.id) return;
      const selected = monaco.Range.fromPositions(
        model.getPositionAt(range.start),
        model.getPositionAt(range.end),
      );
      editor.setSelection(selected, 'zufe.preview');
      editor.revealRangeInCenterIfOutsideViewport(selected, monaco.editor.ScrollType.Immediate);
      if (!keepFocus) editor.focus();
      return;
    }
    editor.setPosition({ lineNumber: props.jump.line, column: props.jump.column ?? 1 });
    editor.revealLineInCenterIfOutsideViewport(props.jump.line);
    editor.focus();
  }, [props.jump]);
  useEffect(() => {
    if (props.insert && !last.current.readOnly)
      insert(instance.current!, props.bib ? props.insert.text : props.names.display(props.insert.text));
  }, [props.insert]);
  return (
    <div ref={container} style={{ height: '100%', width: '100%', overflow: 'hidden', minHeight: 0, flex: 1 }} />
  );
}
