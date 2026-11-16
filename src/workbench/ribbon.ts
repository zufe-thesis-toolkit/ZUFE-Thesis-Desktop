/**
 * Ribbon extracted and adapted from ortic/typst-wysiwyg src/main.ts.
 * Upstream: 0464c04d70a360535703481fe0b97a21ff453708, MIT, Copyright (c) 2026 Ortic.
 * See docs/upstream-reuse.md and licenses/typst-wysiwyg-MIT.txt.
 * Keeps the upstream tab/group/control DOM, SVG icons, contextual tools and zoom
 * popup. Thesis actions replace document-wide typography and raw-source tools.
 */
import type { Editor } from '@tiptap/core';
import './ribbon.css';

export type RibbonMode = 'continuous' | 'accurate';
export type RibbonPane = 'editor' | 'preview';
type Action = () => void | Promise<void>;
type Chain = ReturnType<Editor['chain']>;
type TabId = 'home' | 'layout' | 'insert' | 'view' | 'image' | 'table' | 'code' | 'reference';

export interface RibbonState {
  mode: RibbonMode;
  previewVisible: boolean;
  outlineVisible: boolean;
  editorZoom: number;
  previewZoom: number;
  saveStatus?: string;
  bibliographyPresent?: boolean;
  references?: readonly { target: string; label: string }[];
}

export interface RibbonCallbacks {
  new: Action;
  open: Action;
  save: Action;
  saveAs?: Action;
  export: Action;
  image: Action;
  reference: Action;
  bibliography: Action;
  find: Action;
  object: Action;
  link: Action;
  metadata: Action;
  font: Action;
  continuous: Action;
  accurate: Action;
  togglePreview: Action;
  toggleOutline: Action;
  setZoom: (pane: RibbonPane, percent: number) => void;
  state: () => RibbonState;
  gotoReference?: (target: string) => void;
  changed?: () => void;
  error?: (error: unknown) => void;
}

export interface MountedRibbon {
  element: HTMLElement;
  /** Call after a document/selection change or a change to the shell's state. */
  update: () => void;
  destroy: () => void;
}

export type RibbonController = MountedRibbon;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...children: (Node | string)[]): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.append(...children);
  return node;
}

function group(label: string, ...controls: Node[]): HTMLElement {
  return el('div', { class: 'rgroup' }, el('div', { class: 'rcontrols' }, ...controls), el('div', { class: 'glabel' }, label));
}

function rfield(label: string, control: Node): HTMLElement {
  return el('label', { class: 'rfield' }, el('span', {}, label), control);
}

function rbtn(icon: string, label: string, onClick: () => void, active = false, disabled = false): HTMLButtonElement {
  const ico = el('span', { class: 'ico', 'aria-hidden': 'true' });
  // Only the static, upstream SVG constants below are passed as icon markup.
  if (icon.startsWith('<svg')) ico.innerHTML = icon;
  else ico.textContent = icon;
  const button = el('button', { type: 'button', class: 'rbtn' + (active ? ' active' : ''), title: label }, ico, el('span', {}, label));
  button.disabled = disabled;
  button.setAttribute('aria-pressed', String(active));
  // Preserve the editor selection while ribbon commands run, as upstream does.
  button.addEventListener('mousedown', event => event.preventDefault());
  button.onclick = onClick;
  return button;
}

