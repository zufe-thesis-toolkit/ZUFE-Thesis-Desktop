import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { GitChanges, GitSnapshot, Version } from '../common/protocol';
import { describe, digest, Entries, inspect, isSource, managed, newFolder, scan } from './files';
import { Checkpoints, review, type Basis } from './undo';

const execute = promisify(execFile);
const objectId = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const names = (text: string): string[] => text.split('\0').filter(managed);
const diffOptions = [
  '--no-renames',
  '--no-ext-diff',
  '--no-textconv',
  '--no-color',
  '--src-prefix=a/',
  '--dst-prefix=b/',
];
// Git for Windows understands /dev/null, but rejects Node's Win32 device path.
const settings = [
  'core.hooksPath=/dev/null',
  'core.fsmonitor=false',
  'core.quotePath=false',
  'protocol.allow=never',
  'commit.gpgSign=false',
  'log.showSignature=false',
  'submodule.recurse=false',
  'maintenance.auto=false',
];

/** Local CLI only. The temporary index lets a diff include new chapters and
 * images without staging anything or committing unrelated changes. */
export class LocalHistory {
  private readonly env: NodeJS.ProcessEnv;
  constructor(
    private readonly git: string,
    private readonly root: string,
  ) {
    this.env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
    Object.assign(this.env, {
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_TERMINAL_PROMPT: '0',
      GIT_LITERAL_PATHSPECS: '1',
      GIT_NO_LAZY_FETCH: '1',
      GIT_DIR: join(root, '.git'),
      GIT_WORK_TREE: root,
    });
  }

  private async run(args: string[], index?: string, optional = false): Promise<Buffer> {
    const env = index ? { ...this.env, GIT_INDEX_FILE: index } : this.env;
    try {
      const flags = settings.flatMap((setting) => ['-c', setting]);
      const result = await execute(this.git, ['--no-pager', '--no-replace-objects', ...flags, ...args], {
        cwd: this.root,
        env,
        timeout: 30_000,
        windowsHide: true,
        encoding: 'buffer',
        maxBuffer: 64 * 1024 * 1024,
      });
      return result.stdout;
    } catch (error) {
      const failure = error as { code?: string | number; stderr?: Buffer };
      if (optional && failure.code === 1) return Buffer.alloc(0);
      if (failure.code === 'ENOENT') throw new Error('未找到本地版本管理程序。');
      throw new Error('本地版本操作失败。' + (failure.stderr?.toString('utf8').trim() || '请检查磁盘权限。'));
    }
  }

  private async text(args: string[], index?: string): Promise<string> {
    return (await this.run(args, index)).toString('utf8');
  }

  async enabled(): Promise<boolean> {
    const dir = join(this.root, '.git');
    return !!(await inspect(dir))?.isDirectory() && !!(await inspect(join(dir, 'HEAD')))?.isFile();
  }

  async enable(): Promise<void> {
    if (await this.enabled()) return;
    if (await inspect(join(this.root, '.git'))) throw new Error('此文件夹已有其他版本配置，未进行修改。');
    await this.run(['init', '--template=', '--initial-branch=main', '--quiet']);
  }

  private async check(): Promise<void> {
    if (!(await this.enabled())) throw new Error('请先开启本地版本记录。');
    // Do not run filters, external programs or inherited settings supplied
    // in a thesis received from someone else.
    const config = join(this.root, '.git', 'config');
    if (!(await inspect(config))?.isFile()) throw new Error('此论文的本地版本配置不可用。');
    const keys = await this.text(['config', '--file', config, '--no-includes', '--name-only', '--list']);
    if (
      /^(?:filter\.|include(if)?\.|extensions\.worktreeconfig|core\.worktree|core\.sshcommand|diff\..*\.(?:command|textconv))/im.test(
        keys,
      )
    ) {
      throw new Error('此论文使用了外部版本管理配置，请在普通本地仓库中操作。');
    }
  }

  private async head(): Promise<string> {
    return (await this.run(['rev-parse', '--quiet', '--verify', 'HEAD'], undefined, true)).toString().trim();
  }

