import { Editor, type JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import { buildExtensions } from './editor';
import { deleteEditorBlock, duplicateEditorBlock, editorBlocks, moveEditorBlock } from './blockhandle';
import { replaceAll, replaceCurrent, searchKey, searchNav, searchStatus, setSearch } from './search';
import { buildRegistry, createSection, normalizeDocument, findBrokenReferences, resourceUsages, validateResource, validateProject, type Project, type Section } from './thesis';
import { referenceDisplay } from './workbench/reference-display';
import { createPageSurface, type PageSurface } from './workbench/page-surface';
import type { Compilation } from './workbench/native';
import type { ThesisCommand, ThesisEditorHandle, ThesisEditorOptions, ThesisEditorRequest, ThesisEditorState } from './host-types';

const sectionOrder = ['abstract-cn', 'abstract-en', 'body', 'conclusion', 'appendix', 'acknowledgements'];
const sectionNames = { 'abstract-cn': '中文摘要', 'abstract-en': '英文摘要', body: '正文', conclusion: '结论', appendix: '附录', acknowledgements: '致谢' };
function element(tag: string, className: string): HTMLElement { const node = document.createElement(tag); node.className = className; return node; }
function editorDocument(project: Project): JSONContent {
  return { type: 'doc', attrs: { info: project.info, bibliography: project.bibliography, resources: project.resources, assets: project.assets }, content: [...project.sections].sort((a, b) => sectionOrder.indexOf(a.kind) - sectionOrder.indexOf(b.kind)).map(section => ({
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
  const sectionSnapshots = new WeakMap<PMNode, Section>();
  let registry = buildRegistry(project);
  let brokenReferences = findBrokenReferences(project, false, registry).length;
  const instanceId = crypto.randomUUID();
  const root = element('div', 'zufe-thesis-editor');
  const pages = element('div', 'zufe-pages');
  const loading = element('div', 'zufe-page-loading'); loading.textContent = '正在准备论文页面…'; loading.setAttribute('role', 'status');
  const host = element('div', 'zufe-document-model'); host.setAttribute('aria-hidden', 'true');
  root.append(loading, pages, host); container.append(root);
  const report = (error: unknown) => options.onError?.(error instanceof Error ? error : new Error(String(error)));
  function request(action: ThesisEditorRequest): void { flush({ snapshot: false }); options.onRequest?.(action); }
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
      object: node && ['resourceBlock', 'codeListing'].includes(node.type.name) ? { id: String(node.attrs.id), type: node.type.name, attrs: { ...node.attrs } } : null,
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
    const doc = editor.state.doc;
    const sections: Section[] = [];
    doc.forEach(node => {
      let section = sectionSnapshots.get(node);
      if (!section) {
        const json = node.toJSON();
        section = { ...json.attrs, content: { type: 'doc', content: json.content ?? [] } } as Section;
        sectionSnapshots.set(node, section);
      }
      sections.push(section);
    });
    project = { ...project, info: doc.attrs.info, bibliography: doc.attrs.bibliography, resources: doc.attrs.resources, assets: doc.attrs.assets,
      sections, revision: project.revision + 1 };
    registry = buildRegistry(project); brokenReferences = findBrokenReferences(project, false, registry).length;
    updateBadges(); options.onChange?.(project); notifyState();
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
        if (!file) return false; request('resource'); return true;
      },
    },
  });
  // Abstracts use their dedicated window. The initial article selection must
  // belong to the body even while the cover is still the visible first page.
  const bodyBlocks = editorBlocks(editor.state.doc).filter(block => block.parentPos !== null && editor.state.doc.nodeAt(block.parentPos)?.attrs.kind === 'body');
  const initialBlock = bodyBlocks.find(block => block.node.type.name === 'paragraph') ?? bodyBlocks[0];
  if (initialBlock?.node.isTextblock) editor.commands.setTextSelection(initialBlock.pos + 1);
  else if (initialBlock && NodeSelection.isSelectable(initialBlock.node)) editor.commands.setNodeSelection(initialBlock.pos);
  surface = createPageSurface({ container, root, pages, loading, editor, getProject: () => project,
    onInputPaint: options.onInputPaint,
    onLocalInputPaint: options.onLocalInputPaint,
    renderDatePicker: options.renderDatePicker,
    onRequest: request, onInfo: patch => dispatch({ type: 'updateInfo', patch }), onError: report,
    onImage: () => request('resource'),
    onMoveToSection: (id, sectionId) => { dispatch({ type: 'moveBlockToSection', id, sectionId }); },
  });
  function flush(flushOptions?: { snapshot?: boolean }): Project {
    surface?.flush();
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && !focused.matches('.zufe-page-input') &&
      (root.contains(focused) || focused.closest<HTMLElement>('.zufe-popup')?.dataset.zufeEditor === instanceId)) {
      focused.dispatchEvent(new Event('zufe:commit-pending', { bubbles: true }));
      if (focused.matches('input,textarea,[contenteditable=true]:not(.ProseMirror)')) focused.blur();
    }
    return flushOptions?.snapshot === false ? project : snapshot();
  }
  function position(id: string): number {
    let found = -1; editor.state.doc.descendants((node, pos) => { if (node.attrs.id === id) found = pos; }); return found;
  }
  function setCompilation(next: Compilation | null): void {
    if (next && (next.revision > project.revision || (compilation && next.revision < compilation.revision))) return;
    compilation = next; surface?.setCompilation(next); updateBadges(); notifyState();
  }
  function focusBlock(id: string): void { surface?.focusBlock(id); notifyState(); }

  function isAbstractRange(from: number, to = from): boolean {
    let protectedRange = false;
    editor.state.doc.forEach((section, offset) => {
      if (!['abstract-cn', 'abstract-en'].includes(String(section.attrs.kind))) return;
      const end = offset + section.nodeSize;
      if (from === to ? from >= offset && from < end : from < end && to > offset) protectedRange = true;
    });
    return protectedRange;
  }
  function editsAbstract(command: ThesisCommand): boolean {
    switch (command.type) {
      case 'undo': case 'redo': case 'updateInfo': case 'setAbstracts': case 'setBibliography':
      case 'upsertResource': case 'deleteResource': case 'addSection': case 'updateSection':
      case 'moveSection': case 'deleteSection': case 'find': case 'findNext': return false;
      case 'moveBlock': return isAbstractRange(position(command.id)) || isAbstractRange(position(command.before));
      case 'moveBlockToSection': return isAbstractRange(position(command.id)) || isAbstractRange(position(command.sectionId));
      case 'updateObject': case 'duplicateBlock': case 'deleteBlock':
        if (command.id) return isAbstractRange(position(command.id));
        break;
      case 'replace': {
        const search = searchKey.getState(editor.state) as { matches: { from: number; to: number }[]; current: number } | undefined;
        const matches = command.all ? search?.matches ?? [] : [search?.matches[search.current]].filter(match => !!match);
        return matches.some(match => isAbstractRange(match.from, match.to));
      }
    }
    return isAbstractRange(editor.state.selection.from, editor.state.selection.to);
  }

  function dispatch(command: ThesisCommand): boolean {
    if (destroyed) return false;
    try {
      flush({ snapshot: false });
      if (editsAbstract(command)) throw new Error('摘要请在“摘要”窗口中编辑');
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
        case 'insertResource': {
          if (!project.resources.some(resource => resource.id === command.resourceId)) throw new Error('请先在资源库保存该资源');
          const placement = { type: 'resourceBlock', attrs: { id: crypto.randomUUID(), resourceId: command.resourceId } };
          const selection = editor.state.selection;
          const insertion = chain.command(({ tr }) => { closeHistory(tr); return true; });
          return selection instanceof NodeSelection && selection.node.type.name === 'resourceBlock'
            ? insertion.insertContentAt(selection.to, placement).run()
            : insertion.insertContent(placement).run();
        }
        case 'upsertResource': {
          validateResource(command.resource);
          const previous = project.resources.find(resource => resource.id === command.resource.id);
          if (previous && previous.kind !== command.resource.kind) throw new Error('不能更改已有资源的类型');
          const resource = structuredClone(command.resource);
          if (resource.kind === 'image') delete resource.content.attrs!.src;
          const resources = previous ? project.resources.map(item => item.id === resource.id ? resource : item) : [...project.resources, resource];
          let assets = command.assets ? { ...project.assets, ...command.assets } : project.assets;
          const previousPath = previous?.kind === 'image' ? String(previous.content.attrs?.path ?? '') : '';
          if (previousPath && !resources.some(item => item.kind === 'image' && item.content.attrs?.path === previousPath)) {
            assets = { ...assets }; delete assets[previousPath];
          }
          validateProject({ ...project, resources, assets });
          editor.view.dispatch(editor.state.tr.setDocAttribute('resources', resources).setDocAttribute('assets', assets)); return true;
        }
        case 'deleteResource': {
          if (resourceUsages(project, command.id).length) throw new Error('该资源仍在正文中使用，请先移除正文中的引入');
          if (!project.resources.some(resource => resource.id === command.id)) return false;
          const removed = project.resources.find(resource => resource.id === command.id)!;
          const resources = project.resources.filter(resource => resource.id !== command.id);
          let assets = project.assets;
          const path = removed.kind === 'image' ? String(removed.content.attrs?.path ?? '') : '';
          if (path && !resources.some(item => item.kind === 'image' && item.content.attrs?.path === path)) { assets = { ...assets }; delete assets[path]; }
          editor.view.dispatch(editor.state.tr.setDocAttribute('resources', resources).setDocAttribute('assets', assets)); return true;
        }
        case 'insertCode': return chain.insertContent({ type: 'codeListing', attrs: { language: command.language ?? 'text', caption: command.caption ?? '' }, content: command.source ? [{ type: 'text', text: command.source }] : [] }).run();
        case 'insertFootnote': return chain.insertContent({ type: 'footnote', attrs: { content: command.content ?? '' } }).run();
        case 'updateInfo': {
          const info = { ...project.info, ...command.patch };
          if (info.degree !== 'bachelor') info.reportStyle = 0;
          const validated = validateProject({ ...project, info }); editor.view.dispatch(editor.state.tr.setDocAttribute('info', validated.info)); return true;
        }
        case 'setAbstracts': {
          const seen = new Set<string>();
          project.sections.filter(section => !['abstract-cn', 'abstract-en'].includes(section.kind)).forEach(section => {
            const collect = (node: typeof section.content): void => { if (typeof node.attrs?.id === 'string') seen.add(node.attrs.id); node.content?.forEach(collect); };
            collect(section.content);
          });
          const cn = normalizeDocument(command.abstractCn, seen), en = normalizeDocument(command.abstractEn, seen);
          const info = { ...project.info, keywordsCn: command.keywordsCn, keywordsEn: command.keywordsEn };
          const sections = project.sections.map(section => section.kind === 'abstract-cn' ? { ...section, content: cn } : section.kind === 'abstract-en' ? { ...section, content: en } : section);
          validateProject({ ...project, info, sections });
          const transaction = editor.state.tr.setDocAttribute('info', info);
          editor.state.doc.forEach((section, offset) => {
            const content = section.attrs.kind === 'abstract-cn' ? cn : section.attrs.kind === 'abstract-en' ? en : null;
            if (!content) return;
            const replacement = editor.schema.nodeFromJSON({ type: 'thesisSection', attrs: section.attrs, content: content.content?.length ? content.content : [{ type: 'paragraph' }] });
            transaction.replaceWith(transaction.mapping.map(offset), transaction.mapping.map(offset + section.nodeSize), replacement);
          });
          editor.view.dispatch(transaction); return true;
        }
        case 'setBibliography': {
          validateProject({ ...project, bibliography: command.entries });
          editor.view.dispatch(editor.state.tr.setDocAttribute('bibliography', structuredClone(command.entries))); return true;
        }
        case 'updateObject': {
          const pos = command.id ? position(command.id) : selectedBlock()?.pos ?? -1; if (pos < 0) return false;
          const node = editor.state.doc.nodeAt(pos)!;
          if (!['codeListing'].includes(node.type.name)) return false;
          const attrs: Record<string, unknown> = { ...node.attrs, ...command.attrs, id: node.attrs.id };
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
        case 'find': setSearch(editor, command.query); if (searchStatus(editor).count) surface?.revealSelection(); notifyState(); return true;
        case 'findNext': searchNav(editor, command.direction ?? 1); if (searchStatus(editor).count) surface?.revealSelection(); notifyState(); return true;
        case 'replace': if (command.all) replaceAll(editor, command.replacement); else replaceCurrent(editor, command.replacement); notifyState(); return true;
      }
      return false;
    } catch (error) { report(error); return false; }
    finally {
      if (!['upsertResource', 'deleteResource', 'updateInfo', 'setAbstracts', 'setBibliography', 'updateSection', 'moveSection', 'deleteSection', 'find'].includes(command.type)) surface?.focusInput();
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
