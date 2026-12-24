import { prepareTimes } from './times';
import { LivePreview } from './live-preview';
import { isDiagram } from './files';
import {
  chooseFonts,
  families,
  isBundled,
  parseFaces,
  preferences,
  savePreferences,
  stageFaces,
  type LocatedFace,
} from './font-sources';
import { verifiedDownload } from './font-download';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, extname, isAbsolute, join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { isSandbox, type Font, type FontSource, type Issue, type Render } from '../common/protocol';
import { absolute, atomicWrite, digest, Entries, inspect, materialize } from './files';

const execute = promisify(execFile);
interface Setup {
  fonts: Font[];
  files: string[];
  fallback: string[];
}

// Typst can report an absolute extended-length Windows path even when its
// working directory is the temporary project. Match only this project's root.
export function diagnostics(stderr: string, work: string): Issue[] {
  const normalize = (path: string) =>
    path
      .replaceAll('\\', '/')
      .replace(/^\/\/\?\/UNC\//i, '//')
      .replace(/^\/\/\?\//, '');
  const base = normalize(work) + '/';
  const windows = /^(?:[a-z]:|\/\/)/i.test(base);
  const issues: Issue[] = [];
  for (const line of stderr.split(/\r?\n/)) {
    const m = /^(.+?):(\d+):\d+: (error|warning): (.+)$/.exec(line);
    if (!m || m[4].includes('unknown font family')) continue;
    const message = m[4]
      .replace(/^unknown variable: (.*)$/, '找不到名称“$1”，请检查拼写。')
      .replace(/^unclosed delimiter$/, '括号没有闭合，请补上对应的右括号。')
      .replace(/^file not found \(searched at (.*)\)$/, '找不到文件 $1，请检查图片或章节路径。')
      .replace(/^expected (.*)$/, '此处需要 $1。');
    const path = normalize(m[1]);
    const inside = windows ? path.toLowerCase().startsWith(base.toLowerCase()) : path.startsWith(base);
    issues.push({
      path: inside ? path.slice(base.length) : path,
      line: Number(m[2]),
      severity: m[3] === 'warning' ? 'warning' : 'error',
      message,
    });
  }
  return issues;
}

export class Compiler {
  private preview?: LivePreview;
  private readonly imported: string;
  private readonly data: string;
  private cache = new Map<string, Promise<Setup>>();
  private library?: Promise<{ stdout: string; stderr: string }>;

  constructor(
    private readonly executable: string,
    data: string,
    private readonly configured?: string,
    private readonly runtime?: string,
  ) {
    this.imported = join(data, 'fonts');
    this.data = data;
  }

  private async run(args: string[], cwd?: string): Promise<{ stdout: string; stderr: string }> {
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (key.startsWith('TYPST_')) delete env[key];
    try {
      return await execute(this.executable, args, {
        env,
        cwd,
        windowsHide: true,
        timeout: 60_000,
        maxBuffer: 8 * 1024 * 1024,
      });
    } catch (error) {
      const failure = error as { stderr?: string; code?: string; killed?: boolean };
      if (failure.code === 'ENOENT') throw new Error('找不到本机排版程序，请重新安装应用。');
      if (failure.killed) throw new Error('排版等待时间过长，请检查最近输入的内容。');
      throw new Error(failure.stderr?.trim() || '排版未完成，请检查论文内容后重试。');
    }
  }

  private async builtins(): Promise<string[]> {
    if (!this.runtime) return [];
    const latin = join(this.runtime, 'fonts');
    const archive = join(this.runtime, 'font-packages', 'times32.exe');
    return prepareTimes(archive, this.data)
      .then((dir) => [dir, latin])
      .catch(() => {
        // Keep the font manager and manual import available even if a local
        // install is damaged. Retry on the next scan.
        return [latin];
      });
  }

  // Typst enumerates installed fonts through the OS. Only references to
  // the selected files are needed, not permanent copies of system fonts.
  initialize() {
    void this.systemFonts().catch(() => {
      // Retry on first use if startup raced the local runtime.
    });
  }

  private systemFonts() {
    if (!this.library) {
      this.library = this.run(['fonts', '--variants']).catch((error) => {
        this.library = undefined;
        throw error;
      });
    }
    return this.library;
  }

  requireMutable(name: string) {
    if (!families.includes(name)) throw new Error('所选字体来源不可用。');
    if (this.runtime && isBundled(name)) throw new Error('内置字体由应用统一提供，不能更改来源或下载。');
  }

  private async discover(project: string, change?: { name: string; source: FontSource | 'auto' }): Promise<Setup> {
    const folders: { directory: string; source: FontSource; name?: string }[] = [];
    const add = async (source: FontSource, directory?: string, name?: string) => {
      if (directory && !directory.includes(delimiter) && (await inspect(directory))?.isDirectory()) {
        folders.push({ source, directory, name });
      }
    };
    for (const folder of await this.builtins()) await add('bundled', folder);
    await add('project', project);
    await add('imported', this.imported);
    await add('imported', this.configured);
    for (const name of families) {
      if (!this.runtime || !isBundled(name))
        await add('downloaded', await verifiedDownload(this.data, name), name);
    }
    const [local, system, prefs] = await Promise.all([
      this.run([
        'fonts',
        '--variants',
        '--ignore-system-fonts',
        ...folders.flatMap((f) => ['--font-path', f.directory]),
      ]),
      this.systemFonts(),
      preferences(this.data),
    ]);
    const faces: LocatedFace[] = parseFaces(system.stdout).map((face) => ({ ...face, source: 'system' }));
    for (const face of parseFaces(local.stdout)) {
      const folder = folders.find(
        (f) => face.path.startsWith(f.directory + sep) && (!f.name || f.name === face.family),
      );
      if (folder) faces.push({ ...face, source: folder.source });
    }
    if (change) {
      const { name, source } = change;
      const item = chooseFonts(faces, prefs, !!this.runtime).fonts.find((f) => f.name === name);
      if (!item || (source !== 'auto' && !item.sources.includes(source)))
        throw new Error('所选字体来源不可用，请重新检测或下载字体。');
      if (source === 'auto') delete prefs[name];
      else prefs[name] = source;
      await savePreferences(this.data, prefs);
    }
    const selected = chooseFonts(faces, prefs, !!this.runtime);
    const fallback = new Set<string>();
    if (selected.fonts.some((f) => !f.available && !f.optional)) {
      // Fallback glyphs are for incomplete drafts only.
      for (const [, file] of system.stdout.matchAll(/^  [├└] (.+)$/gm))
        if (isAbsolute(file)) fallback.add(dirname(file));
    }
    return { ...selected, fallback: [...fallback] };
  }

  async selectFont(name: string, source: FontSource | 'auto', project = ''): Promise<Font[]> {
    this.requireMutable(name);
    const setup = await this.discover(project, { name, source });
    this.cache.clear();
    this.cache.set(project, Promise.resolve(setup));
    return setup.fonts;
  }

  private setup(project = ''): Promise<Setup> {
    const previous = this.cache.get(project);
    if (previous) return previous;
    const work = this.discover(project).catch((error) => {
      this.cache.delete(project);
      throw error;
    });
    this.cache.set(project, work);
    return work;
  }

  async fonts(project?: string): Promise<Font[]> {
    this.cache.clear();
    this.library = undefined;
    return (await this.setup(project)).fonts;
  }

  async importFonts(folder: string, project?: string): Promise<Font[]> {
    const dir = absolute(folder);
    if (dir.includes(delimiter) || !(await inspect(dir))?.isDirectory())
      throw new Error('请选择包含已获授权字体的本地文件夹。');
    const base = await realpath(dir);
    const args = ['fonts', '--variants', '--ignore-system-fonts', '--font-path', dir];
    const faces = parseFaces((await this.run(args)).stdout).filter((f) => !this.runtime || !isBundled(f.family));
    if (!faces.length) throw new Error('文件夹中未找到可导入的论文字体。');
    await mkdir(this.imported, { recursive: true, mode: 0o700 });
    for (const file of new Set(faces.map((face) => face.path))) {
      const local = relative(base, await realpath(file));
      const suffix = extname(file).toLowerCase();
      if (isAbsolute(local) || local.startsWith('..' + sep) || !/^\.(ttf|otf|ttc|otc)$/.test(suffix)) continue;
      if (!(await inspect(file))?.isFile()) continue;
      const bytes = await readFile(file);
      await atomicWrite(join(this.imported, digest(bytes) + suffix), bytes);
    }
    return this.fonts(project);
  }

  async asset(root: string, entries: Entries, path: string): Promise<string> {
    if (!isDiagram(path) || !entries.has(path)) throw new Error('图片路径无效。');
    const { files } = await this.setup(join(root, '.zufe', 'fonts'));
    const temp = await mkdtemp(join(tmpdir(), 'zufe-diagram-'));
    const work = join(temp, 'project');
    try {
      // Compile the real vector source separately. Keep the project and its
      // original figure untouched, and never expose absolute paths to Typst.
      const copy = new Map(entries);
      copy.set(
        'index.typ',
        Buffer.from('#set page(width: auto, height: auto, margin: 4pt)\n#include ' + JSON.stringify(path)),
      );
      await materialize(work, copy);
      await stageFaces(join(temp, 'fonts'), files);
      await this.run(
        [
          'compile',
          '--root',
          work,
          '--font-path',
          join(temp, 'fonts'),
          '--ignore-system-fonts',
          '--pages',
          '1',
          '--ppi',
          '110',
          'index.typ',
          'preview.png',
        ],
        work,
      );
      return 'data:image/png;base64,' + (await readFile(join(work, 'preview.png'), 'base64'));
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }

  disposePreview(onlyRoot?: string) {
    this.preview?.dispose(onlyRoot);
  }

  async render(root: string, entries: Entries, destination?: string, incremental = false): Promise<Render> {
    const project = isSandbox(root) ? '' : join(root, '.zufe', 'fonts');
    if (destination) this.cache.delete(project);
    const setup = await this.setup(project);
    const { fonts, files, fallback } = setup;
    const issues: Issue[] = [];
    if (fonts.some((f) => f.bundled && !f.available && !f.optional)) {
      return { issues: [{ severity: 'error', message: '内置字体不完整，请重新安装应用。' }] };
    }
    const missing = fonts.filter((f) => !f.available && !f.optional).map((f) => f.name);
    if (missing.length) {
      const message =
        '缺少 ' +
        missing.join('、') +
        '。预览可能与学校要求不同。请在「设置 → 论文字体」下载或导入缺少的字体后再导出。';
      issues.push({ severity: destination ? 'error' : 'warning', message });
      if (destination) return { issues };
    }
    if (incremental && this.runtime && !destination) {
      const exe = join(
        this.runtime,
        'tinymist',
        'out',
        process.platform === 'win32' ? 'tinymist.exe' : 'tinymist',
      );
      this.preview ??= new LivePreview(exe);
      try {
        const pdf = await this.preview.render(root, setup, entries);
        return { pdf: pdf.toString('base64'), issues };
      } catch {
        // Typst CLI also provides source positions when an edit cannot compile.
      }
    }
    // Windows TEMP may contain an 8.3 alias (e.g. RUNNER~1), while Typst
    // returns the long path in diagnostics. Use the same root for both.
    const temp = await mkdtemp(join(await realpath(tmpdir()), 'zufe-'));
    const work = join(temp, 'project');
    const directory = join(temp, 'fonts');
    try {
      await stageFaces(directory, files);
      await materialize(work, entries);
      const args = [
        '--ignore-system-fonts',
        '--font-path',
        directory,
        ...fallback.flatMap((path) => ['--font-path', path]),
      ];
      const options = ['--root', work, '--creation-timestamp', '0', '--diagnostic-format', 'short', ...args];
      let separate = false;
      if (destination) {
        const { stdout } = await this.run(
          [
            'eval',
            ...options,
            '--input',
            'zufe-output=plan',
            '--in',
            'index.typ',
            'query(<zufe-review-plan>).first().value',
          ],
          work,
        );
        const plan = JSON.parse(stdout);
        if (!['none', 'append', 'separate'].includes(plan.mode) || typeof plan.key !== 'string') {
          throw new Error('无法确认评阅表设置，请检查论文文件夹中的排版文件是否完整。');
        }
        separate = plan.mode === 'separate' || (plan.anonymous && plan.mode === 'append');
        options.push('--input', 'zufe-export-key=' + plan.key);
      }
      const compile = async (file: string, extra: string[] = []) => {
        const result = await this.run(['compile', ...options, ...extra, 'index.typ', file], work);
        issues.push(...diagnostics(result.stderr, work));
        return readFile(join(work, file));
      };
      const pdf = await compile('thesis.pdf');
      if (!destination) return { pdf: pdf.toString('base64'), issues };
      const review = separate ? await compile('review.pdf', ['--input', 'zufe-output=review']) : undefined;
      const reviewPath = await savePdf(destination, pdf, review);
      return { pdf: pdf.toString('base64'), issues, reviewPath };
    } catch (error) {
      const message = (error as Error).message;
      const located = diagnostics(message, work);
      issues.push(...located);
      if (!located.some((i) => i.severity === 'error')) issues.push({ severity: 'error', message });
      return { issues };
    } finally {
      await rm(temp, { recursive: true, force: true });
    }
  }
}

// Same provenance marker as ZUFE-Thesis-Typst/.zufe/compile.py. An annotated
// or foreign review sheet is never silently replaced by a fresh one.
const marker = /\n% ZUFE-Thesis-Typst review ([0-9a-f]{64})(?=\nstartxref\s+\d+\s+%%EOF\s*$)/;
function stamped(pdf: Buffer): Buffer {
  const pos = pdf.toString('latin1').search(/\nstartxref\s+\d+\s+%%EOF\s*$/);
  if (pos < 0) throw new Error('评阅表不完整，请重新导出。');
  return Buffer.concat([
    pdf.subarray(0, pos),
    Buffer.from('\n% ZUFE-Thesis-Typst review ' + digest(pdf)),
    pdf.subarray(pos),
  ]);
}

async function ownReview(path: string): Promise<boolean> {
  if (!(await inspect(path))?.isFile()) return false;
  const pdf = await readFile(path);
  const m = marker.exec(pdf.toString('latin1'));
  return !!m && digest(Buffer.concat([pdf.subarray(0, m.index), pdf.subarray(m.index + m[0].length)])) === m[1];
}

async function savePdf(path: string, pdf: Buffer, review?: Buffer): Promise<string | undefined> {
  const sheet = path.slice(0, -4) + '-review.pdf';
  const owned = await ownReview(sheet);
  if (review && !owned && (await inspect(sheet))) {
    throw new Error('已有同名评阅表，可能含有批注。请换一个文件名再导出。');
  }
  const scratch = await mkdtemp(join(dirname(path), '.zufe-export-'));
  const backup = join(scratch, 'previous.pdf');
  let moved = false,
    replaced = false;
  try {
    if (owned) {
      await rename(sheet, backup);
      moved = true;
    }
    if (review) {
      await atomicWrite(sheet, stamped(review));
      replaced = true;
    }
    await atomicWrite(path, pdf);
    return review ? sheet : undefined;
  } catch (error) {
    if (moved) await rename(backup, sheet);
    else if (replaced) await rm(sheet, { force: true });
    throw error;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
