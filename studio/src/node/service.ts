import { mkdir, readFile, realpath, rm } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import type {
  Draft,
  Files,
  Info,
  Font,
  FontSource,
  GitChanges,
  GitReview,
  GitSnapshot,
  Project,
  Render,
  Snapshot,
  ThesisService,
  Version,
} from '../common/protocol';
import { entrance, practiceImage } from '../common/practice';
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
import { LocalHistory } from './history';
import { downloadFont, supportsDownload } from './font-download';
import { TemplateStore } from './template-store';

export interface ServiceOptions {
  template: string;
  typst: string;
  git: string;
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
    if (!active) throw new Error('请先打开论文。');
    return active;
  }

  private archive(root: string, rev: string): string {
    return join(this.options.dataDir, 'drafts', digest(root + '\0' + rev) + '.json');
  }

  private async project(root: string, entries: Entries): Promise<Project> {
    const project: Project = {
      root,
      ...describe(entries),
      git: await new LocalHistory(this.options.git, root).enabled(),
    };
    const draft = this.archive(root, project.revision);
    if ((await inspect(draft))?.isFile()) project.draft = JSON.parse(await readFile(draft, 'utf8'));
    this.sessions.set(root, project.revision);
    this.projectFonts = join(root, '.zufe', 'fonts');
    return project;
  }

  async open(path: string): Promise<Project> {
    const root = absolute(path);
    return this.serial(root, async () => this.project(root, await scan(root)));
  }

  async create(path: string, files: Files, git: boolean, practice = false): Promise<Project> {
    const root = absolute(path);
    return this.serial(root, async () => {
      const entries = compose(await this.templates.entries(), { files, assets: [] });
      if (practice) entries.set('assets/' + practiceImage + '.svg', Buffer.from(entrance));
      await newFolder(root, entries);
      if (git) await new LocalHistory(this.options.git, root).enable();
      return this.project(root, entries);
    });
  }

  private async snapshot(s: Snapshot): Promise<{ before: Entries; after: Entries }> {
    if (this.session(s.root) !== s.revision) throw conflict();
    const before = await scan(s.root);
    if (revision(before) !== s.revision) throw conflict();
    return { before, after: compose(before, s) };
  }

  async save(s: Snapshot): Promise<Project> {
    return this.serial(s.root, async () => {
      const { before, after } = await this.snapshot(s);
      await new LocalHistory(this.options.git, s.root).remember(this.options.dataDir, before, after);
      await publish(s.root, before, after);
      await rm(this.archive(s.root, s.revision), { force: true });
      return this.project(s.root, after);
    });
  }

  // Save only metadata against the last disk revision. A half-written chapter,
  // unsaved deletion or newly imported image must never ride along with it.
  async saveInfo(root: string, rev: string, info: Info, draft: Draft | null): Promise<Project> {
    return this.serial(root, async () => {
      if (this.session(root) !== rev) throw conflict();
      const before = await scan(root);
      const saved = describe(before);
      if (saved.revision !== rev) throw conflict();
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
      return this.project(root, after);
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

  private git<T>(root: string, task: (repo: LocalHistory) => Promise<T>): Promise<T> {
    return this.serial(root, async () => {
      this.session(root);
      return task(new LocalHistory(this.options.git, root));
    });
  }

  enableGit(root: string): Promise<void> {
    return this.git(root, (repo) => repo.enable());
  }

  history(root: string): Promise<Version[]> {
    return this.git(root, (repo) => repo.history());
  }

  changes(root: string): Promise<GitChanges> {
    return this.git(root, (repo) => repo.changes());
  }

  reviewChanges(s: GitSnapshot): Promise<GitReview> {
    return this.git(s.root, async (repo) => {
      const { before, after } = await this.snapshot(s);
      return (await repo.review(this.options.dataDir, s, before, after)).result;
    });
  }

  undoChange(s: GitSnapshot, token: string, path: string, hunk?: number): Promise<Snapshot> {
    return this.git(s.root, async (repo) => {
      const { before, after } = await this.snapshot(s);
      const current = await repo.review(this.options.dataDir, s, before, after);
      if (revision(await scan(s.root)) !== s.revision) throw conflict();
      return current.undo(token, path, hunk);
    });
  }

  diff(root: string, hash?: string): Promise<string> {
    return this.git(root, (repo) => repo.diff(hash));
  }

  commit(root: string, message: string): Promise<void> {
    return this.git(root, async (repo) => {
      if (revision(await scan(root)) !== this.session(root)) throw conflict();
      await repo.commit(message);
    });
  }

  restore(root: string, hash: string, destination: string): Promise<void> {
    return this.git(root, async (repo) => {
      const path = absolute(destination);
      const local = await destinationPath(root, path);
      if (!local.startsWith('..' + sep) && !isAbsolute(local)) {
        throw new Error('请将恢复的副本放在原论文文件夹之外。');
      }
      return repo.restore(hash, path);
    });
  }
}