const LINK_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1"/></svg>';
const TABLE_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="1.5"/><path d="M3 10h18M3 15h18M9 4v16M15 4v16"/></svg>';
const IMAGE_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m4 18 5-5 4 4 3-3 4 4"/></svg>';
const PAGEBREAK_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h7l5 5v3"/><path d="M13 3v5h5"/><path d="M6 21h7l5-5"/><path d="M3 14h18" stroke-dasharray="2 2"/></svg>';
const OPEN_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
const SAVE_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3h12l4 4v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M7 3v6h8V3M8 14h8"/></svg>';
const SEARCH_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>';
const LABEL_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7v5l9 9 7-7-9-9H3z"/><circle cx="7" cy="11" r="1.3" fill="currentColor" stroke="none"/></svg>';
const HIGHLIGHT_ICON = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14l-3 3v3h3l3-3"/><path d="M13 10l4-4a2 2 0 0 1 3 3l-4 4z"/><path d="M9 14l5-5 1 1-5 5z" fill="currentColor"/></svg>';
const CODE_LANGS = ['text', 'python', 'javascript', 'typescript', 'rust', 'c', 'cpp', 'java', 'go', 'ruby', 'php', 'html', 'css', 'json', 'yaml', 'toml', 'bash', 'sql', 'typ', 'haskell', 'swift', 'kotlin'];

