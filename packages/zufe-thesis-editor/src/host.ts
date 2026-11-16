import { Editor, type JSONContent } from '@tiptap/core';
import { buildExtensions } from './editor';
import { deleteEditorBlock, duplicateEditorBlock, editorBlocks, moveEditorBlock } from './blockhandle';
import { replaceAll, replaceCurrent, searchNav, searchStatus, setSearch } from './search';
import { buildRegistry, createSection, normalizeDocument, findBrokenReferences, safeAssetPath, validateProject, type Project, type Section } from './thesis';
import { referenceDisplay } from './workbench/reference-display';
import { createPageSurface, type PageSurface } from './workbench/page-surface';
import type { Compilation } from './workbench/native';
import type { ThesisCommand, ThesisEditorHandle, ThesisEditorOptions, ThesisEditorRequest, ThesisEditorState } from './host-types';

const sectionOrder = ['abstract-cn', 'abstract-en', 'body', 'conclusion', 'appendix', 'acknowledgements'];
const sectionNames = { 'abstract-cn': '中文摘要', 'abstract-en': '英文摘要', body: '正文', conclusion: '结论', appendix: '附录', acknowledgements: '致谢' };
function element(tag: string, className: string): HTMLElement { const node = document.createElement(tag); node.className = className; return node; }
function editorDocument(project: Project): JSONContent {
  return { type: 'doc', attrs: { info: project.info, bibliography: project.bibliography }, content: [...project.sections].sort((a, b) => sectionOrder.indexOf(a.kind) - sectionOrder.indexOf(b.kind)).map(section => ({
    type: 'thesisSection', attrs: { id: section.id, kind: section.kind, title: section.title, enabled: section.enabled },
    content: section.content.content?.length ? section.content.content : [{ type: 'paragraph' }],
  })) };
}
/** Oleafly owns the shell. Typst owns every visible document glyph; TipTap
 * owns the semantic block model, transactions and history, never page layout. */
