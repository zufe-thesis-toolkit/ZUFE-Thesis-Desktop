import { useEffect, useRef } from 'react';
import * as monaco from '@theia/monaco-editor-core';
import '@theia/monaco-editor-core/esm/vs/editor/contrib/find/browser/findController.js';
import '@theia/monaco-editor-core/esm/vs/editor/contrib/suggest/browser/suggestController.js';
import '@theia/monaco-editor-core/esm/vs/editor/contrib/hover/browser/hoverContribution.js';
import { newKey } from '../common/markdown';
import type { EditorProps } from './props';
import { pastedTable } from './paste';

const thesis = 'zufe-writing';
const bibliography = 'zufe-bibtex';
const nouns = { figure: '插图', table: '表格', equation: '公式', section: '章节', bib: '文献' };
let initialized = false;
function setup() {
  if (initialized) return;
  initialized = true;
  monaco.languages.register({ id: thesis });
  monaco.languages.register({ id: bibliography });
  monaco.languages.setMonarchTokensProvider(thesis, {
    defaultToken: '',
    tokenizer: {
      root: [
        [/^(#{2,6}\s+.*?)(\s*\{#[^}]+\})$/, ['keyword', 'comment']],
        [/^#{2,6}\s+.*$/, 'keyword'],
        [/^#\s+.*$/, 'invalid'],
        [/!\[.*?\]\(.*?\)/, 'string'],
        [/\{#[\w.:-]+\}/, 'type'],
        [/@[\w.:-]+/, 'tag'],
        [/\$\$/, 'number', '@math'],
        [/\$[^$\n]+\$/, 'number'],
        [/\*\*.*?\*\*/, 'strong'],
        [/\*[^*]+\*/, 'emphasis'],
        [/`[^`]+`/, 'string'],
        [/\|/, 'keyword'],
        [/^\s*[-+]\s/, 'keyword'],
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
    monaco.editor.defineTheme(dark ? 'zufe-night' : 'zufe-day', {
      base: dark ? 'vs-dark' : 'vs',
      inherit: true,
      rules: [
        { token: 'keyword', foreground: dark ? '569CD6' : '000080', fontStyle: 'bold' },
        { token: 'tag', foreground: dark ? 'DCDCAA' : '7837AA' },
        { token: 'type', foreground: dark ? '4EC9B0' : '007367' },
        { token: 'string', foreground: dark ? 'CE9178' : '157751' },
        { token: 'number', foreground: dark ? 'B5CEA8' : 'A34F14' },
        { token: 'strong', fontStyle: 'bold' },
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
function assist(editor: Instance, props: () => EditorProps) {
  const kind = monaco.languages.CompletionItemKind;
  const completion = monaco.languages.registerCompletionItemProvider(thesis, {
    provideCompletionItems(model, pos) {
      const before = model.getLineContent(pos.lineNumber).slice(0, pos.column - 1);
      const query = before.match(/@([^@\s]*)$/u);
      if (!query || !editor.hasTextFocus() || model !== editor.getModel()) return;
      const start = pos.column - query[0].length;
      const blank = !before.slice(0, start - 1).trim();
      const range = new monaco.Range(pos.lineNumber, start, pos.lineNumber, pos.column);
      const suggestions: monaco.languages.CompletionItem[] = [];
      const { assets, targets } = props();
      for (const asset of assets) {
        suggestions.push({
          range,
          kind: kind.File,
          sortText: blank ? '0' : '9',
          label: '插入图片 · ' + asset.name,
          filterText: '@' + asset.name,
          insertText: (blank ? '' : '\n\n') + '![${1:图题}](' + asset.path + '){#' + newKey('figure') + '}\n\n$0',
          insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
        });
      }
      for (const t of targets) {
        suggestions.push({
          range,
          kind: kind.Reference,
          sortText: blank ? '9' : '0',
          label: nouns[t.kind] + ' · ' + t.title,
          detail: '@' + t.key,
          filterText: '@' + t.title + ' ' + t.key,
          insertText: '@' + t.key,
        });
      }
      return { suggestions };
    },
  });
  const hover = monaco.languages.registerHoverProvider(thesis, {
    provideHover(model, pos) {
      if (model !== editor.getModel() || !editor.hasTextFocus()) return;
      for (const m of model.getLineContent(pos.lineNumber).matchAll(/@([\p{L}\p{N}_.:-]+)/gu)) {
        const start = m.index! + 1;
        if (pos.column < start || pos.column > start + m[0].length) continue;
        const item = props().targets.find((t) => t.key === m[1]);
        if (item)
          return {
            contents: [{ value: nouns[item.kind] + ' · ' + item.title.replace(/[\\[\]()*_`<>]/g, '\\$&') }],
          };
      }
    },
  });
  return () => {
    completion.dispose();
    hover.dispose();
  };
}

export function Editor(props: EditorProps) {
  const container = useRef<HTMLDivElement>(null);
  const instance = useRef<Instance | null>(null);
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
    editor.onDidFocusEditorText(() => last.current.onFocus());
    cursor();
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => last.current.onSave());
    const sub = editor.onDidChangeModelContent((event) => {
      const value = editor.getValue();
      if (syncing || value === last.current.value || !editor.hasTextFocus()) return;
      last.current.onChange(value);
      // Composition and pasted @ characters do not always fire Monaco's onDidType.
      if (!last.current.bib && event.changes.length === 1 && event.changes[0].text.endsWith('@')) {
        queueMicrotask(() => {
          if (editor.hasTextFocus()) editor.trigger('zufe', 'editor.action.triggerSuggest', {});
        });
      }
    });
    const deactivate = assist(editor, () => last.current);
    const paste = (event: ClipboardEvent) => {
      if (last.current.bib || last.current.readOnly || !event.clipboardData) return;
      const text = event.clipboardData.getData('text/plain');
      if (!text.includes('\t')) return;
      const table = pastedTable(text, newKey('table'));
      if (table) {
        event.preventDefault();
        event.stopPropagation();
        insert(editor, '\n\n' + table + '\n\n');
      }
    };
    host.addEventListener('paste', paste, true);
    return () => {
      host.removeEventListener('paste', paste, true);
      const state = editor.saveViewState();
      if (state) views.set(viewId, state);
      if (views.size > 100) views.delete(views.keys().next().value!);
      deactivate();
      sub.dispose();
      editor.dispose();
      instance.current = null;
    };
  }, [props.id, props.bib]);
  useEffect(() => {
    const editor = instance.current!;
    if (editor.getValue() === props.value) return;
    const state = editor.saveViewState();
    syncing = true;
    try {
      const model = editor.getModel()!;
      editor.pushUndoStop();
      editor.executeEdits(
        'zufe.normalize',
        [{ range: model.getFullModelRange(), text: props.value }],
        editor.getSelections() ?? undefined,
      );
      editor.pushUndoStop();
      if (state) editor.restoreViewState(state);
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
    const model = instance.current?.getModel();
    if (!model) return;
    monaco.editor.setModelMarkers(
      model,
      thesis,
      props.issues
        .filter((i) => i.line)
        .map((i) => {
          const line = Math.min(model.getLineCount(), Math.max(1, i.line!));
          return {
            message: i.message,
            severity: i.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
            startLineNumber: line,
            endLineNumber: line,
            startColumn: 1,
            endColumn: model.getLineMaxColumn(line),
          };
        }),
    );
  }, [props.id, props.issues]);
  useEffect(() => {
    if (!props.jump) return;
    const editor = instance.current!;
    editor.setPosition({ lineNumber: props.jump.line, column: 1 });
    editor.revealLineInCenterIfOutsideViewport(props.jump.line);
    editor.focus();
  }, [props.jump]);
  useEffect(() => {
    if (props.insert && !last.current.readOnly) insert(instance.current!, props.insert.text);
  }, [props.insert]);
  return (
    <div ref={container} style={{ height: '100%', width: '100%', overflow: 'hidden', minHeight: 0, flex: 1 }} />
  );
}
