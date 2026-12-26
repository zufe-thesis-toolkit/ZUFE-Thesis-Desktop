import * as React from 'react';
import {
  BookOpen,
  LogOut,
  FlaskConical,
  Check,
  CircleAlert,
  LoaderCircle,
  TriangleAlert,
  X,
  Save,
  Download,
  FilePlus2,
  FolderOpen,
  Settings,
} from 'lucide-react';
import { sandboxProject } from '../common/sandbox';
import { isSandbox } from '../common/protocol';
import { isWorkspacePath, workspaceName } from '../common/workspace';
import { Course } from './Course';
import type { Lesson } from './tour-types';
import type { LessonFocus } from './lesson-preview';
import { checkBibFields, readBibRules, type BibRules } from '../common/bib-checks';
import { manuscriptJump } from './sync';
import { editorText, type SourceRange } from './selection-map';
import { manuscriptNames, restoreHeadingLabels } from '../common/names';
import { chapterLabel, referenceLabels } from '../common/numbering';
import { Icon, TabBar, Breadcrumbs, JumpTo } from './Tabs';
import { bibFile, single, openTab, closeTab, moveTab, split } from './groups';
import '@vscode/codicons/dist/codicon.css';
import {
  assignReferences,
  visibleChapters,
  templateHides,
  withAssets,
  renameImage,
  foldBlocks,
  unusedBibliography,
} from '../common/document';
import type { Asset, Info, Issue, Paper, Project, Chapter, Target } from '../common/protocol';
import type { EditorProps, PreviewProps, WorkspaceProps } from './props';
import { Editor, closeBuffers } from './editor';
import { Preview } from './Preview';
import { ExportNotice, type ExportedPdf } from './ExportNotice';
import { Outline, Properties } from './Structure';
import { TableEditor } from './TableEditor';
import { Resources, References, ResourceSettings } from './Library';
import { PreferencesPanel } from './PreferencesPanel';
import { safeName, useProject } from './useProject';
import {
  Confirm,
  defaults,
  degreeIndex,
  degrees,
  errorText,
  IconButton,
  icons,
  Modal,
  Mark,
  NewProject,
  useDark,
  useStored,
  useStoredSize,
  readPreferences,
} from './ui';
import '../../src/browser/workspace.css';
import '../../src/browser/table-editor.css';

const views = [
  ['outline', '大纲', icons.chapter, '查看和调整章节顺序'],
  ['图片', '图片', icons.figure, '管理图片和图注'],
  ['表格', '表格', icons.table, '管理表格和表注'],
  ['公式', '公式', icons.equation, '管理独立公式'],
  ['代码', '代码', icons.code, '管理代码和题注'],
  ['references', '文献', icons.bib, '管理参考文献'],
  ['properties', '属性', icons.properties, '编辑论文题目、作者和排版选项'],
] as const;
const mac = navigator.platform.startsWith('Mac');
type View = (typeof views)[number][0];
type Overlay = 'jump' | 'settings' | 'fonts' | 'manual' | 'new' | 'issues';
type Recent = { root: string; title: string };
type Start = 'new' | 'open';

function StatusMark() {
  return (
    <span className="zt-brand" aria-hidden="true">
      <Icon name="remote" />
    </span>
  );
}

function SettingsButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <IconButton
      label="设置"
      title="设置外观、编辑器和论文字体"
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={onClick}
    >
      <Settings size={24} strokeWidth={1.65} aria-hidden="true" />
      设置
    </IconButton>
  );
}

function railKeys(event: React.KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')];
  const index = buttons.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  let next: number;
  switch (event.key) {
    case 'ArrowDown':
      next = (index + 1) % buttons.length;
      break;
    case 'ArrowUp':
      next = (index + buttons.length - 1) % buttons.length;
      break;
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = buttons.length - 1;
      break;
    default:
      return;
  }
  event.preventDefault();
  buttons[next].focus();
}

function StartPage({
  start,
  recent,
  forget,
  settings,
  manual,
  startSandbox,
  settingsOpen,
  busy,
}: {
  start: (action: Start, path?: string) => void;
  recent: Recent[];
  forget: (path: string) => void;
  settings: () => void;
  manual: () => void;
  startSandbox: () => void;
  settingsOpen: boolean;
  busy: boolean;
}) {
  return (
    <>
      <header className="zt-bar">
        <span className="zt-title">ZUFE Thesis Desktop</span>
      </header>
      <main className="zt-row-body">
        <nav className="zt-rail" aria-label="论文工具" onKeyDown={railKeys}>
          <IconButton label="打开论文工作区" disabled={busy} onClick={() => start('open')}>
            <Icon name="folder-opened" />
            打开
          </IconButton>
          <span className="zt-spacer" />
          <SettingsButton open={settingsOpen} onClick={settings} />
        </nav>
        <div className="zt-start">
          <div className="zt-pane-bar">
            <div className="zt-tab" data-active="true">
              <Mark size={17} />
              欢迎使用
            </div>
          </div>
          <section>
            <div className="zt-welcome">
              <Mark size={70} />
              <h1>ZUFE Thesis Desktop</h1>
              <p>浙江财经大学论文编辑器</p>
            </div>
            <div className="zt-begin">
              <h3>开始</h3>
              <button disabled={busy} onClick={() => start('new')}>
                <Icon name="new-file" />
                新建论文
              </button>
              <button disabled={busy} onClick={() => start('open')} title="选择 .zufe 论文工作区">
                <Icon name="folder-opened" />
                打开论文
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={startSandbox}
                title="打开内置范文，自由试写。退出后自动重置"
              >
                <FlaskConical size={18} aria-hidden="true" />
                启动沙箱工作区
              </button>
              <button onClick={settings}>
                <Icon name="settings-gear" />
                设置
              </button>
            </div>
            <div className="zt-recent">
              <h3>{recent.length ? '最近打开' : '第一次使用'}</h3>
              {recent.length ? (
                recent.map((r) => (
                  <div key={r.root}>
                    <button
                      disabled={busy}
                      title={'打开“' + (r.title || '未命名论文') + '”\n' + r.root}
                      onClick={() => start('open', r.root)}
                    >
                      <span className="zt-truncate">{r.title || '未命名论文'}</span>
                      <small className="zt-truncate" dir="rtl">
                        <bdi dir="ltr">{r.root}</bdi>
                      </small>
                    </button>
                    <IconButton
                      label="从最近打开中移除"
                      title="从列表移除，论文文件仍保留在原来的位置"
                      onClick={() => forget(r.root)}
                    >
                      <Icon name="close" />
                    </IconButton>
                  </div>
                ))
              ) : (
                <>
                  <p>在沙箱中试写一篇范文，或按步骤练习插图、制表和引用文献。退出后，练习内容会自动重置。</p>
                  <button type="button" className="zt-link" onClick={manual} disabled={busy}>
                    <BookOpen size={16} aria-hidden="true" />
                    打开使用手册
                  </button>
                </>
              )}
            </div>
          </section>
        </div>
      </main>
      <footer className="zt-status">
        <StatusMark />
        ZUFE Thesis
      </footer>
    </>
  );
}

