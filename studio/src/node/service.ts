import { mkdir, realpath } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import type { Draft, Info, Font, FontSource, Project, Render, Snapshot, ThesisService } from '../common/protocol';
import { isSandbox, PROJECT_NOT_OPEN } from '../common/protocol';
import { Compiler } from './compiler';
import { blank, readPaper, writeInfo } from '../common/document';
import { isWorkspacePath, workspaceName } from '../common/workspace';
import {
  absolute,
  atomicWrite,
  checkWorkspace,
  compose,
  conflict,
  describe,
  digest,
  Entries,
  imageData,
  inspect,
  newFolder,
  newWorkspace,
  publish,
  revision,
  scan,
} from './files';
import { downloadFont, supportsDownload } from './font-download';
import { recover, removeDraft } from './recovery';

export interface ServiceOptions {
  template: string;
  typst: string;
  dataDir: string;
  installDir?: string;
  fonts?: string;
  runtime?: string;
  livePreview?: boolean;
}

async function destinationPath(root: string, path: string): Promise<string> {
  if ((await inspect(path))?.isSymbolicLink()) throw new Error('请选择一个真实的保存位置，不能使用链接。');
  if (!(await inspect(dirname(path)))) return relative(root, path);
  const canonical = join(await realpath(dirname(path)), basename(path));
  return relative(await realpath(root), canonical);
}

export class Service implements ThesisService {
  private readonly compiler: Compiler;
  private readonly sessions = new Map<string, string>();
  // A connection can disappear after publish but before the reply. Keep only
  // the last write token per open project, not the manuscript or its edits.
  private static readonly completed = new Map<string, { id: string; before: string; after: string }>();
  private static readonly operations = new Map<string, Promise<unknown>>();
  private projectFonts?: string;
  private sandboxTemplate?: Entries;
  private previewBase?: { root: string; revision: string; entries: Entries };

  constructor(private readonly options: ServiceOptions) {
    this.compiler = new Compiler(options.typst, options.dataDir, options.fonts, options.runtime);
    if (options.runtime) this.compiler.initialize();
  }

  dispose() {
    this.compiler.disposePreview();
    this.sandboxTemplate = undefined;
    this.previewBase = undefined;
  }

  private async serial<T>(root: string, action: () => Promise<T>): Promise<T> {
    const previous = Service.operations.get(root) || Promise.resolve();
    const current = previous.then(action, action);
    Service.operations.set(root, current);
    try {
      return await current;
    } finally {
      if (Service.operations.get(root) === current) Service.operations.delete(root);
    }
  }

  private session(root: string): string {
    const active = this.sessions.get(root);
    if (!active) throw new Error(PROJECT_NOT_OPEN);
    return active;
  }

  private archive(root: string, rev: string): string {
    return join(this.options.dataDir, 'drafts', digest(root + '\0' + rev) + '.json');
  }

  private async project(
    root: string,
    entries: Entries,
    mode: 'check' | 'open' | 'new' | { savedFrom: string } = 'open',
  ): Promise<Project> {
    // Reject malformed papers before changing the active session or touching drafts.
    const opening = mode === 'open' || mode === 'check';
    if (opening) checkWorkspace(entries);
    const project: Project = { root, ...describe(entries) };
    if (opening) readPaper(project.files, project.assets);
    if (mode === 'check') return project;
    try {
      // Saving after an undo can reproduce the old revision. Its current
      // draft is about to be retired, not a separate backup to quarantine.
      if (typeof mode === 'string' || mode.savedFrom !== project.revision)
        await recover(project, this.archive(root, project.revision), mode !== 'open');
    } catch (error) {
      // A private storage failure must not invalidate a successful disk
      // commit or make a readable thesis impossible to open.
      if (!(error as NodeJS.ErrnoException)?.code) throw error;
      project.recoveryWarning = '无法访问本机草稿。请检查存储空间和文件夹权限，编辑后请手动保存。';
    }
    this.sessions.set(root, project.revision);
    this.projectFonts = join(root, '.zufe', 'fonts');
    return project;
  }