export function mountThesisEditor(container: HTMLElement, options: ThesisEditorOptions): ThesisEditorHandle {
  let project = validateProject(options.project);
  let compilation: Compilation | null = null;
  let destroyed = false;
  let editor!: Editor;
  let surface: PageSurface | undefined;
  let registry = buildRegistry(project);
  let brokenReferences = findBrokenReferences(project).length;
  const instanceId = crypto.randomUUID();
  const root = element('div', 'zufe-thesis-editor');
  const pages = element('div', 'zufe-pages');
  const loading = element('div', 'zufe-page-loading'); loading.textContent = '正在准备论文页面…'; loading.setAttribute('role', 'status');
  const host = element('div', 'zufe-document-model'); host.setAttribute('aria-hidden', 'true');
  root.append(loading, pages, host); container.append(root);
  const report = (error: unknown) => options.onError?.(error instanceof Error ? error : new Error(String(error)));
  function request(action: ThesisEditorRequest): void { flush(); options.onRequest?.(action); }
  function snapshot(): Project { return structuredClone(project); }
  function selectedBlock() {
    return editorBlocks(editor.state.doc).find(block => editor.state.selection.from >= block.pos && editor.state.selection.from < block.pos + block.node.nodeSize);
  }
  function state(): ThesisEditorState {
    const block = selectedBlock();
    const node = block?.node;
    return {
      canUndo: editor.can().undo(), canRedo: editor.can().redo(),
      bold: editor.isActive('bold'), italic: editor.isActive('italic'), underline: editor.isActive('underline'), strike: editor.isActive('strike'), code: editor.isActive('code'),
      inTable: editor.isActive('table'), headingLevel: editor.isActive('heading') ? Number(editor.getAttributes('heading').level) : 0,
      selectedBlockId: typeof node?.attrs.id === 'string' ? node.attrs.id : null,
      selection: { from: editor.state.selection.from, to: editor.state.selection.to },
      object: node && ['image', 'table', 'mathBlock', 'codeListing'].includes(node.type.name) ? { id: String(node.attrs.id), type: node.type.name, attrs: { ...node.attrs } } : null,
      references: registry.map(target => ({ ...target })), brokenReferences, mode: 'accurate', fallbackReason: null, search: searchStatus(editor),
    };
  }
  function notifyState(): void { if (editor && !destroyed) options.onState?.(state()); }
  function updateBadges(): void {
    for (const badge of host.querySelectorAll<HTMLElement>('[data-ref]')) {
      const target = registry.find(item => item.id === badge.dataset.ref || item.label === badge.dataset.ref);
      const display = referenceDisplay(target, compilation, project.revision);
      badge.classList.toggle('broken-reference', display.broken); badge.classList.toggle('reference-pending', display.pending);
      badge.title = display.broken ? '引用目标已不存在或未包含在本稿中' : display.pending ? '排版完成后更新编号' : target?.title ?? '';
      if (badge.textContent !== display.text) badge.textContent = display.text;
    }
  }
  function changed(): void {
    const doc = editor.getJSON();
    project.info = structuredClone(doc.attrs!.info); project.bibliography = structuredClone(doc.attrs!.bibliography);
    project.sections = (doc.content ?? []).map(section => ({ ...section.attrs, content: { type: 'doc', content: section.content ?? [] } })) as Section[];
    project.revision++;
    registry = buildRegistry(project); brokenReferences = findBrokenReferences(project).length;
    updateBadges(); options.onChange?.(snapshot()); notifyState();
  }
  editor = new Editor({
    element: host, content: editorDocument(project), editable: options.editable ?? true,
    extensions: buildExtensions([], true, { renderMath: options.renderMath, onStructureRejected: message => report(new Error(message)) }),
    onUpdate: changed,
    onSelectionUpdate: ({ transaction }) => {
      // Document updates publish their final state after changed() synchronizes
      // the project. Selection-only moves still update the toolbar immediately.
      if (transaction.docChanged && !options.onSelection) return;
      const selectionState = state();
      if (!transaction.docChanged) options.onState?.(selectionState);
      options.onSelection?.(selectionState);
    },
    onTransaction: ({ transaction }) => surface?.applyTransaction(transaction, project.revision + 1),
    editorProps: {
      attributes: { 'data-zufe-editor': instanceId, 'aria-label': '论文正文模型', tabindex: '-1' },
      handleScrollToSelection: () => true,
      handlePaste(_view, event) {
        const file = [...event.clipboardData?.files ?? []].find(item => item.type.startsWith('image/'));
        if (!file) return false; void importImage(file).catch(report); return true;
      },
    },
  });
  surface = createPageSurface({ container, root, pages, loading, editor, getProject: () => project,
    onInputPaint: options.onInputPaint,
    renderDatePicker: options.renderDatePicker,
    onRequest: request, onInfo: patch => dispatch({ type: 'updateInfo', patch }), onError: report,
    onImage: file => { void importImage(file).catch(report); },
    onMoveToSection: (id, sectionId) => { dispatch({ type: 'moveBlockToSection', id, sectionId }); },
  });
  function flush(): Project {
    surface?.flush();
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && !focused.matches('.zufe-page-input') &&
      (root.contains(focused) || focused.closest<HTMLElement>('.zufe-popup')?.dataset.zufeEditor === instanceId)) {
      focused.dispatchEvent(new Event('zufe:commit-pending', { bubbles: true }));
      if (focused.matches('input,textarea,[contenteditable=true]:not(.ProseMirror)')) focused.blur();
    }
    return snapshot();
  }
  function position(id: string): number {
    let found = -1; editor.state.doc.descendants((node, pos) => { if (node.attrs.id === id) found = pos; }); return found;
  }
  function setCompilation(next: Compilation | null): void {
    if (next && (next.revision > project.revision || (compilation && next.revision < compilation.revision))) return;
    compilation = next; surface?.setCompilation(next); updateBadges(); notifyState();
  }
  function focusBlock(id: string): void { surface?.focusBlock(id); notifyState(); }
  async function importImage(file: File): Promise<void> {
    let bookmark = editor.state.selection.getBookmark();
    const map = ({ transaction }: { transaction: import('@tiptap/pm/state').Transaction }) => { bookmark = bookmark.map(transaction.mapping); };
    editor.on('transaction', map);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer()); if (destroyed) return;
      const extension = ({ 'image/jpeg': 'jpg', 'image/png': 'png', 'image/svg+xml': 'svg', 'image/webp': 'webp' } as Record<string, string>)[file.type];
      if (!extension) throw new Error('图片支持 PNG、JPEG、SVG 和 WebP。');
      let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
      const base64 = btoa(binary), path = `assets/${crypto.randomUUID()}.${extension}`;
      const current = editor.state.selection;
      const tr = editor.state.tr.setSelection(bookmark.resolve(editor.state.doc)).replaceSelectionWith(editor.schema.nodes.image.create({ id: crypto.randomUUID(), path, src: `data:${file.type};base64,${base64}`, width: 80 }));
      tr.setSelection(current.map(tr.doc, tr.mapping)); project.assets[path] = base64; editor.view.dispatch(tr);
    } finally { editor.off('transaction', map); }
  }

  function dispatch(command: ThesisCommand): boolean {
    if (destroyed) return false;
    try {
      flush();
      const chain = editor.chain();
      switch (command.type) {
        case 'undo': return editor.commands.undo();
        case 'redo': return editor.commands.redo();
        case 'setParagraph': return chain.setParagraph().run();
        case 'heading': return chain.setHeading({ level: command.level }).run();
        case 'bold': return chain.toggleBold().run();
        case 'italic': return chain.toggleItalic().run();
        case 'underline': return chain.toggleUnderline().run();
        case 'strike': return chain.toggleStrike().run();
        case 'bulletList': return chain.toggleBulletList().run();
        case 'orderedList': return chain.toggleOrderedList().run();
        case 'blockquote': return chain.toggleBlockquote().run();
        case 'insertReference': return chain.insertContent(('targets' in command ? command.targets : [command.target]).map(target => ({ type: 'reference', attrs: { target } }))).run();
        case 'insertMath': return chain.insertContent({ type: command.block === false ? 'mathInline' : 'mathBlock', attrs: { src: command.source ?? 'x^2' } }).run();
        case 'insertCode': return chain.insertContent({ type: 'codeListing', attrs: { language: command.language ?? 'text', caption: command.caption ?? '' }, content: command.source ? [{ type: 'text', text: command.source }] : [] }).run();
        case 'insertFootnote': return chain.insertContent({ type: 'footnote', attrs: { content: command.content ?? '' } }).run();
        case 'insertTable': return chain.insertTable({ rows: Math.max(1, command.rows ?? 3), cols: Math.max(1, command.cols ?? 3), withHeaderRow: command.header ?? true }).run();
        case 'insertImage': {
          if (!safeAssetPath(command.path)) throw new Error('图片必须位于项目 assets 目录。');
          if (command.base64) project.assets[command.path] = command.base64;
          return chain.insertContent({ type: 'image', attrs: { id: crypto.randomUUID(), src: command.src, path: command.path, caption: command.caption ?? '', alt: command.caption ?? '', width: command.width ?? 80 } }).run();
        }
        case 'updateInfo': {
          const info = { ...project.info, ...command.patch };
          if (info.degree !== 'bachelor') info.reportStyle = 0;
          validateProject({ ...project, info }); editor.view.dispatch(editor.state.tr.setDocAttribute('info', info)); return true;
        }
        case 'setBibliography': {
          validateProject({ ...project, bibliography: command.entries });
          editor.view.dispatch(editor.state.tr.setDocAttribute('bibliography', structuredClone(command.entries))); return true;
        }
        case 'updateObject': {
          const pos = command.id ? position(command.id) : selectedBlock()?.pos ?? -1; if (pos < 0) return false;
          const node = editor.state.doc.nodeAt(pos)!;
          if (!['image', 'table', 'mathBlock', 'codeListing'].includes(node.type.name)) return false;
          const attrs: Record<string, unknown> = { ...node.attrs, ...command.attrs, id: node.attrs.id };
          if (node.type.name === 'image' && 'caption' in command.attrs) attrs.alt = command.attrs.caption;
          editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, attrs)); return true;
        }
        case 'addSection': {
          if (!['body', 'appendix'].includes(command.kind)) return false;
          const section = createSection(command.kind, command.title ?? (command.kind === 'body' ? '新章节' : sectionNames[command.kind]));
          if (command.kind === 'body') section.content = normalizeDocument({ type: 'doc', content: [
            { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: section.title }] }, { type: 'paragraph' },
          ] });
          const node = editor.schema.nodeFromJSON(editorDocument({ ...project, sections: [section] }).content![0]);
          let insertion = editor.state.doc.content.size;
          editor.state.doc.forEach((existing, offset) => {
            if (insertion === editor.state.doc.content.size && sectionOrder.indexOf(String(existing.attrs.kind)) > sectionOrder.indexOf(command.kind)) insertion = offset;
          });
          editor.view.dispatch(editor.state.tr.insert(insertion, node)); focusBlock(section.id); return true;
        }
        case 'updateSection': {
          const pos = position(command.id), node = pos >= 0 ? editor.state.doc.nodeAt(pos) : null;
          if (node?.type.name !== 'thesisSection' || ('title' in command.patch && node.attrs.kind !== 'body')) return false;
          editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...command.patch, id: node.attrs.id })); return true;
        }
        case 'moveSection': {
          const from = position(command.id), to = position(command.before); if (from < 0 || to < 0 || from === to) return false;
          const node = editor.state.doc.nodeAt(from)!, target = editor.state.doc.nodeAt(to)!;
          if (node.type.name !== 'thesisSection' || !['body', 'appendix'].includes(String(node.attrs.kind)) || target.type !== node.type || node.attrs.kind !== target.attrs.kind) return false;
          const tr = editor.state.tr.delete(from, from + node.nodeSize); tr.insert(tr.mapping.map(to), node); editor.view.dispatch(tr); return true;
        }
        case 'deleteSection': {
          const pos = position(command.id), node = pos >= 0 ? editor.state.doc.nodeAt(pos) : null;
          if (node?.type.name !== 'thesisSection' || !['body', 'appendix'].includes(String(node.attrs.kind)) || editor.state.doc.childCount === 1) return false;
          editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize)); return true;
        }
        case 'moveBlock': {
          const tr = moveEditorBlock(editor.state, position(command.id), position(command.before)); if (!tr) return false; editor.view.dispatch(tr); return true;
        }
        case 'moveBlockToSection': {
          const target = position(command.sectionId), section = target >= 0 ? editor.state.doc.nodeAt(target) : null;
          if (section?.type.name !== 'thesisSection') return false;
          const tr = moveEditorBlock(editor.state, position(command.id), target + section.nodeSize - 1);
          if (!tr) return false; editor.view.dispatch(tr); return true;
        }
        case 'duplicateBlock': case 'deleteBlock': {
          const pos = command.id ? position(command.id) : selectedBlock()?.pos ?? -1;
          const tr = command.type === 'duplicateBlock' ? duplicateEditorBlock(editor.state, pos) : deleteEditorBlock(editor.state, pos);
          if (!tr) return false; editor.view.dispatch(tr); return true;
        }
        case 'setLink': return command.href ? chain.setLink({ href: command.href }).run() : chain.unsetLink().run();
        case 'color': return command.value ? chain.setColor(command.value).run() : chain.unsetColor().run();
        case 'highlight': return command.value ? chain.setHighlight({ color: command.value }).run() : chain.unsetHighlight().run();
        case 'find': setSearch(editor, command.query); notifyState(); return true;
        case 'findNext': searchNav(editor, command.direction ?? 1); notifyState(); return true;
        case 'replace': if (command.all) replaceAll(editor, command.replacement); else replaceCurrent(editor, command.replacement); notifyState(); return true;
      }
      return false;
    } catch (error) { report(error); return false; }
    finally {
      if (!['updateInfo', 'setBibliography', 'updateSection', 'moveSection', 'deleteSection', 'find'].includes(command.type)) surface?.focusInput();
    }
  }
  updateBadges(); notifyState();
  return {
    editor, getProject: snapshot, getState: state, dispatch, flush,
    setEditable: editable => { editor.setEditable(editable); notifyState(); },
    setCompilation, updateCompilation: setCompilation, setMode: () => notifyState(), focusBlock,
    focusCover: () => surface?.focusCover(),
    focus: () => surface?.focusInput(),
    setZoom: scale => surface?.setZoom(scale),
    destroy: () => { if (destroyed) return; flush(); destroyed = true; surface?.destroy(); editor.destroy(); root.remove(); },
  };
}