  async remember(data: string, before: Entries, after: Entries) {
    let head = '';
    if (await this.enabled()) {
      try {
        await this.check();
        head = await this.head();
      } catch {
        // An unsupported external Git configuration must not block saving.
        return;
      }
    }
    await new Checkpoints(data, this.root).remember(head, before, after);
  }

  private async state() {
    if (!(await this.enabled())) return { git: false, head: '', staged: [], stamp: '' };
    await this.check();
    if (await inspect(join(this.root, '.git', 'index.lock')))
      throw new Error('其他工具正在处理版本，请稍后重试。');
    const [head, branch, index, staged] = await Promise.all([
      this.head(),
      this.run(['symbolic-ref', '--quiet', 'HEAD'], undefined, true),
      this.run(['ls-files', '--stage', '-z']),
      this.text(['diff', '--cached', '--name-only', '-z', ...diffOptions]),
    ]);
    return { git: true, head, staged: names(staged), stamp: digest(head + '\0' + branch + '\0' + digest(index)) };
  }

  async review(data: string, snapshot: GitSnapshot, disk: Entries, draft: Entries) {
    const state = await this.state();
    const saved = describe(disk).files;
    const checkpoint = await new Checkpoints(data, this.root).read(state.head, saved);
    const basis: Basis = { ...state, files: {}, auxiliary: '', canCommit: false };
    if (state.git && !state.head) {
      // The first commit will include the whole thesis. The reader only needs
      // the changes since creation, without all the bundled template files.
      basis.canCommit = true;
    } else if (state.git) {
      // Only saved resources go through Git. Compare unsaved Typst sources
      // entirely in memory so they never enter the repository's object store.
      const working = await this.working();
      basis.canCommit = !!working.trim();
      const changed = new Set<string>();
      for (const block of working.split(/^diff --git /m)) {
        if (!block) continue;
        const path = block.split('\n', 1)[0].match(/^a\/(.+) b\/\1$/)?.[1];
        if (!path || !managed(path)) continue;
        if (isSource(path)) changed.add(path);
        else basis.auxiliary += 'diff --git ' + block;
      }
      const tree = await this.text(['ls-tree', '-rz', state.head]);
      for (const line of tree.split('\0')) {
        const file = /^100(?:644|755) blob ([0-9a-f]+)\t(.+)$/.exec(line);
        if (!file || !objectId.test(file[1]) || !isSource(file[2])) continue;
        const path = file[2];
        basis.files[path] =
          !changed.has(path) && path in saved ? saved[path] : await this.text(['cat-file', 'blob', file[1]]);
      }
    }
    if ((await this.state()).stamp !== state.stamp) throw new Error('版本记录已变化，请重新查看。');
    return review(snapshot, disk, draft, basis, checkpoint);
  }

  async changes(): Promise<GitChanges> {
    if (!(await this.enabled())) return { head: '', branch: '', added: [], modified: [] };
    await this.check();
    const [head, branch, status] = await Promise.all([
      this.head(),
      this.run(['symbolic-ref', '--quiet', '--short', 'HEAD'], undefined, true),
      this.text([
        '--no-optional-locks',
        'status',
        '--porcelain=v1',
        '-z',
        '--untracked-files=all',
        '--no-renames',
      ]),
    ]);
    const added: string[] = [],
      modified: string[] = [];
    for (const item of status.split('\0')) {
      const path = item.slice(3);
      if (!managed(path)) continue;
      if (item.startsWith('??') || item[0] === 'A') added.push(path);
      else modified.push(path);
    }
    return { head, branch: branch.toString().trim(), added, modified };
  }

  // Read just the identity used by other Git clients. Keep external filters,
  // includes and hooks disabled for all commands run on the manuscript.
  private async identity(key: 'name' | 'email', fallback: string) {
    const env = { ...this.env };
    delete env.GIT_CONFIG_GLOBAL;
    const value = await execute(this.git, ['config', '--no-includes', '--get', 'user.' + key], {
      cwd: this.root,
      env,
      windowsHide: true,
      timeout: 5000,
      encoding: 'utf8',
    })
      .then((r) => r.stdout.trim())
      .catch(() => '');
    return 'user.' + key + '=' + (value || fallback);
  }