  private async checkLocation(root: string) {
    for (const location of [this.options.installDir, join(this.options.dataDir, 'desktop-updates')]) {
      if (!location || !(await inspect(location))) continue;
      const local = await destinationPath(location, root);
      if (!isAbsolute(local) && local !== '..' && !local.startsWith('..' + sep))
        throw new Error('请将论文工作区放在应用安装目录和更新目录之外，例如“文稿”中。');
    }
  }

  private async readWorkspace(path: string, mode: 'check' | 'open'): Promise<Project> {
    const root = absolute(path);
    if (!isWorkspacePath(root)) throw new Error('请选择后缀为 .zufe 的论文工作区，例如“我的论文.zufe”。');
    await this.checkLocation(root);
    return this.serial(root, async () => this.project(root, await scan(root), mode));
  }

  async checkOpen(path: string): Promise<void> {
    await this.readWorkspace(path, 'check');
  }

  open(path: string): Promise<Project> {
    return this.readWorkspace(path, 'open');
  }

  async create(path: string, info: Info): Promise<Project> {
    const selected = absolute(path);
    const name = workspaceName(basename(path));
    if (!basename(selected) || !isWorkspacePath(name)) throw new Error('请在 .zufe 前填写工作区名称。');
    const root = join(dirname(selected), name);
    await this.checkLocation(root);
    if (typeof info?.title !== 'string' || !info.title.trim()) throw new Error('请填写论文题目。');
    // Every new project owns a copy of the layout shipped with this app.
    const template = await scan(this.options.template, true);
    const files = blank({ ...info, title: info.title.trim() });
    return this.serial(root, async () => {
      const entries = newWorkspace(template, files);
      await newFolder(root, entries);
      return this.project(root, entries, 'new');
    });
  }

  private async checkedEntries(root: string, expected: string): Promise<Entries> {
    if (this.session(root) !== expected) throw conflict();
    const entries = await scan(root);
    if (revision(entries) !== expected) throw conflict();
    return entries;
  }

  private async snapshot(s: Snapshot): Promise<{ before: Entries; after: Entries }> {
    const before = await this.checkedEntries(s.root, s.revision);
    return { before, after: compose(before, s) };
  }

  private write(
    root: string,
    rev: string,
    id: string | undefined,
    apply: (before: Entries) => Promise<{ after: Entries; keepDraft?: boolean }>,
  ) {
    return this.serial(root, async () => {
      const last = Service.completed.get(root);
      if (id && last?.id === id && last.before === rev) {
        // Only acknowledge the exact revision that reached disk. A third-party
        // edit since the first attempt must still surface as a conflict.
        return this.project(root, await this.checkedEntries(root, last.after));
      }
      const before = await this.checkedEntries(root, rev);
      const { after, keepDraft } = await apply(before);
      const result = await this.project(root, after, keepDraft ? 'open' : { savedFrom: rev });
      if (rev !== result.revision || !keepDraft) {
        try {
          await removeDraft(this.archive(root, rev));
        } catch {
          result.recoveryWarning = '论文已保存，但未能清理旧草稿。请检查本机存储空间和文件夹权限。';
        }
      }
      Service.completed.delete(root);
      if (id) {
        Service.completed.set(root, { id, before: rev, after: result.revision });
        if (Service.completed.size > 16) Service.completed.delete(Service.completed.keys().next().value!);
      }
      return result;
    });
  }

  save(s: Snapshot, requestId?: string): Promise<Project> {
    return this.write(s.root, s.revision, requestId, async (before) => {
      const after = compose(before, s);
      await publish(s.root, before, after);
      return { after };
    });
  }

  // Save only metadata against the last disk revision. A half-written chapter,
  // unsaved deletion or newly imported image must never ride along with it.
  saveInfo(root: string, rev: string, info: Info, draft: Draft | null, requestId?: string): Promise<Project> {
    return this.write(root, rev, requestId, async (before) => {
      const saved = describe(before);
      const after = new Map(before);
      after.set('index.typ', Buffer.from(writeInfo(saved.files, info)));
      const next = revision(after);
      // Stage the recovery file for the new revision before publishing it.
      if (draft) {
        await mkdir(dirname(this.archive(root, next)), { recursive: true, mode: 0o700 });
        await atomicWrite(this.archive(root, next), JSON.stringify(draft));
      }
      await publish(root, before, after);
      return { after, keepDraft: !!draft };
    });
  }