function Divider({
  label,
  onResize,
  fraction = false,
}: {
  label: string;
  onResize: (value: number) => void;
  fraction?: boolean;
}) {
  const width = (div: HTMLElement) => div.previousElementSibling!.getBoundingClientRect().width;
  const value = (div: HTMLElement, pixels: number) => {
    const total = div.parentElement!.getBoundingClientRect().width;
    if (fraction) return Math.max(28, Math.min(72, (pixels / total) * 100));
    return Math.round(Math.max(190, Math.min(420, total * 0.4, pixels)));
  };
  return (
    <div
      className="zt-divider"
      role="separator"
      aria-label={label}
      title={'拖动或使用左右方向键' + label}
      aria-orientation="vertical"
      tabIndex={0}
      onKeyDown={(e) => {
        const step = e.key === 'ArrowLeft' ? -15 : e.key === 'ArrowRight' ? 15 : 0;
        if (step) onResize(value(e.currentTarget, width(e.currentTarget) + step));
      }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        e.preventDefault();
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const left = e.currentTarget.previousElementSibling!.getBoundingClientRect().left;
        onResize(value(e.currentTarget, e.clientX - left));
      }}
    />
  );
}

function Problems({
  paper,
  issues,
  close,
  visit,
}: {
  paper?: Paper;
  issues: Issue[];
  close: () => void;
  visit: (i: Issue) => void;
}) {
  const labels = paper && new Map(paper.chapters.map((c) => [c.id, chapterLabel(paper, c)]));
  const location = (i: Issue) =>
    i.line &&
    [
      i.path === 'references.bib' ? '文献库' : i.chapterId && labels?.get(i.chapterId),
      i.line && '第 ' + i.line + ' 行',
    ]
      .filter(Boolean)
      .join(' · ');
  return (
    <Modal icon="checks" title="论文检查" onClose={close}>
      <div className="zt-modal-body zt-problems">
        {issues.length === 0 && <span>未发现问题</span>}
        {issues.map((i, n) => (
          <button type="button" key={n} onClick={() => visit(i)}>
            {i.severity === 'error' ? (
              <CircleAlert size={16} className="zt-error" />
            ) : (
              <TriangleAlert size={16} className="zt-warning" />
            )}
            <span>
              {i.message}
              {location(i) && <small>{location(i)}</small>}
            </span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

export function Workspace(props: WorkspaceProps) {
  const { service, dialogs } = props;
  const [prefs, setPrefs] = useStored('zufe.ui.v1', defaults, readPreferences);
  const [recent, remember] = useStored<Recent[]>('zufe.recent.v1', [], (saved) =>
    Array.isArray(saved)
      ? saved
          .filter(
            (item) =>
              typeof item?.root === 'string' && isWorkspacePath(item.root) && typeof item.title === 'string',
          )
          .slice(0, 6)
      : [],
  );
  const [sidebar, setSidebar] = useStoredSize('zufe.panel.width', 260, 190, 420);
  const [ratio, setRatio] = useStoredSize('zufe.editor.width', 50, 28, 72);
  const dark = useDark(prefs.theme);
  const [preview, setPreview] = React.useState(true);
  const [lesson, practice] = React.useState<Lesson>();
  const [lessonFocus, pointTo] = React.useState<LessonFocus>();
  // A transient canvas or worker failure can leave the *same* PDF bytes
  // in memory. An explicit retry must recreate the failed viewer too.
  const [previewAttempt, restartPreview] = React.useReducer((n) => n + 1, 0);
  const [notice, notify] = React.useState<{ message: string; error: boolean } | ExportedPdf>();
  const dismiss = React.useCallback(() => notify(undefined), []);
  const report = React.useCallback((message: string, error = false) => notify({ message, error }), []);
  const {
    session,
    sandbox,
    flush,
    leaveSandbox,
    modify,
    load,
    save,
    discard,
    busy,
    issues: projectIssues,
    pdf,
    synchronized,
    refresh,
    rendering,
    draftWarning,
    exportPdf,
    references: rawReferences,
  } = useProject(props, report, preview, !!lesson);
  // Completeness rules apply to submission. Incomplete records still belong
  // in the editable paper, so they must not suspend preview or prevent saving.
  const permanentChecks = useStored('zufe.bib-checks.v1', {}, readBibRules);
  const [practiceRules, setPracticeRules] = React.useState<BibRules>({});
  const [bibRules, setBibRules] = sandbox ? [practiceRules, setPracticeRules] : permanentChecks;
  const bibSource = session?.draft.paper.bib ?? '';
  const bibProblems = React.useMemo(() => checkBibFields(bibSource, bibRules), [bibSource, bibRules]);
  // A matching prefix is still being chosen. All save/export validation and
  // unrelated errors remain live while the completion menu is open.
  const [query, setQuery] = React.useState<{ chapterId: string; line: number; text: string }>();
  const previewIssues = query
    ? projectIssues.filter(
        (i) => i.missingReference !== query.text || i.chapterId !== query.chapterId || i.line !== query.line,
      )
    : projectIssues;
  const issues = bibProblems.length ? [...bibProblems, ...previewIssues] : previewIssues;
  const [settingsTarget, editResource] = React.useState<Target>();
  const [pasted, setPasted] = React.useState<string[][]>();
  const [overlay, show] = React.useState<Overlay>();
  const [removed, undoDelete] = React.useState<{ chapter: Chapter; index: number; label: string }>();
  const [pending, ask] = React.useState<{ action: Start; path?: string }>();
  const [opening, setOpening] = React.useState(false);
  const [panel, select] = React.useState<View>('outline');
  const [visible, toggle] = React.useState(true);
  const [editors, setEditors] = React.useState(() => single());
  const [columns, setColumns] = React.useState(50);
  const [splitWidth, setSplitWidth] = React.useState(65);
  const [positions, setPositions] = React.useState([
    { line: 1, column: 1 },
    { line: 1, column: 1 },
  ]);
  const [returnPoint, returnTo] = React.useState<{
    root: string;
    editors: typeof editors;
    positions: typeof positions;
    visible: boolean;
    panel: View;
    preview: boolean;
  }>();
  const [jump, setJump] = React.useState<NonNullable<EditorProps['jump']> & { index: number }>();
  const [selection, setSelection] = React.useState<SourceRange>();
  const [propertyFocus, focusProperty] = React.useState<{ field: string }>();
  const [pdfJump, setPdfJump] = React.useState<PreviewProps['jump']>();
  const [insertion, setInsertion] = React.useState<{ text: string; index: number }>();
  const paper = session?.draft.paper;
  const names = React.useMemo(
    () => (paper ? manuscriptNames(paper, rawReferences) : undefined),
    [paper, rawReferences],
  );
  const references = React.useMemo(
    () =>
      paper && names
        ? referenceLabels(paper, rawReferences).map((t) => ({ ...t, displayName: names.displayName(t.key) }))
        : [],
    [paper, rawReferences, names],
  );
  const manuscript = React.useMemo(
    () => (paper && names ? { paper, names, targets: references } : undefined),
    [paper, names, references],
  );
  const [pendingFold, requestFold] = React.useState<string>();
  React.useLayoutEffect(() => {
    // Save already folds its snapshot. Folding the same text on the timer
    // during slow I/O would mark it as a new, unsaved edit.
    if (!pendingFold || !paper || busy) return;
    const timeout = setTimeout(() => {
      requestFold(undefined);
      const folded = foldBlocks(paper, pendingFold);
      if (folded !== paper) modify({ paper: folded });
    }, 280);
    return () => clearTimeout(timeout);
  }, [paper, pendingFold, modify, busy]);
  const root = session?.project.root;
  React.useEffect(
    () => () => {
      if (root) queueMicrotask(() => closeBuffers(root));
    },
    [root],
  );
  const active = editors.groups[editors.focus].active;
  const source = active === bibFile;
  const chapter = paper?.chapters.find((c) => c.id === active);
  const cursor = positions[editors.focus];
  const original = session?.baseline.paper;
  const usedKeys = React.useMemo(() => {
    if (panel !== 'references' || !paper) return new Set<string>();
    const unused = new Set(unusedBibliography(paper).map((t) => t.key));
    return new Set(references.filter((t) => t.kind === 'bib' && !unused.has(t.key)).map((t) => t.key));
  }, [paper, panel, references]);
  const changes = React.useMemo(() => {
    const set = new Map<string, 'added' | 'dirty'>();
    if (!sandbox && session?.dirty && paper && original) {
      const changedTables = new Set<string>();
      if (paper.tables !== original.tables) {
        const saved = new Map(original.tables?.map((t) => [t.key, t]));
        for (const t of paper.tables ?? [])
          if (JSON.stringify(saved.get(t.key)) !== JSON.stringify(t)) changedTables.add(t.key);
      }
      const changedBlocks = new Set<string>();
      if (paper.blocks !== original.blocks) {
        const saved = new Map(original.blocks?.map((b) => [b.key, b]));
        for (const b of paper.blocks ?? [])
          if (JSON.stringify(saved.get(b.key)) !== JSON.stringify(b)) changedBlocks.add(b.key);
      }
      for (const c of paper.chapters) {
        const saved = original.chapters.find((x) => x.id === c.id);
        if (
          !saved ||
          saved.text !== c.text ||
          JSON.stringify(saved.figures) !== JSON.stringify(c.figures) ||
          JSON.stringify(saved.blockUses) !== JSON.stringify(c.blockUses) ||
          (changedBlocks.size > 0 && c.blockUses?.some((u) => changedBlocks.has(u.blockKey))) ||
          JSON.stringify(saved.tableUses) !== JSON.stringify(c.tableUses) ||
          (changedTables.size > 0 &&
            (c.tableUses?.some((use) => changedTables.has(use.tableKey)) ||
              c.text
                .split('\n')
                .some((line) => line.trim().startsWith('{@') && changedTables.has(line.trim().slice(2, -1))))) ||
          saved.title !== c.title ||
          !!saved.detached !== !!c.detached
        )
          set.set(c.id, !saved ? 'added' : 'dirty');
      }
      if (paper.bib !== original.bib) set.set(bibFile, 'dirty');
    }
    return set;
  }, [session, paper, original, sandbox]);
  const dirty = !!session?.dirty;
  const blocked = busy || opening;
  const errors = issues.filter((i) => i.severity === 'error').length;
  const fontIssue = previewIssues.some((i) => !i.path && !i.chapterId && i.message.includes('字体'));
  const title = String(paper?.info.title || '未命名论文');
  const inArticle = React.useMemo(() => (paper ? visibleChapters(paper) : []), [paper]);
  const words = React.useMemo(
    () =>
      inArticle.reduce(
        (count, c) =>
          count +
          ((names ? editorText(c, names) : c.text).match(/\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu)
            ?.length ?? 0),
        0,
      ),
    [inArticle, names],
  );

  React.useEffect(() => {
    if (!notice || 'path' in notice) return;
    const timer = setTimeout(dismiss, notice.error ? 9000 : 3600);
    return () => clearTimeout(timer);
  }, [notice, dismiss]);

  React.useEffect(() => {
    if (!session || dirty || sandbox) return;
    const root = session.project.root;
    remember((old) => [{ root, title }, ...old.filter((p) => p.root !== root)].slice(0, 6));
  }, [session?.project.root, title, dirty, sandbox, remember]);

  const close = () => show(undefined);
  const activate = (view: View) => {
    setSelection(undefined);
    focusProperty(undefined);
    if (source && view !== 'references') editBib(false);
    if (view === 'properties') setPdfJump({ title: '__cover__' });
    else if (panel === 'properties' && chapter && paper) setPdfJump(manuscriptJump(paper, chapter, cursor.line));
    select(view);
    toggle(true);
    setInsertion(undefined);
  };
  const selectTab = (index: number, id: string, line?: number, titleHint?: string, column?: number) => {
    const selected = paper?.chapters.find((c) => c.id === id);
    if (paper && selected && templateHides(paper.info, selected.kind)) {
      activate('properties');
      report('「' + selected.title + '」已隐藏。请先恢复原来的论文类型和匿名稿设置。');
      return;
    }
    setSelection(undefined);
    setEditors((old) => openTab(old, id, Math.min(index, old.groups.length - 1)));
    setInsertion(undefined);
    setJump(line ? { index, line, column } : undefined);
    if (selected && !selected.detached && paper) {
      const headingOnly = line === 1 && titleHint === selected.title;
      setPdfJump(manuscriptJump(paper, selected, headingOnly ? 0 : (line ?? 0)));
    } else if (!selected && titleHint) setPdfJump({ title: titleHint });
  };
  const go = (id: string, line?: number, title?: string, column?: number) =>
    selectTab(editors.focus, id, line, title, column);
  const fromPreview: PreviewProps['onNavigate'] = (target, keepFocus) => {
    if (blocked || overlay || !paper) return;
    setSelection(undefined);
    setInsertion(undefined);
    // A reverse jump must leave the PDF where the reader was looking.
    setPdfJump(undefined);
    if ('field' in target) {
      select('properties');
      toggle(true);
      focusProperty(target);
      return;
    }
    if (target.id !== bibFile && !inArticle.some((c) => c.id === target.id)) return;
    const existing = editors.groups.findIndex((group) => group.active === target.id);
    const index = active === target.id || existing < 0 ? editors.focus : existing;
    setEditors((old) => openTab(old, target.id, index));
    setJump({ index, range: target, keepFocus });
  };
  const hideTab = (index: number, id: string) => {
    setSelection(undefined);
    setInsertion(undefined);
    setJump(undefined);
    const next = closeTab(editors, id, index);
    setEditors(next);
    const target = paper?.chapters.find((c) => c.id === next.groups[next.focus].active);
    if (paper && target && !target.detached) setPdfJump(manuscriptJump(paper, target, 0));
  };
  const editBib = (on: boolean, line?: number) => {
    if (on) go(bibFile, line);
    else
      go(
        editors.groups[editors.focus].tabs.find((id) => id !== bibFile) ??
          paper?.chapters.find((c) => c.kind === 'body')?.id ??
          paper?.chapters[0]?.id ??
          '',
      );
  };
  const splitEditor = (index: number) => {
    if (editors.groups.length > 1 || !editors.groups[index].active) return;
    setEditors((old) => split(old, index));
    setJump({ index: 1, line: positions[index].line });
    setInsertion(undefined);
  };
  const exportDocument = async () => {
    dismiss();
    if (bibProblems.length) {
      show('issues');
      return;
    }
    const exported = await exportPdf();
    if (exported) notify(exported);
  };
  const loaded = (project: Project, guide?: Lesson) => {
    dismiss();
    if (!isSandbox(project.root)) returnTo(undefined);
    practice(guide);
    setQuery(undefined);
    undoDelete(undefined);
    requestFold(undefined);
    editResource(undefined);
    setPasted(undefined);
    const next = load(project);
    const available = visibleChapters(next);
    // The original paper might have changed while the sandbox was open.
    // Restore only tabs which still exist and are available in this format.
    const resume =
      returnPoint?.root === project.root &&
      returnPoint.editors.groups.every((g) =>
        g.tabs.every(
          (id) => id === bibFile || next.chapters.some((c) => c.id === id && !templateHides(next.info, c.kind)),
        ),
      )
        ? returnPoint
        : undefined;
    const focus = resume?.editors.focus ?? 0;
    const initial = resume
      ? next.chapters.find((c) => c.id === resume.editors.groups[focus].active)
      : (available.find((c) => c.kind === 'body') ?? available[0]);
    const position = resume?.positions[focus];
    select(resume?.panel ?? 'outline');
    toggle(resume?.visible ?? true);
    setSelection(undefined);
    setInsertion(undefined);
    focusProperty(undefined);
    setEditors(resume?.editors ?? single(initial?.id));
    setPositions(
      resume?.positions ?? [
        { line: 1, column: 1 },
        { line: 1, column: 1 },
      ],
    );
    setJump(position ? { index: focus, ...position } : undefined);
    setPreview(resume?.preview ?? true);
    setPdfJump(initial && !initial.detached ? manuscriptJump(next, initial, position?.line ?? 0) : undefined);
    close();
  };
  const startSandbox = async (guide?: Lesson) => {
    if (blocked) return;
    setOpening(true);
    try {
      const project = sandboxProject(!!guide);
      if (!sandbox) {
        // Do not commit a half-written real manuscript just to run an exercise.
        // Keep the settings dialog modal until its recovery copy is safe.
        if (dirty) await flush();
        returnTo(root ? { root, editors, positions, visible, panel, preview } : undefined);
      }
      setPracticeRules({});
      loaded(project, guide);
      if (!sandbox && dirty) report('已保留原论文草稿。退出沙箱后可继续编辑。');
    } catch (error) {
      close();
      report('无法启动沙箱。' + errorText(error), true);
    } finally {
      setOpening(false);
    }
  };
  const exitSandbox = async () => {
    if (!sandbox || blocked) return;
    setOpening(true);
    dismiss();
    practice(undefined);
    undoDelete(undefined);
    try {
      if (returnPoint) loaded(await service.open(returnPoint.root));
      else leaveSandbox();
    } catch (error) {
      leaveSandbox();
      report('已退出沙箱。无法重新打开原论文。' + errorText(error), true);
    } finally {
      returnTo(undefined);
      setOpening(false);
    }
  };
  const start = async (action: Start, path?: string, confirmed = false) => {
    if (blocked) return;
    if (action === 'open' && !path) {
      setOpening(true);
      try {
        path = await dialogs.workspace.choose();
        if (!path) return;
      } catch (err) {
        report(errorText(err), true);
        return;
      } finally {
        setOpening(false);
      }
    }
    if (!confirmed && dirty && !sandbox) {
      // A system picker can return a same-suffix regular file, and a recent
      // paper can have moved. Check it before offering to discard any edits.
      if (action === 'open' && path) {
        setOpening(true);
        try {
          await service.checkOpen(path);
        } catch (err) {
          report(errorText(err), true);
          return;
        } finally {
          setOpening(false);
        }
      }
      ask({ action, path });
      return;
    }
    if (action === 'new') {
      show(action);
      return;
    }
    setOpening(true);
    try {
      if (path) loaded(await service.open(path));
    } catch (err) {
      report(errorText(err), true);
    } finally {
      setOpening(false);
    }
  };
  const openFromFinder = React.useRef(start);
  openFromFinder.current = start;
  React.useEffect(() => dialogs.workspace.onOpen((path) => void openFromFinder.current('open', path)), [dialogs]);
  const visit = (issue: Issue) => {
    close();
    if (issue.chapterId) {
      activate('outline');
      go(issue.chapterId, issue.line, undefined, issue.column);
    } else if (issue.path === 'references.bib') {
      activate('references');
      editBib(true, issue.line);
    } else if (issue.path === 'index.typ') {
      activate('properties');
      if (issue.message.includes('关键词')) {
        const lang = issue.message.includes('中文关键词') ? '中文' : '英文';
        propertyJump(lang === '中文' ? 'keywords-cn' : 'keywords-en');
        requestAnimationFrame(() =>
          document
            .querySelector<HTMLInputElement>('.zt-properties input[aria-label="' + lang + '关键词"]')
            ?.focus(),
        );
      }
    } else if (issue.message.includes('字体')) show('fonts');
  };
  const submit = () => {
    if (sandbox) report('沙箱仅供练习，退出后会重置。要保存正式内容，请新建或打开论文。');
    else if (!blocked) void save();
  };
  React.useEffect(() => {
    // Keep one save shortcut for the active workspace. Registering dynamic
    // commands on every Monaco mount retains closed editor callbacks.
    const shortcuts = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.isComposing) return;
      if (document.querySelector('dialog[open], .zt-guide')) return;
      const key = event.key.toLowerCase();
      if (!['n', 's', 'o', ',', 'b', 'w', '\\'].includes(key)) return;
      if (!session && !['n', 'o', ','].includes(key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (key === ',') show('settings');
      else if (key === 'b') toggle(!visible);
      else if (key === 'w') hideTab(editors.focus, active);
      else if (key === '\\') splitEditor(editors.focus);
      else if (key === 's') submit();
      else void start(key === 'n' ? 'new' : 'open');
    };
    window.addEventListener('keydown', shortcuts, true);
    return () => window.removeEventListener('keydown', shortcuts, true);
  });

  const reconcile = (next: Paper) => {
    const visible = new Set(
      [...visibleChapters(next), ...next.chapters.filter((c) => c.detached)].map((c) => c.id),
    );
    if (paper && (next.info !== paper.info || next.chapters.length < paper.chapters.length)) {
      setEditors((old) => {
        let nextState = old;
        for (let i = old.groups.length - 1; i >= 0; i--) {
          for (const id of old.groups[i].tabs) {
            if (id !== bibFile && !visible.has(id)) nextState = closeTab(nextState, id, i);
          }
        }
        if (old.groups.some((g) => g.tabs.length) && !nextState.groups[0].active)
          return single(visibleChapters(next)[0]?.id);
        return nextState;
      });
    }
  };
  const change = (next: Paper) => {
    const deleted = paper?.chapters.find((c) => !next.chapters.some((item) => item.id === c.id));
    if (paper && deleted)
      undoDelete({
        chapter: deleted,
        index: paper.chapters.indexOf(deleted),
        label: chapterLabel(paper, deleted),
      });
    modify({ paper: next });
    reconcile(next);
  };
  const updateImages = (assets: Asset[], next: Paper) => {
    const resolved = assignReferences(assets, next.imageReferences);
    modify({ paper: withAssets(next, resolved), assets: resolved });
  };
  const rename = (asset: Asset, name: string) => {
    if (!paper || !session || name === asset.name) return;
    const reference = asset.reference;
    const path =
      asset.path.slice(0, asset.path.lastIndexOf('/') + 1) + name + asset.path.slice(asset.path.lastIndexOf('.'));
    const next = renameImage(paper, asset.path, path, reference);
    const old = asset.originalPath ?? asset.path;
    const assets = session.draft.assets.map((a) =>
      a.path === asset.path
        ? {
            ...a,
            name,
            path,
            reference,
            referenceEdited: true,
            originalPath: a.data || old === path ? undefined : old,
          }
        : a,
    );
    updateImages(assets, next);
  };
  const propertyJump = (field: string, value?: Info[string]) => {
    let title = '__cover__';
    if (field === 'keywords-cn' || field === 'keywords-en') title = '__' + field;
    else if (field === 'abstract-title') title = '摘要';
    else if (['title-en', 'subtitle-en', 'date-en'].includes(field))
      title = paper?.info.degree === 'bachelor' ? 'Abstract' : '__english__';
    else if (field === 'nocite') title = '参考文献';
    else if (field === 'toc-depth' || (field === 'toc' && value)) title = '目录';
    setPdfJump({ title, field, value: typeof value === 'string' ? value : undefined });
  };
  const insert = (text: string) => {
    setJump(undefined);
    setInsertion({ text, index: editors.focus });
  };
  const shared = { targets: references, report, readOnly: !chapter || !!chapter.readonly, insert };

  return (
    <div
      className="zt-workspace"
      data-mac={mac}
      data-dark={dark}
      data-large={prefs.large}
      onDragOver={(event) => {
        // Theia's document handler sets dropEffect to none, even when our
        // outline, tab strip or library has already accepted this drag.
        if (event.defaultPrevented) event.stopPropagation();
      }}
    >
      {!session || !paper || !names ? (
        <StartPage
          start={start}
          recent={recent}
          settings={() => show('settings')}
          manual={() => show('manual')}
          startSandbox={() => void startSandbox()}
          settingsOpen={overlay === 'settings' || overlay === 'fonts' || overlay === 'manual'}
          busy={blocked}
          forget={(root) => remember(recent.filter((item) => item.root !== root))}
        />
      ) : (
        <>
          <header className="zt-bar">
            <div className="zt-actions">
              <Mark size={28} />
              <button
                className="zt-file-action"
                disabled={blocked}
                onClick={() => void start('new')}
                title={mac ? '新建论文 (⌘N)' : '新建论文 (Ctrl+N)'}
              >
                <FilePlus2 size={16} />
                新建论文
              </button>
              <button
                className="zt-file-action"
                disabled={blocked}
                onClick={() => void start('open')}
                title={mac ? '打开论文 (⌘O)' : '打开论文 (Ctrl+O)'}
              >
                <FolderOpen size={16} />
                打开论文
              </button>
            </div>
            <button
              className="zt-command"
              title="按章节名称搜索并跳转"
              aria-label="搜索章节"
              onClick={() => show('jump')}
            >
              <Icon name="search" />
              <span className="zt-truncate">{title}</span>
            </button>
            <div className="zt-actions zt-document-actions">
              <IconButton
                label={visible ? '收起侧栏' : '展开侧栏'}
                aria-expanded={visible}
                onClick={() => toggle(!visible)}
              >
                <Icon name={visible ? 'layout-sidebar-left' : 'layout-sidebar-left-off'} />
              </IconButton>
              <IconButton
                label={preview ? '收起 PDF 预览' : '显示 PDF 预览'}
                aria-expanded={preview}
                onClick={() => setPreview(!preview)}
              >
                <Icon name={preview ? 'layout-sidebar-right' : 'layout-sidebar-right-off'} />
              </IconButton>
              <span className="zt-line" />
              {sandbox ? (
                <>
                  <button
                    type="button"
                    className="zt-file-action"
                    onClick={() => show('manual')}
                    disabled={blocked}
                    title="阅读使用手册或切换练习"
                  >
                    <BookOpen size={16} aria-hidden="true" />
                    使用手册
                  </button>
                  <button
                    type="button"
                    className="zt-file-action zt-primary"
                    disabled={blocked}
                    onClick={() => void exitSandbox()}
                    title={returnPoint ? '清除练习内容，返回原论文' : '清除练习内容，返回欢迎页'}
                  >
                    <LogOut size={16} aria-hidden="true" />
                    退出沙箱
                  </button>
                </>
              ) : (
                <>
                  <button
                    className="zt-file-action"
                    disabled={blocked}
                    data-guide="save"
                    onClick={submit}
                    aria-description={dirty ? '有未保存的更改' : '已保存'}
                    title={(dirty ? '有未保存的更改，单击保存' : '保存论文') + (mac ? ' (⌘S)' : ' (Ctrl+S)')}
                  >
                    <span className="zt-save-icon" aria-hidden="true">
                      <Save size={16} />
                      {dirty && <span className="zt-save-dot" />}
                    </span>
                    保存
                  </button>
                  <button
                    className="zt-file-action zt-primary"
                    disabled={blocked}
                    data-guide="export"
                    title="将当前论文导出为 PDF 文件"
                    onClick={() => void exportDocument()}
                  >
                    <Download size={16} />
                    导出 PDF
                  </button>
                </>
              )}
            </div>
          </header>
          <main className="zt-row-body" key={session.project.root}>
            <nav className="zt-rail" aria-label="论文工具" onKeyDown={railKeys}>
              {views.map(([id, label, Tool, hint]) => (
                <IconButton
                  aria-current={visible && panel === id}
                  label={label}
                  title={visible && panel === id ? '收起' + label : hint}
                  aria-expanded={visible && panel === id}
                  key={id}
                  onClick={() => {
                    if (!visible || panel !== id) activate(id);
                    else {
                      toggle(false);
                      if (panel === 'properties' && chapter) setPdfJump({ title: chapter.title });
                    }
                  }}
                >
                  <Tool size={24} strokeWidth={1.65} aria-hidden="true" />
                  {label}
                </IconButton>
              ))}
              <span className="zt-spacer" />
              <SettingsButton
                open={overlay === 'settings' || overlay === 'fonts' || overlay === 'manual'}
                onClick={() => show('settings')}
              />
            </nav>
            {visible && (
              <>
                <aside className="zt-side" style={{ width: sidebar }}>
                  {panel === 'outline' && (
                    <Outline
                      paper={paper}
                      change={change}
                      go={go}
                      active={active}
                      issues={issues}
                      targets={references}
                      cursorLine={cursor.line}
                      search={() => show('jump')}
                    />
                  )}
                  {panel === 'properties' && (
                    <Properties
                      focus={propertyFocus}
                      info={paper.info}
                      key={root}
                      update={(patch) => {
                        change({ ...paper, info: { ...paper.info, ...patch } });
                        const field = Object.keys(patch)[0];
                        propertyJump(field, patch[field]);
                      }}
                    />
                  )}
                  {panel !== 'outline' && panel !== 'references' && panel !== 'properties' && (
                    <Resources
                      key={panel}
                      page={panel}
                      validateName={names.validateName}
                      {...shared}
                      paper={paper}
                      go={go}
                      assets={session.draft.assets}
                      root={session.project.root}
                      service={service}
                      add={(items) => updateImages([...session.draft.assets, ...items], paper)}
                      change={change}
                      renameImage={rename}
                    />
                  )}
                  {panel === 'references' && (
                    <References
                      {...shared}
                      checks={bibProblems}
                      sandbox={sandbox}
                      rules={bibRules}
                      setRules={setBibRules}
                      paper={paper}
                      usedKeys={usedKeys}
                      source={source}
                      setSource={editBib}
                      update={(bib) => change({ ...paper, bib })}
                    />
                  )}
                </aside>
                <Divider label="调整侧栏宽度" onResize={setSidebar} />
              </>
            )}
            <div className="zt-panes">
              <div
                className="zt-columns"
                style={{ width: preview ? (editors.groups.length > 1 ? splitWidth : ratio) + '%' : '100%' }}
              >
                {editors.groups.map((group, index) => {
                  const bib = group.active === bibFile;
                  const current = paper.chapters.find((c) => c.id === group.active);
                  const focused = index === editors.focus;
                  return (
                    <React.Fragment key={index}>
                      {index > 0 && <Divider label="调整编辑器组宽度" onResize={setColumns} fraction />}
                      <section
                        className="zt-source"
                        data-focused={focused}
                        style={{
                          width: index === 0 && editors.groups.length > 1 ? columns + '%' : undefined,
                        }}
                        aria-label={'源码编辑 ' + (index + 1)}
                      >
                        <TabBar
                          editors={editors}
                          index={index}
                          select={selectTab}
                          close={hideTab}
                          dirty={changes}
                          paper={paper}
                          split={() => splitEditor(index)}
                          drop={(id, from, before) => {
                            setJump(undefined);
                            setInsertion(undefined);
                            setEditors((old) => moveTab(old, id, from, index, before));
                          }}
                        />
                        {current && (
                          <Breadcrumbs
                            paper={paper}
                            chapter={current}
                            line={positions[index].line}
                            visit={(line, title) => selectTab(index, current.id, line, title)}
                          />
                        )}
                        <div className="zt-monaco">
                          {bib || current ? (
                            <Editor
                              id={session.project.root + '/' + group.active}
                              group={index}
                              names={names}
                              chapterId={group.active}
                              onSettings={editResource}
                              onQuery={setQuery}
                              value={bib ? paper.bib : editorText(current!, names)}
                              onFocus={() => {
                                if (!focused) selectTab(index, group.active);
                              }}
                              onSelection={setSelection}
                              onCursor={(line, column) =>
                                setPositions((old) =>
                                  old[index].line === line && old[index].column === column
                                    ? old
                                    : old.map((p, i) => (i === index ? { line, column } : p)),
                                )
                              }
                              onChange={(value, line, column, undo, edit) => {
                                setSelection(undefined);
                                if (bib) return change({ ...paper, bib: value });
                                if (!current) return;
                                const text = restoreHeadingLabels(
                                  current.text,
                                  names.encodeManuscript(value),
                                  names.referencedHeadings(current.id),
                                  edit,
                                );
                                const edited = { ...current, text };
                                if (!current.detached)
                                  setPdfJump(manuscriptJump(paper, edited, line, true, column));
                                if (!undo && /\$\$|^```/m.test(text)) requestFold(current.id);
                                else requestFold(undefined);
                                change({
                                  ...paper,
                                  chapters: paper.chapters.map((c) => (c.id === current.id ? edited : c)),
                                });
                              }}
                              dark={dark}
                              fontSize={prefs.fontSize}
                              wrap={prefs.wrap}
                              lineNumbers={prefs.lineNumbers}
                              bib={bib}
                              readOnly={opening || (!bib && !!current?.readonly)}
                              root={session.project.root}
                              service={service}
                              tables={paper.tables ?? []}
                              blocks={paper.blocks ?? []}
                              onTablePaste={setPasted}
                              targets={references}
                              assets={session.draft.assets}
                              issues={issues.filter((i) =>
                                bib ? i.path === bibFile : !!current && i.chapterId === current.id,
                              )}
                              jump={jump?.index === index ? jump : undefined}
                              insert={insertion?.index === index ? insertion : undefined}
                            />
                          ) : (
                            <button className="zt-link" onClick={() => show('jump')}>
                              <Icon name="go-to-file" />
                              打开章节
                            </button>
                          )}
                        </div>
                      </section>
                    </React.Fragment>
                  );
                })}
              </div>
              {preview && (
                <>
                  <Divider
                    label="调整编辑与预览宽度"
                    onResize={editors.groups.length > 1 ? setSplitWidth : setRatio}
                    fraction
                  />
                  <section className="zt-pdf" aria-label="PDF 预览">
                    <Preview
                      key={previewAttempt}
                      pdf={pdf}
                      teaching={!!lesson && lesson.id !== 'workspace'}
                      lessonFocus={lesson && lessonFocus?.paper === paper ? lessonFocus : undefined}
                      manuscript={manuscript!}
                      selection={selection?.id === active ? selection : undefined}
                      onNavigate={fromPreview}
                      synchronized={synchronized}
                      zoom={prefs.zoom}
                      jump={pdfJump}
                    />
                    {previewIssues.some((i) => i.severity === 'error') && (
                      <button
                        type="button"
                        className="zt-stale"
                        title="查看需要修正的问题，修正后将自动更新预览"
                        onClick={() => show('issues')}
                      >
                        <CircleAlert size={14} />
                        {pdf ? '当前显示上次成功的预览' : '预览失败，请检查论文'}
                      </button>
                    )}
                  </section>
                </>
              )}
            </div>
          </main>

          <footer className="zt-status">
            <StatusMark />
            <button
              type="button"
              onClick={() => show('issues')}
              title="查看论文中的错误和提醒"
              aria-label="论文检查"
            >
              <span>
                <Icon name="error" />
                {errors}
              </span>
              <span>
                <Icon name="warning" />
                {issues.length - errors}
              </span>
            </button>
            {sandbox ? (
              <span
                className="zt-sandbox-label"
                title="练习内容仅在本次沙箱中有效。打开其他论文或关闭应用会重置沙箱。"
              >
                <FlaskConical size={14} aria-hidden="true" />
                沙箱工作区 · 退出后重置
              </span>
            ) : (
              <span
                title={
                  busy || opening
                    ? undefined
                    : dirty
                      ? '有更改尚未写入论文工作区，请单击右上角的保存图标'
                      : '所有更改已写入论文工作区'
                }
              >
                {busy || opening ? (
                  <LoaderCircle className="zt-spin" size={13} />
                ) : dirty ? (
                  <span className="zt-dot" />
                ) : (
                  <Icon name="check" />
                )}
                {busy || opening ? '处理中' : dirty ? '未保存' : '已保存'}
              </span>
            )}
            {draftWarning && (
              <span title={draftWarning} className="zt-error zt-truncate">
                {draftWarning}
              </span>
            )}
            {fontIssue && (
              <button className="zt-warning" onClick={() => show('fonts')} title="查看缺少的字体并下载安装">
                <Icon name="cloud-download" />
                下载缺失字体
              </button>
            )}
            <span className="zt-spacer" />
            {rendering && (
              <span>
                <LoaderCircle className="zt-spin" size={13} />
                预览中
              </span>
            )}
            {active && (
              <span title="光标在当前文件中的位置">
                行 {cursor.line}，列 {cursor.column}
              </span>
            )}
            <span title="已加入论文的章节字数，中文按字、英文按词统计">{words?.toLocaleString('zh-CN')} 字</span>
            <span>{degrees[degreeIndex(paper.info)][2]}</span>
            {active && (
              <span>
                <Icon name={source ? 'book' : 'markdown'} />
                {source ? 'BibTeX' : chapter?.readonly ? '只读' : 'Markdown'}
              </span>
            )}
          </footer>
          {pasted && (
            <TableEditor
              mode="create"
              paper={paper}
              pasted={pasted}
              close={() => setPasted(undefined)}
              change={change}
              validateName={names.validateName}
              insert={(key) => insert('\n\n{@' + key + '}\n\n')}
            />
          )}
          {settingsTarget && (
            <ResourceSettings
              paper={paper}
              target={settingsTarget}
              images={{ root: session.project.root, service, assets: session.draft.assets }}
              validateName={names.validateName}
              close={() => editResource(undefined)}
              change={change}
            />
          )}
          {overlay === 'jump' && <JumpTo paper={paper} close={close} go={go} />}
        </>
      )}
      {pending && (
        <Confirm
          icon="save"
          title="保存当前论文？"
          message="当前论文有尚未保存的修改。选择放弃将清除本机的未保存草稿。"
          action="保存并继续"
          discard={{
            action: '放弃修改',
            run: async () => {
              ask(undefined);
              if (await discard()) void start(pending.action, pending.path, true);
            },
          }}
          onClose={() => ask(undefined)}
          onAction={async () => {
            ask(undefined);
            if (await save()) void start(pending.action, pending.path, true);
          }}
        />
      )}
      {overlay === 'new' && (
        <NewProject
          onClose={close}
          onCreate={async (info) => {
            const root = await dialogs.save('新建 .zufe 论文工作区', workspaceName(safeName(info.title)));
            if (root) loaded(await service.create(root, info));
          }}
        />
      )}
      {(overlay === 'settings' || overlay === 'fonts' || overlay === 'manual') && (
        <PreferencesPanel
          service={service}
          dialogs={dialogs}
          prefs={prefs}
          setPrefs={setPrefs}
          close={close}
          changed={refresh}
          initial={overlay === 'fonts' ? '论文字体' : overlay === 'manual' ? '使用手册' : '外观与编辑'}
          startSandbox={startSandbox}
          inSandbox={sandbox}
          busy={blocked}
        />
      )}
      {sandbox && lesson && paper && names && (
        <Course
          key={root}
          lesson={lesson}
          pointTo={pointTo}
          recompile={() => {
            restartPreview();
            refresh();
          }}
          context={{
            previewError: !rendering ? previewIssues.find((i) => i.severity === 'error')?.message : undefined,
            paper,
            active: chapter,
            text: chapter ? editorText(chapter, names) : '',
            panel: visible ? panel : '',
            targets: references,
            writingError: previewIssues.find((i) => i.severity === 'error' && i.chapterId === chapter?.id)
              ?.message,
          }}
          close={() => practice(undefined)}
        />
      )}
      {overlay === 'issues' && <Problems paper={paper} issues={issues} close={close} visit={visit} />}
      {paper && removed && !notice && !overlay && !paper.chapters.some((c) => c.id === removed.chapter.id) && (
        <div className="zt-toast" role="status">
          已删除「{removed.label}」
          <button
            type="button"
            onClick={() => {
              const chapters = [...paper.chapters];
              chapters.splice(removed.index, 0, removed.chapter);
              change({ ...paper, chapters });
              go(removed.chapter.id);
              undoDelete(undefined);
            }}
          >
            撤销删除
          </button>
          <IconButton label="关闭通知" onClick={() => undoDelete(undefined)}>
            <X size={14} />
          </IconButton>
        </div>
      )}
      {notice &&
        ('path' in notice ? (
          <ExportNotice {...notice} pdf={dialogs.pdf} dismiss={dismiss} />
        ) : (
          <div className="zt-toast" role={notice.error ? 'alert' : 'status'}>
            {notice.error ? (
              <CircleAlert size={16} className="zt-error" />
            ) : (
              <Check size={16} className="zt-success" />
            )}
            <span>{notice.message}</span>
            <IconButton label="关闭提示" onClick={dismiss}>
              <X size={14} />
            </IconButton>
          </div>
        ))}
    </div>
  );
}