  async history(): Promise<Version[]> {
    await this.check();
    if (!(await this.head())) return [];
    const log = await this.text(['log', '--format=%H%x00%aI%x00%s', '-z', 'HEAD']);
    const parts = log.split('\0');
    const versions: Version[] = [];
    for (let i = 0; i + 2 < parts.length; i += 3) {
      versions.push({ hash: parts[i], date: parts[i + 1], message: parts[i + 2] });
    }
    return versions;
  }

  private async version(hash: string): Promise<void> {
    if (!objectId.test(hash) || !(await this.history()).some((v) => v.hash === hash)) {
      throw new Error('找不到所选的论文版本。');
    }
  }

  private async working(message?: string): Promise<string> {
    await this.check();
    const before = await this.head();
    const work = await mkdtemp(join(tmpdir(), 'zufe-version-'));
    const index = join(work, 'index');
    try {
      await this.run(['read-tree', before || '--empty'], index);
      const paths = new Set([
        ...names(await this.text(['ls-files', '-z'], index)),
        ...(await scan(this.root)).keys(),
      ]);
      const selection = join(work, 'files');
      await writeFile(selection, [...paths].join('\0') + '\0');
      const pathspec = ['--pathspec-from-file=' + selection, '--pathspec-file-nul'];
      await this.run(['add', '--all', '--force', ...pathspec], index);
      const diff = await this.text(['diff', '--cached', ...diffOptions], index);
      if (message === undefined) return diff;
      if (!diff) throw new Error('没有需要记录的新改动。');
      for (const marker of [
        'index.lock',
        'MERGE_HEAD',
        'CHERRY_PICK_HEAD',
        'REVERT_HEAD',
        'rebase-apply',
        'rebase-merge',
        'sequencer',
      ]) {
        if (await inspect(join(this.root, '.git', marker)))
          throw new Error('其他工具正在处理版本，请等它完成后再试。');
      }
      const staged = names(await this.text(['diff', '--cached', '--name-only', '-z', ...diffOptions]));
      if (staged.length) {
        // Compare the two indexes, including a staged deletion whose file
        // has since been recreated and is now untracked in the real index.
        const tree = (await this.text(['write-tree'], index)).trim();
        const pending = new Set(
          names(await this.text(['diff', '--cached', '--name-only', '-z', ...diffOptions, tree])),
        );
        if (
          staged.some((path) => pending.has(path) || !paths.has(path)) ||
          (await this.text(['ls-files', '-u'])).length
        )
          throw new Error('论文有部分暂存或冲突的改动，请先在其他 Git 工具中完成处理。');
      }
      if (before !== (await this.head())) throw new Error('版本记录已改变，请刷新后重试。');
      const [name, email] = await Promise.all([
        this.identity('name', 'ZUFE Thesis Desktop'),
        this.identity('email', 'thesis@localhost'),
      ]);
      await this.run(
        ['-c', name, '-c', email, 'commit', '--quiet', '--no-verify', '--no-gpg-sign', '-m', message],
        index,
      );
      await this.run(['reset', '--quiet', ...pathspec, 'HEAD']);
      return '';
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  }

  async diff(hash?: string): Promise<string> {
    if (!hash) return this.working();
    await this.version(hash);
    const args = ['diff-tree', '--root', '--no-commit-id', '-r', ...diffOptions];
    const paths = names(await this.text([...args, '--name-only', '-z', hash]));
    return paths.length ? this.text([...args, '-p', hash, '--', ...paths]) : '';
  }

  async commit(message: string): Promise<void> {
    if (!message.trim()) throw new Error('请填写本次修改说明。');
    await this.working(message.trim());
  }

  async restore(hash: string, destination: string): Promise<void> {
    await this.version(hash);
    const files: Entries = new Map();
    const tree = await this.text(['ls-tree', '-rz', hash]);
    for (const item of tree.split('\0')) {
      const m = /^100(?:644|755) blob ([0-9a-f]+)\t(.+)$/.exec(item);
      if (m && objectId.test(m[1]) && managed(m[2])) {
        files.set(m[2], await this.run(['cat-file', 'blob', m[1]]));
      }
    }
    if (!files.has('index.typ') || !files.has('.zufe/lib.typ')) throw new Error('此版本没有完整的论文模板。');
    await newFolder(destination, files);
  }
}