  async draft(root: string, revision: string, data: Draft | null): Promise<void> {
    return this.serial(root, async () => {
      if (this.session(root) !== revision) throw conflict();
      const path = this.archive(root, revision);
      if (!data) return removeDraft(path);
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await atomicWrite(path, JSON.stringify(data));
    });
  }

  async asset(root: string, path: string): Promise<string> {
    this.session(root);
    if (/^assets\/.+\.typ$/i.test(path)) return this.compiler.asset(root, await scan(root), path);
    return imageData(root, path);
  }

  // A sandbox has no disk path, session or recovery archive. The bundled
  // layout is read-only, and compose always works on a new map of files.
  async releaseSandbox(root: string): Promise<void> {
    if (!isSandbox(root)) return;
    await this.serial(root, async () => {
      this.compiler.disposePreview(root);
      this.sandboxTemplate = undefined;
    });
  }

  async render(s: Snapshot): Promise<Render> {
    if (isSandbox(s.root)) {
      return this.serial(s.root, async () => {
        const base = (this.sandboxTemplate ??= await scan(this.options.template, true));
        return this.compiler.render(s.root, compose(base, s), undefined, this.options.livePreview);
      });
    }
    const after = await this.serial(s.root, async () => {
      // A typing burst should not repeatedly read every binary asset. Only
      // previews share this short-lived baseline. Writes and exports re-scan.
      const cached = this.previewBase;
      if (cached?.root === s.root && cached.revision === s.revision && this.session(s.root) === s.revision)
        return compose(cached.entries, s);
      const state = await this.snapshot(s);
      if (this.options.livePreview) {
        const base = (this.previewBase = { root: s.root, revision: s.revision, entries: state.before });
        setTimeout(() => {
          if (this.previewBase === base) this.previewBase = undefined;
        }, 1000).unref();
      }
      return state.after;
    });
    return this.compiler.render(s.root, after, undefined, this.options.livePreview);
  }

  async exportPdf(s: Snapshot, destination: string): Promise<Render> {
    this.session(s.root);
    const path = absolute(destination);
    if (extname(path).toLowerCase() !== '.pdf') throw new Error('请使用 .pdf 文件名。');
    const local = await destinationPath(s.root, path);
    if (/^(?:\.git|\.zufe|assets|article)(?:\/|$)/i.test(local.split(sep).join('/'))) {
      throw new Error('此文件夹用于存放论文源码或资源。请将 PDF 保存到论文文件夹的顶层或另选位置。');
    }
    const { after } = await this.serial(s.root, () => this.snapshot(s));
    return this.serial(path, () => this.compiler.render(s.root, after, path));
  }

  fonts(sandbox = false): Promise<Font[]> {
    return this.compiler.fonts(sandbox ? undefined : this.projectFonts);
  }

  downloadFont(name: string, sandbox = false): Promise<Font[]> {
    return this.serial(join(this.options.dataDir, 'fonts'), async () => {
      this.compiler.requireMutable(name);
      if (!supportsDownload(name)) throw new Error('不支持下载此字体。');
      await downloadFont(this.options.dataDir, name);
      return this.compiler.selectFont(name, 'downloaded', sandbox ? undefined : this.projectFonts);
    });
  }

  selectFont(name: string, source: FontSource | 'auto', sandbox = false): Promise<Font[]> {
    return this.serial(join(this.options.dataDir, 'fonts'), () =>
      this.compiler.selectFont(name, source, sandbox ? undefined : this.projectFonts),
    );
  }

  importFonts(directory: string, sandbox = false): Promise<Font[]> {
    return this.serial(join(this.options.dataDir, 'fonts'), () =>
      this.compiler.importFonts(directory, sandbox ? undefined : this.projectFonts),
    );
  }
}