/** Mount the upstream ribbon independently of the application shell. */
export function mountRibbon(getEditor: () => Editor | null | undefined, callbacks: RibbonCallbacks): MountedRibbon {
  const ribbonBody = el('div', { class: 'ribbon-body', role: 'toolbar', 'aria-label': '编辑工具' });
  const tabStrip = el('div', { class: 'tabstrip', role: 'tablist', 'aria-label': '工具选项卡' });
  const element = el('div', { class: 'ribbon' }, tabStrip, ribbonBody);
  const codeLangDatalist = el('datalist', { id: `code-langs-${crypto.randomUUID()}` });
  for (const language of CODE_LANGS) codeLangDatalist.append(el('option', { value: language }));
  element.append(codeLangDatalist);
  let activeTab: TabId = 'home';
  let lastContext: TabId | null = null;
  let zoomPop: HTMLElement | null = null;
  let zoomAnchor: HTMLElement | null = null;
  let destroyed = false;

  function reportError(error: unknown): void {
    if (callbacks.error) callbacks.error(error);
    else element.dispatchEvent(new CustomEvent('ribbon-error', { detail: error, bubbles: true }));
  }

  function invoke(action: Action): void {
    try {
      const result = action();
      if (result) void result.then(() => renderRibbon(), reportError);
      else renderRibbon();
    } catch (error) { reportError(error); }
  }

  function cmd(run: (chain: Chain) => Chain): void {
    const editor = getEditor();
    if (!editor) return;
    try { run(editor.chain().focus()).run(); callbacks.changed?.(); renderRibbon(); }
    catch (error) { reportError(error); }
  }

  function updateAttributes(type: string, attrs: Record<string, unknown>): void {
    cmd(chain => chain.updateAttributes(type, attrs));
  }

  function attrInput(value: string, onChange: (value: string) => void, placeholder = ''): HTMLInputElement {
    const input = el('input', { type: 'text', placeholder });
    input.value = value;
    input.style.width = '140px';
    // Committing on blur/Enter lets people type without losing the selection.
    input.onchange = () => onChange(input.value.trim());
    input.onkeydown = event => { if (event.key === 'Enter') { event.preventDefault(); onChange(input.value.trim()); } };
    return input;
  }

  function colorControl(editor: Editor): HTMLElement {
    const current = (editor.getAttributes('textStyle').color as string) || '#1e2330';
    const wrap = el('label', { class: 'rbtn color-btn', title: '文字颜色' });
    const ico = el('span', { class: 'ico', 'aria-hidden': 'true' }, 'A');
    ico.style.borderBottom = `3px solid ${current}`;
    ico.style.lineHeight = '15px';
    const input = el('input', { type: 'color', class: 'color-hidden', 'aria-label': '文字颜色' });
    input.value = current;
    input.oninput = () => cmd(chain => chain.setColor(input.value));
    wrap.append(ico, el('span', {}, '颜色'), input);
    return wrap;
  }

  function insertCodeListing(): void {
    cmd(chain => chain.insertContent({ type: 'codeListing', attrs: { language: 'python' }, content: [{ type: 'text', text: '# 在此输入代码' }] }));
    activeTab = 'code';
    renderRibbon();
  }

  function codeLangInput(value: string): HTMLInputElement {
    const input = attrInput(value, language => updateAttributes('codeListing', { language: language.toLowerCase() || 'text' }), 'text');
    input.setAttribute('list', codeLangDatalist.id);
    input.style.width = '110px';
    return input;
  }

  const zoomLabel = (pane: RibbonPane): string => pane === 'editor' ? '编辑区' : '预览区';
  const currentZoom = (pane: RibbonPane): number => pane === 'editor' ? callbacks.state().editorZoom : callbacks.state().previewZoom;
  function closeZoomPop(): void {
    zoomPop?.remove(); zoomPop = null; zoomAnchor = null;
    document.removeEventListener('mousedown', onZoomDocDown, true);
  }
  function onZoomDocDown(event: MouseEvent): void {
    const target = event.target as Node;
    if (zoomPop && !zoomPop.contains(target) && !zoomAnchor?.contains(target)) closeZoomPop();
  }
  function zoomBtn(pane: RibbonPane, icon: string): HTMLElement {
    const label = el('span', {}, `${zoomLabel(pane)} ${currentZoom(pane)}%`);
    const button = el('button', { type: 'button', class: 'rbtn', title: `${zoomLabel(pane)}缩放` }, el('span', { class: 'ico' }, icon), label);
    button.addEventListener('mousedown', event => event.preventDefault());
    button.onclick = () => {
      if (zoomPop) { const wasSame = zoomAnchor === button; closeZoomPop(); if (wasSame) return; }
      const input = el('input', { type: 'number', class: 'zoom-input', min: '50', max: '200', step: '10', 'aria-label': `${zoomLabel(pane)}缩放百分比` });
      input.value = String(currentZoom(pane));
      const refresh = (percent: number): void => {
        callbacks.setZoom(pane, Math.min(200, Math.max(50, Math.round(percent / 10) * 10)));
        input.value = String(currentZoom(pane)); label.textContent = `${zoomLabel(pane)} ${currentZoom(pane)}%`;
      };
      const minus = el('button', { type: 'button', class: 'zoom-step', title: '缩小' }, '−');
      const plus = el('button', { type: 'button', class: 'zoom-step', title: '放大' }, '+');
      minus.onclick = () => { refresh(currentZoom(pane) - 10); input.focus(); };
      plus.onclick = () => { refresh(currentZoom(pane) + 10); input.focus(); };
      input.onchange = () => refresh(Number(input.value) || 100);
      input.onkeydown = event => { if (event.key === 'Enter' || event.key === 'Escape') closeZoomPop(); };
      const pop = el('div', { class: 'zoom-pop', role: 'dialog', 'aria-label': `${zoomLabel(pane)}缩放` }, el('div', { class: 'zoom-pop-title' }, `${zoomLabel(pane)}缩放`), el('div', { class: 'zoom-pop-row' }, minus, input, plus));
      const rect = button.getBoundingClientRect();
      pop.style.left = `${Math.round(rect.left)}px`; pop.style.top = `${Math.round(rect.bottom + 4)}px`;
      document.body.append(pop); zoomPop = pop; zoomAnchor = button;
      document.addEventListener('mousedown', onZoomDocDown, true);
      input.focus(); input.select();
    };
    return button;
  }

  function visibleTabs(): { id: TabId; label: string; ctx?: boolean }[] {
    const tabs: { id: TabId; label: string; ctx?: boolean }[] = [{ id: 'home', label: '开始' }, { id: 'layout', label: '论文' }, { id: 'insert', label: '插入' }, { id: 'view', label: '视图' }];
    const editor = getEditor();
    if (editor?.isActive('image')) tabs.push({ id: 'image', label: '图片', ctx: true });
    if (editor?.isActive('table')) tabs.push({ id: 'table', label: '表格', ctx: true });
    if (editor?.isActive('codeListing')) tabs.push({ id: 'code', label: '代码', ctx: true });
    if (editor?.isActive('reference')) tabs.push({ id: 'reference', label: '引用', ctx: true });
    return tabs;
  }

  function ribbonGroups(): Node[] {
    const editor = getEditor();
    const state = callbacks.state();
    if (!editor) return [group('文件', rbtn('✚', '新建', () => invoke(callbacks.new)), rbtn(OPEN_ICON, '打开', () => invoke(callbacks.open)))];
    switch (activeTab) {
      case 'home': return [
        group('文件', rbtn('✚', '新建', () => invoke(callbacks.new)), rbtn(OPEN_ICON, '打开', () => invoke(callbacks.open)), rbtn(SAVE_ICON, '保存', () => invoke(callbacks.save)), ...(callbacks.saveAs ? [rbtn(SAVE_ICON, '另存副本', () => invoke(callbacks.saveAs!))] : [])),
        group('导出', rbtn('⬇', 'PDF', () => invoke(callbacks.export))),
        group('历史', rbtn('↶', '撤销', () => cmd(chain => chain.undo()), false, !editor.can().undo()), rbtn('↷', '重做', () => cmd(chain => chain.redo()), false, !editor.can().redo())),
        group('段落样式',
          rbtn('H1', '一级标题', () => cmd(chain => chain.toggleHeading({ level: 1 })), editor.isActive('heading', { level: 1 })),
          rbtn('H2', '二级标题', () => cmd(chain => chain.toggleHeading({ level: 2 })), editor.isActive('heading', { level: 2 })),
          rbtn('H3', '三级标题', () => cmd(chain => chain.toggleHeading({ level: 3 })), editor.isActive('heading', { level: 3 })),
          rbtn('¶', '正文', () => cmd(chain => chain.setParagraph()), editor.isActive('paragraph'))),
        group('格式',
          rbtn('B', '加粗', () => cmd(chain => chain.toggleBold()), editor.isActive('bold')),
          rbtn('I', '斜体', () => cmd(chain => chain.toggleItalic()), editor.isActive('italic')),
          rbtn('S', '删除线', () => cmd(chain => chain.toggleStrike()), editor.isActive('strike')),
          rbtn(LINK_ICON, '链接', () => invoke(callbacks.link), editor.isActive('link')),
          colorControl(editor), rbtn(HIGHLIGHT_ICON, '高亮', () => cmd(chain => chain.toggleHighlight()), editor.isActive('highlight'))),
        group('列表', rbtn('•', '项目符号', () => cmd(chain => chain.toggleBulletList()), editor.isActive('bulletList')), rbtn('1.', '编号列表', () => cmd(chain => chain.toggleOrderedList()), editor.isActive('orderedList'))),
        group('内容块', rbtn('❝', '引文块', () => cmd(chain => chain.toggleBlockquote()), editor.isActive('blockquote')), rbtn('{ }', '代码块', insertCodeListing)),
      ];
      case 'layout': return [
        group('论文设置', rbtn(LABEL_ICON, '论文信息', () => invoke(callbacks.metadata)), rbtn('A', '字体检查', () => invoke(callbacks.font))),
        group('模板排版', el('span', { class: 'ribbon-template-note' }, '页边距、正文字体、字号与编号由论文模板管理')),
      ];
      case 'insert': return [
        group('内容块',
          rbtn('H', '标题', () => cmd(chain => chain.insertContent({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: '新标题' }] }))),
          rbtn('¶', '正文', () => cmd(chain => chain.insertContent({ type: 'paragraph' }))),
          rbtn('•', '项目符号', () => cmd(chain => chain.toggleBulletList())),
          rbtn('1.', '编号列表', () => cmd(chain => chain.toggleOrderedList())),
          rbtn('❝', '引文块', () => cmd(chain => chain.insertContent({ type: 'blockquote', content: [{ type: 'paragraph' }] }))),
          rbtn('{ }', '代码块', insertCodeListing)),
        group('插入',
          rbtn(TABLE_ICON, '表格', () => cmd(chain => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }))),
          rbtn(IMAGE_ICON, '图片', () => invoke(callbacks.image)),
          rbtn('√x', '公式', () => cmd(chain => chain.insertContent({ type: 'mathBlock', attrs: { src: 'x^2 + y^2 = z^2' } }))),
          rbtn('x²', '行内公式', () => cmd(chain => chain.insertContent({ type: 'mathInline', attrs: { src: 'x^2' } }))),
          rbtn(PAGEBREAK_ICON, '分页符', () => cmd(chain => chain.insertContent({ type: 'pageBreak' })))),
        group('引用',
          rbtn('†', '脚注', () => cmd(chain => chain.insertContent({ type: 'footnote', attrs: { content: '' } }))),
          rbtn(LABEL_ICON, '对象属性', () => invoke(callbacks.object)),
          rbtn('@', '交叉引用', () => invoke(callbacks.reference)),
          rbtn('“”', '文献库', () => invoke(callbacks.bibliography), !!state.bibliographyPresent)),
      ];
      case 'view': return [
        group('显示', rbtn('▦', state.previewVisible ? '隐藏预览' : '显示预览', () => invoke(callbacks.togglePreview), state.previewVisible), rbtn('☰', '大纲', () => invoke(callbacks.toggleOutline), state.outlineVisible)),
        group('缩放', zoomBtn('editor', '✎'), zoomBtn('preview', '▤')),
        group('查找', rbtn(SEARCH_ICON, '查找与替换', () => invoke(callbacks.find))),
        group('编辑模式', rbtn('¶', '连续编辑', () => invoke(callbacks.continuous), state.mode === 'continuous'), rbtn('▤', '准确页面', () => invoke(callbacks.accurate), state.mode === 'accurate')),
      ];
      case 'image': {
        const attrs = editor.getAttributes('image'); const width = Number(attrs.width ?? 80);
        const widthBtn = (value: number, icon: string): HTMLElement => rbtn(icon, `${value}%`, () => updateAttributes('image', { width: value }), width === value);
        return [
          group('宽度', widthBtn(25, 'S'), widthBtn(50, 'M'), widthBtn(75, 'L'), widthBtn(100, 'Full'), rbtn('−', '缩小', () => updateAttributes('image', { width: Math.max(10, Math.round(width) - 10) })), rbtn('+', '放大', () => updateAttributes('image', { width: Math.min(100, Math.round(width) + 10) }))),
          group('图片说明', rfield('题注', attrInput(String(attrs.caption || attrs.alt || ''), caption => updateAttributes('image', { caption, alt: caption }), '输入题注')), rfield('图注', attrInput(String(attrs.note || ''), note => updateAttributes('image', { note }), '可选'))),
          group('对象', rbtn(LABEL_ICON, '对象属性', () => invoke(callbacks.object)), rbtn('✕', '删除', () => cmd(chain => chain.deleteSelection()))),
        ];
      }
      case 'table': {
        const attrs = editor.getAttributes('table');
        const align = editor.getAttributes('tableCell').align || editor.getAttributes('tableHeader').align || 'left';
        return [
          group('行与列', rbtn('▤+', '增加行', () => cmd(chain => chain.addRowAfter())), rbtn('▤−', '删除行', () => cmd(chain => chain.deleteRow())), rbtn('▥+', '增加列', () => cmd(chain => chain.addColumnAfter())), rbtn('▥−', '删除列', () => cmd(chain => chain.deleteColumn()))),
          group('单元格', rbtn('⊞', '合并', () => cmd(chain => chain.mergeCells()), false, !editor.can().mergeCells()), rbtn('⊟', '拆分', () => cmd(chain => chain.splitCell()), false, !editor.can().splitCell()), rbtn('⊤', '表头', () => cmd(chain => chain.toggleHeaderRow()), editor.isActive('tableHeader'))),
          group('对齐', rbtn('≡', '左对齐', () => cmd(chain => chain.setCellAttribute('align', 'left')), align === 'left'), rbtn('☰', '居中', () => cmd(chain => chain.setCellAttribute('align', 'center')), align === 'center'), rbtn('≡', '右对齐', () => cmd(chain => chain.setCellAttribute('align', 'right')), align === 'right')),
          group('表格说明', rfield('题注', attrInput(String(attrs.caption || ''), caption => updateAttributes('table', { caption }), '输入题注')), rfield('表注', attrInput(String(attrs.note || ''), note => updateAttributes('table', { note }), '可选'))),
          group('表格', rbtn('✕', '删除', () => cmd(chain => chain.deleteTable()))),
        ];
      }
      case 'code': {
        const language = String(editor.getAttributes('codeListing').language || 'text');
        const languageBtn = (value: string, label: string): HTMLElement => rbtn(label, value, () => updateAttributes('codeListing', { language: value }), language === value);
        return [group('语言', rfield('代码语言', codeLangInput(language))), group('常用语言', languageBtn('python', 'Py'), languageBtn('javascript', 'JS'), languageBtn('typescript', 'TS'), languageBtn('rust', 'Rs'), languageBtn('typ', 'Typ'), languageBtn('text', 'Txt')), group('内容块', rbtn('✕', '删除', () => cmd(chain => chain.deleteNode('codeListing'))))];
      }
      case 'reference': {
        const target = String(editor.getAttributes('reference').target || '');
        const targets = state.references || [];
        const select = el('select', { 'aria-label': '引用目标' });
        if (!targets.some(item => item.target === target)) select.append(el('option', { value: target }, target ? '当前引用目标' : '选择引用目标'));
        for (const item of targets) select.append(el('option', { value: item.target }, item.label));
        select.value = target;
        select.disabled = targets.length === 0;
        select.onchange = () => updateAttributes('reference', { target: select.value });
        return [group('指向', rfield('引用目标', select)), group('引用', rbtn('@', '选择目标', () => invoke(callbacks.reference)), ...(callbacks.gotoReference ? [rbtn('→', '跳转到目标', () => callbacks.gotoReference?.(target))] : []), rbtn('✕', '删除', () => cmd(chain => chain.deleteSelection())))];
      }
    }
  }

  function renderRibbon(): void {
    if (destroyed) return;
    const tabs = visibleTabs();
    if (!tabs.some(tab => tab.id === activeTab)) activeTab = 'home';
    tabStrip.replaceChildren();
    for (const tab of tabs) {
      const button = el('button', { type: 'button', class: 'tab' + (activeTab === tab.id ? ' active' : '') + (tab.ctx ? ' tab-ctx' : ''), role: 'tab', 'aria-selected': String(activeTab === tab.id) }, tab.label);
      button.onmousedown = event => event.preventDefault();
      button.onclick = () => { closeZoomPop(); activeTab = tab.id; renderRibbon(); };
      tabStrip.append(button);
    }
    const status = callbacks.state().saveStatus || '';
    tabStrip.append(el('span', { class: 'tab-spacer' }), el('span', { class: `save-status${status ? ' show' : ''}`, role: 'status' }, status));
    ribbonBody.replaceChildren(...ribbonGroups());
  }

  function update(): void {
    const editor = getEditor();
    const context: TabId | null = editor?.isActive('image') ? 'image' : editor?.isActive('codeListing') ? 'code' : editor?.isActive('reference') ? 'reference' : null;
    if (context && context !== lastContext) activeTab = context;
    lastContext = context;
    // Don't discard an unfinished caption/language while a background render finishes.
    if (element.contains(document.activeElement) && /^(INPUT|SELECT)$/.test(document.activeElement?.tagName || '')) {
      const status = element.querySelector('.save-status');
      if (status) status.textContent = callbacks.state().saveStatus || '';
      return;
    }
    renderRibbon();
  }

  renderRibbon();
  return { element, update, destroy: () => { destroyed = true; closeZoomPop(); element.remove(); } };
}
