import * as React from 'react';
import {
  Check,
  CircleAlert,
  LoaderCircle,
  TriangleAlert,
  X,
  Save,
  History,
  Download,
  FilePlus2,
  FolderOpen,
  FileText,
  Image as ImageIcon,
  Table2,
  Sigma,
  Code2,
  LibraryBig,
  SlidersHorizontal,
  Settings,
} from 'lucide-react';
import { manuscriptJump } from './sync';
import { manuscriptNames, hideHeadingLabels, restoreHeadingLabels } from '../common/names';
import { chapterLabel, referenceLabels } from '../common/numbering';
import { Icon, TabBar, Breadcrumbs, JumpTo } from './Tabs';
import { bibFile, single, openTab, closeTab, moveTab, split } from './groups';
import '@vscode/codicons/dist/codicon.css';
import {
  assignReferences,
  blank,
  readPaper,
  visibleChapters,
  withAssets,
  renameImage,
  foldBlocks,
  unusedBibliography,
} from '../common/document';
import type { Asset, Info, Issue, Paper, Project, Chapter, Target } from '../common/protocol';
import type { PreviewProps, WorkspaceProps } from './props';
import { Editor, closeBuffers } from './editor';
import { Preview } from './Preview';
import { Outline, Properties } from './Structure';
import { TableEditor } from './TableEditor';
import { Resources, References, ResourceSettings } from './Library';
import { Versions, useVersions } from './Versions';
import { Course, useCourse, type Intro } from './Course';
import { PreferencesPanel } from './PreferencesPanel';
import { safeName, useProject } from './useProject';
import {
  Confirm,
  defaults,
  degreeIndex,
  degrees,
  errorText,
  IconButton,
  Modal,
  Mark,
  NewProject,
  useDark,
  useStored,
} from './ui';
import '../../src/browser/workspace.css';
import '../../src/browser/table-editor.css';

const views = [
  ['outline', '大纲', FileText, '查看和调整章节顺序'],
  ['图片', '图片', ImageIcon, '管理图片和图注'],
  ['表格', '表格', Table2, '管理表格和表注'],
  ['公式', '公式', Sigma, '管理独立公式'],
  ['代码', '代码', Code2, '管理代码和题注'],
  ['references', '文献', LibraryBig, '管理参考文献'],
  ['properties', '属性', SlidersHorizontal, '编辑论文题目、作者和排版选项'],
] as const;
const mac = navigator.platform.startsWith('Mac');
type View = (typeof views)[number][0];
type Overlay = 'practice' | 'jump' | 'settings' | 'fonts' | 'new' | 'versions' | 'issues';
type Recent = { root: string; title: string };
type Start = 'new' | 'open' | 'practice' | 'resume';

function StatusMark() {
  return (
    <span className="zt-brand" aria-hidden="true">
      <Icon name="remote" />
    </span>
  );
}

function SettingsButton({ open, onClick }: { open: boolean; onClick: () => void }) {
  return (
    <IconButton label="设置" aria-haspopup="dialog" aria-expanded={open} onClick={onClick}>
      <Settings size={22} aria-hidden="true" />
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
  learn,
  resume,
  settings,
  settingsOpen,
  busy,
}: {
  start: (action: Start, path?: string) => void;
  recent: Recent[];
  forget: (path: string) => void;
  learn: () => void;
  resume: boolean;
  settings: () => void;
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
          <IconButton label="打开论文文件夹" disabled={busy} onClick={() => start('open')}>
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
              <button disabled={busy} onClick={() => start('open')}>
                <Icon name="folder-opened" />
                打开论文
              </button>
              <button onClick={learn}>
                <Icon name="mortar-board" />
                新手教程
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
                    <button disabled={busy} title={r.root} onClick={() => start('open', r.root)}>
                      <span className="zt-truncate">{r.title}</span>
                      <small className="zt-truncate">{r.root}</small>
                    </button>
                    <IconButton label="从最近打开中移除" onClick={() => forget(r.root)}>
                      <Icon name="close" />
                    </IconButton>
                  </div>
                ))
              ) : (
                <div className="zt-learn-welcome">
                  <p>无需配置排版环境。检查字体后，即可跟随引导，在练习稿中插入图表、引用文献并导出 PDF。</p>
                  <button className="zt-primary" onClick={learn}>
                    {resume ? '继续学习' : '开始第一课'}
                    <Icon name="arrow-right" />
                  </button>
                </div>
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
  return (
    <Modal title="论文检查" onClose={close}>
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
              {i.chapterId && labels?.has(i.chapterId) && <small> · {labels.get(i.chapterId)}</small>}
              {i.line && <small> · 第 {i.line} 行</small>}
            </span>
          </button>
        ))}
      </div>
    </Modal>
  );
}

