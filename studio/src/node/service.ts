import { mkdir, realpath, rm } from 'node:fs/promises';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import type { Draft, Info, Font, FontSource, Project, Render, Snapshot, ThesisService } from '../common/protocol';
import { PROJECT_NOT_OPEN } from '../common/protocol';
import { Compiler } from './compiler';
import { blank, writeInfo } from '../common/document';
import {
  absolute,
  atomicWrite,
  compose,
  conflict,
  describe,
  digest,
  Entries,
  imageData,
  inspect,
  newFolder,
  publish,
  revision,
  scan,
} from './files';
import { downloadFont, supportsDownload } from './font-download';
import { recover } from './recovery';
import { TemplateStore } from './template-store';

export interface ServiceOptions {
  template: string;
  typst: string;
  dataDir: string;
  fonts?: string;
  runtime?: string;
  templateRequest?: typeof fetch;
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
  private readonly templates: TemplateStore;
  private readonly sessions = new Map<string, string>();
  // A connection can disappear after publish but before the reply. Keep only
  // the last write token per open project, not the manuscript or its edits.
  private static readonly completed = new Map<string, { id: string; before: string; after: string }>();
  private static readonly operations = new Map<string, Promise<unknown>>();
  private projectFonts?: string;
  private previewBase?: { root: string; revision: string; entries: Entries };

  constructor(private readonly options: ServiceOptions) {
    this.compiler = new Compiler(options.typst, options.dataDir, options.fonts, options.runtime);
    this.templates = new TemplateStore(
      options.template,
      options.dataDir,
      async (candidate) => {
        const files = blank({ title: '模板排版检查', degree: 'bachelor' });
        const sample = compose(candidate, { files, assets: [] });
        const result = await this.compiler.render(options.template, sample);
        if (!result.pdf) throw new Error('新模板排版检查失败。');
      },
      options.templateRequest,
    );
    if (options.runtime) this.compiler.initialize();
  }

  dispose() {
    this.compiler.disposePreview();
    this.previewBase = undefined;
  }

  templateStatus() {
    return this.templates.status();
  }

  checkTemplate() {
    return this.templates.check();
  }

  updateTemplate(version: string) {
    return this.serial(this.templates.directory, () => this.templates.update(version));
  }

  resetTemplate() {
    return this.serial(this.templates.directory, () => this.templates.reset());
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

  private async project(root: string, entries: Entries, fresh = false): Promise<Project> {
    const project: Project = { root, ...describe(entries) };
    await recover(project, this.archive(root, project.revision), fresh);
    this.sessions.set(root, project.revision);
    this.projectFonts = join(root, '.zufe', 'fonts');
    return project;
  }

  async open(path: string): Promise<Project> {
    const root = absolute(path);
    return this.serial(root, async () => this.project(root, await scan(root)));
  }

  async create(path: string, info: Info, templateVersion?: string): Promise<Project> {
    const root = absolute(path);
    if (typeof info?.title !== 'string' || !info.title.trim()) throw new Error('请填写论文题目。');
    // Take one verified version for this project, serialized with template
    // updates. Subsequent opens only use the copy inside this workspace.
    const template = await this.serial(this.templates.directory, () => this.templates.entries(templateVersion));
    const files = blank({ ...info, title: info.title.trim() });
    return this.serial(root, async () => {
      const entries = compose(template, { files, assets: [] });
      await newFolder(root, entries);
      return this.project(root, entries, true);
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

  private write(root: string, rev: string, id: string | undefined, apply: (before: Entries) => Promise<Entries>) {
    return this.serial(root, async () => {
      const last = Service.completed.get(root);
      if (id && last?.id === id && last.before === rev) {
        // Only acknowledge the exact revision that reached disk. A third-party
        // edit since the first attempt must still surface as a conflict.
        return this.project(root, await this.checkedEntries(root, last.after));
      }
      const before = await this.checkedEntries(root, rev);
      const result = await this.project(root, await apply(before));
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
      await rm(this.archive(s.root, s.revision), { force: true });
      return after;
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
      if (next !== rev || !draft) await rm(this.archive(root, rev), { force: true });
      return after;
    });
  }

  async draft(root: string, revision: string, data: Draft | null): Promise<void> {
    return this.serial(root, async () => {
      if (this.session(root) !== revision) throw conflict();
      const path = this.archive(root, revision);
      if (!data) return rm(path, { force: true });
      await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await atomicWrite(path, JSON.stringify(data));
    });
  }

  async asset(root: string, path: string): Promise<string> {
    this.session(root);
    if (/^assets\/.+\.typ$/i.test(path)) return this.compiler.asset(root, await scan(root), path);
    return imageData(root, path);
  }

  async render(s: Snapshot): Promise<Render> {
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
      throw new Error('请把 PDF 保存在论文资源和模板文件夹以外。');
    }
    const { after } = await this.serial(s.root, () => this.snapshot(s));
    return this.serial(path, () => this.compiler.render(s.root, after, path));
  }

  fonts(): Promise<Font[]> {
    return this.compiler.fonts(this.projectFonts);
  }

  downloadFont(name: string): Promise<Font[]> {
    return this.serial(join(this.options.dataDir, 'fonts'), async () => {
      this.compiler.requireMutable(name);
      if (!supportsDownload(name)) throw new Error('不支持下载此字体。');
      await downloadFont(this.options.dataDir, name);
      return this.compiler.selectFont(name, 'downloaded', this.projectFonts);
    });
  }

  selectFont(name: string, source: FontSource | 'auto'): Promise<Font[]> {
    return this.serial(join(this.options.dataDir, 'fonts'), () =>
      this.compiler.selectFont(name, source, this.projectFonts),
    );
  }

  importFonts(directory: string): Promise<Font[]> {
    return this.serial(join(this.options.dataDir, 'fonts'), () =>
      this.compiler.importFonts(directory, this.projectFonts),
    );
  }
}