export function Workspace(props: WorkspaceProps) {
  const { service, dialogs } = props;
  const [prefs, setPrefs] = useStored('zufe.ui.v1', defaults);
  const [recent, remember] = useStored<Recent[]>('zufe.recent.v1', []);
  const [sidebar, setSidebar] = useStored('zufe.panel.width', 260);
  const [ratio, setRatio] = useStored('zufe.editor.width', 50);
  const dark = useDark(prefs.theme);
  const [preview, setPreview] = React.useState(true);
  const [notice, notify] = React.useState<{ message: string; error: boolean }>();
  const report = React.useCallback((message: string, error = false) => notify({ message, error }), []);
  const {
    session,
    modify,
    snapshot,
    restore,
    load,
    save,
    discard,
    busy,
    issues,
    pdf,
    refresh,
    rendering,
    enableGit,
    draftWarning,
    exportPdf,
    references: rawReferences,
  } = useProject(props, report, preview);
  const [settingsTarget, editResource] = React.useState<Target>();
  const [pasted, setPasted] = React.useState<string[][]>();
  const [overlay, show] = React.useState<Overlay>();
  const study = useCourse();
  const [following, follow] = React.useState(false);
  const [preparing, prepare] = React.useState(false);
  const [exported, setExported] = React.useState(false);
  const learn = (restart = false) => {
    close();
    if (!restart && study.root && study.root === root) {
      follow(true);
      return;
    }
    if (!restart && study.root) void start('resume');
    else {
      follow(false);
      prepare(true);
    }
  };
  const [removed, undoDelete] = React.useState<{ chapter: Chapter; index: number; label: string }>();
  const [pending, ask] = React.useState<Start>();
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
  const [jump, setJump] = React.useState<{ line: number; column?: number; index: number }>();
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
  const [pendingFold, requestFold] = React.useState<string>();
  React.useEffect(() => {
    if (!pendingFold || !paper) return;
    const timeout = setTimeout(() => {
      requestFold(undefined);
      const folded = foldBlocks(paper, pendingFold);
      if (folded !== paper) modify({ paper: folded });
    }, 280);
    return () => clearTimeout(timeout);
  }, [paper, pendingFold, modify]);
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
  const original = React.useMemo(
    () => session && readPaper(session.project.files, session.project.assets),
    [session?.project],
  );
  const usedKeys = React.useMemo(() => {
    if (panel !== 'references' || !paper) return new Set<string>();
    const unused = new Set(unusedBibliography(paper).map((t) => t.key));
    return new Set(references.filter((t) => t.kind === 'bib' && !unused.has(t.key)).map((t) => t.key));
  }, [paper, panel, references]);
  const versions = useVersions(service, session?.project, overlay === 'versions');
  const changes = React.useMemo(() => {
    const set = new Map<string, 'added' | 'dirty'>();
    for (const c of paper?.chapters ?? []) if (versions.status.added.includes(c.path)) set.set(c.id, 'added');
    if (versions.status.added.includes(bibFile)) set.set(bibFile, 'added');
    if (session?.dirty && paper && original) {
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
  }, [session, paper, original, versions.status]);
  const dirty = !!session?.dirty;
  const blocked = busy || opening;
  const errors = issues.filter((i) => i.severity === 'error').length;
  const fontIssue = issues.some((i) => i.message.includes('字体'));
  const title = String(paper?.info.title || '未命名论文');
  const inArticle = React.useMemo(() => (paper ? visibleChapters(paper) : []), [paper]);
  const words = React.useMemo(
    () =>
      inArticle.reduce(
        (count, c) => count + (c.text.match(/\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}])+/gu)?.length ?? 0),
        0,
      ),
    [inArticle],
  );

  React.useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => notify(undefined), notice.error ? 9000 : 3600);
    return () => clearTimeout(timer);
  }, [notice]);

  React.useEffect(() => {
    if (!session || dirty) return;
    const root = session.project.root;
    remember((old) => [{ root, title }, ...old.filter((p) => p.root !== root)].slice(0, 6));
  }, [session?.project.root, title, dirty, remember]);

  const close = () => show(undefined);
  const activate = (view: View) => {
    if (source && view !== 'references') editBib(false);
    if (view === 'properties') setPdfJump({ title: '__cover__' });
    else if (panel === 'properties' && chapter && paper) setPdfJump(manuscriptJump(paper, chapter, cursor.line));
    select(view);
    toggle(true);
    setInsertion(undefined);
  };
  const selectTab = (index: number, id: string, line?: number, titleHint?: string, column?: number) => {
    setEditors((old) => openTab(old, id, Math.min(index, old.groups.length - 1)));
    setInsertion(undefined);
    setJump(line ? { index, line, column } : undefined);
    const selected = paper?.chapters.find((c) => c.id === id);
    if (selected && !selected.detached && paper) {
      const headingOnly = line === 1 && titleHint === selected.title;
      setPdfJump(manuscriptJump(paper, selected, headingOnly ? 0 : (line ?? 0)));
    } else if (!selected && titleHint) setPdfJump({ title: titleHint });
  };
  const go = (id: string, line?: number, title?: string, column?: number) =>
    selectTab(editors.focus, id, line, title, column);
  const hideTab = (index: number, id: string) => {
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
  const loaded = (project: Project) => {
    undoDelete(undefined);
    follow(false);
    setExported(false);
    prepare(false);
    requestFold(undefined);
    editResource(undefined);
    setPasted(undefined);
    const next = load(project);
    activate('outline');
    const initial = visibleChapters(next).find((c) => c.kind === 'body') ?? next.chapters[0];
    setEditors(single(initial?.id));
    setJump(undefined);
    setPreview(true);
    setPdfJump(initial ? { title: initial.title } : undefined);
    close();
  };
  const start = async (action: Start, path?: string, confirmed = false) => {
    if (blocked) return;
    if (!confirmed && dirty) {
      ask(action);
      return;
    }
    if (action === 'new' || action === 'practice') {
      show(action);
      return;
    }
    setOpening(true);
    try {
      const root = action === 'resume' ? study.root : path || (await dialogs.folder('打开论文文件夹'));
      if (root) {
        loaded(await service.open(root));
        if (action === 'resume') follow(true);
      }
    } catch (err) {
      report(action === 'resume' ? '未找到练习稿。可以在设置中从头学习。' + errorText(err) : errorText(err), true);
    } finally {
      setOpening(false);
    }
  };
  const visit = (issue: Issue) => {
    close();
    if (issue.message.includes('字体')) show('fonts');
    else if (issue.chapterId) {
      activate('outline');
      go(issue.chapterId, issue.line);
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
    }
  };
  const submit = () => {
    if (!blocked) void save();
  };
  React.useEffect(() => {
    const shortcuts = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.isComposing) return;
      if (document.querySelector('dialog[open]')) return;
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
  const change = (next: Paper, metadata = false) => {
    const deleted = paper?.chapters.find((c) => !next.chapters.some((item) => item.id === c.id));
    if (paper && deleted)
      undoDelete({
        chapter: deleted,
        index: paper.chapters.indexOf(deleted),
        label: chapterLabel(paper, deleted),
      });
    modify({ paper: next }, metadata);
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
  const intro = preparing
    ? (step: Intro) => (
        <Course
          intro={step}
          study={study}
          close={() => prepare(false)}
          practice={() => {
            prepare(false);
            close();
            void start('practice');
          }}
        />
      )
    : undefined;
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
          learn={() => learn()}
          resume={!!study.root}
          settings={() => show('settings')}
          settingsOpen={overlay === 'settings' || overlay === 'fonts'}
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
            <button className="zt-command" title="搜索章节" onClick={() => show('jump')}>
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
              <button
                className="zt-file-action"
                disabled={blocked}
                data-guide="save"
                onClick={submit}
                title={mac ? '保存论文 (⌘S)' : '保存论文 (Ctrl+S)'}
              >
                <Save size={16} />
                保存
              </button>
              <button
                className="zt-file-action"
                disabled={blocked}
                data-guide="history"
                onClick={() => show('versions')}
                title={versions.pending || dirty ? '当前改动未被版本化管理' : '查看和保存历史版本'}
              >
                <span className="zt-history-icon" data-pending={versions.pending || dirty}>
                  <History size={16} />
                </span>
                历史版本
              </button>
              <button
                className="zt-file-action zt-primary"
                disabled={blocked}
                data-guide="export"
                onClick={async () => {
                  if (await exportPdf()) setExported(true);
                }}
              >
                <Download size={16} />
                导出 PDF
              </button>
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
                  <Tool size={22} aria-hidden="true" />
                  {label}
                </IconButton>
              ))}
              <span className="zt-spacer" />
              <SettingsButton
                open={overlay === 'settings' || overlay === 'fonts'}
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
                      info={paper.info}
                      key={root}
                      update={(patch) => {
                        change({ ...paper, info: { ...paper.info, ...patch } }, true);
                        const field = Object.keys(patch)[0];
                        propertyJump(field, patch[field]);
                      }}
                    />
                  )}
                  {panel !== 'outline' && panel !== 'references' && panel !== 'properties' && (
                    <Resources
                      key={panel}
                      page={panel}
                      displayName={names.displayName}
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
                              value={bib ? paper.bib : hideHeadingLabels(names.display(current!.text))}
                              onSave={submit}
                              onFocus={() => {
                                if (!focused) selectTab(index, group.active);
                              }}
                              onCursor={(line, column) =>
                                setPositions((old) =>
                                  old[index].line === line && old[index].column === column
                                    ? old
                                    : old.map((p, i) => (i === index ? { line, column } : p)),
                                )
                              }
                              onChange={(value, line, column, undo) => {
                                if (bib) return change({ ...paper, bib: value });
                                if (!current) return;
                                const text = restoreHeadingLabels(
                                  current.text,
                                  names.encodeManuscript(value),
                                  names.referencedHeadings(current.id),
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
                    <Preview key={session.project.root} pdf={pdf} zoom={prefs.zoom} jump={pdfJump} />
                    {!!errors && (
                      <button type="button" className="zt-stale" onClick={() => show('issues')}>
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
            <button type="button" onClick={() => show('issues')} title="论文检查" aria-label="论文检查">
              <span>
                <Icon name="error" />
                {errors}
              </span>
              <span>
                <Icon name="warning" />
                {issues.length - errors}
              </span>
            </button>
            <span>
              {busy || opening ? (
                <LoaderCircle className="zt-spin" size={13} />
              ) : dirty ? (
                <span className="zt-dot" />
              ) : (
                <Icon name="check" />
              )}
              {busy || opening ? '处理中' : dirty ? '未保存' : '已保存'}
            </span>
            {draftWarning && (
              <span title={draftWarning} className="zt-error zt-truncate">
                {draftWarning}
              </span>
            )}
            {fontIssue && (
              <button className="zt-warning" onClick={() => show('fonts')} title="检查字体">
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
              <span>
                行 {cursor.line}，列 {cursor.column}
              </span>
            )}
            <span>{words?.toLocaleString('zh-CN')} 字</span>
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
          title="保存当前论文？"
          message="当前论文有尚未保存的修改。选择放弃将清除本机的未保存草稿。"
          action="保存并继续"
          discard={{
            action: '放弃修改',
            run: async () => {
              ask(undefined);
              if (await discard()) void start(pending, undefined, true);
            },
          }}
          onClose={() => ask(undefined)}
          onAction={async () => {
            ask(undefined);
            if (await save()) void start(pending, undefined, true);
          }}
        />
      )}
      {!overlay &&
        !pending &&
        intro?.({
          number: 1,
          title: '我们已为你准备好写作环境',
          body: '论文模板、Typst 排版引擎、PDF 预览和本地版本管理均已内置。无需安装其他软件或配置环境。选择左下角的“设置”，检查论文字体。',
          target: '.zt-rail [aria-label="设置"]',
        })}
      {overlay === 'practice' && <Course key="setup" study={study} close={close} />}
      {following &&
        paper &&
        names &&
        study.root === root &&
        !pending &&
        !['practice', 'new', 'settings', 'fonts'].includes(overlay ?? '') && (
          <Course
            key={root}
            study={study}
            close={() => follow(false)}
            context={{
              paper,
              active: chapter,
              dirty,
              targets: references,
              panel: visible ? panel : '',
              text: chapter ? hideHeadingLabels(names.display(chapter.text)) : '',
              exported,
            }}
          />
        )}
      {(overlay === 'new' || overlay === 'practice') && (
        <NewProject
          practice={overlay === 'practice'}
          onClose={close}
          onCreate={async (info, git) => {
            const root = await dialogs.save('新建论文文件夹', safeName(info.title));
            if (!root) return;
            const exercise = overlay === 'practice';
            loaded(await service.create(root, blank(info), git, exercise));
            if (exercise) {
              study.begin(root);
              follow(true);
            }
          }}
        />
      )}
      {overlay === 'versions' && session && (
        <Versions
          service={service}
          dialogs={dialogs}
          project={session.project}
          snapshot={snapshot}
          deleted={removed}
          onRestore={async (next, base) => {
            const restored = await restore(next, base);
            if (restored.chapters.some((c) => c.id === removed?.chapter.id)) undoDelete(undefined);
            reconcile(restored);
            setInsertion(undefined);
          }}
          chapters={session.draft.paper.chapters.map((c) => ({
            ...c,
            title: chapterLabel(session.draft.paper, c),
          }))}
          dirty={dirty}
          enabled={enableGit}
          pending={versions.pending || dirty}
          status={versions.status}
          refresh={versions.reload}
          close={close}
        />
      )}
      {(overlay === 'settings' || overlay === 'fonts') && (
        <PreferencesPanel
          service={service}
          dialogs={dialogs}
          prefs={prefs}
          setPrefs={setPrefs}
          close={close}
          changed={refresh}
          initialFonts={overlay === 'fonts'}
          intro={intro}
          learn={learn}
          completed={study.done.size}
          total={study.total}
          current={study.step.title}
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
      {notice && (
        <div className="zt-toast" role={notice.error ? 'alert' : 'status'}>
          {notice.error ? (
            <CircleAlert size={16} className="zt-error" />
          ) : (
            <Check size={16} className="zt-success" />
          )}
          <span>{notice.message}</span>
          <IconButton label="关闭提示" onClick={() => notify(undefined)}>
            <X size={14} />
          </IconButton>
        </div>
      )}
    </div>
  );
}
