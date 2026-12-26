import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createMessageConnection, StreamMessageReader, StreamMessageWriter } from 'vscode-jsonrpc/node';
import { materialize, type Entries } from './files';
import { stageFaces } from './font-sources';

type Live = Awaited<ReturnType<typeof start>>;
type Setup = { files: string[]; fallback: string[] };

// Keep a private workspace. Only text edits travel through LSP. A different
// asset, font selection or chapter layout starts a fresh compiler instead.
async function start(executable: string, root: string, setup: Setup, entries: Entries) {
  const temp = await mkdtemp(join(tmpdir(), 'zufe-preview-'));
  const work = join(temp, 'src'),
    fonts = join(temp, 'fonts');
  const file = join(work, 'index.typ');
  try {
    await materialize(work, entries);
    await stageFaces(fonts, setup.files);
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (key.startsWith('TYPST_')) delete env[key];
    const proc = spawn(executable, ['lsp'], {
      cwd: work,
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    const reader = new StreamMessageReader(proc.stdout);
    // A compiler can exit midway through a notification. The JSON-RPC
    // partial-message timer otherwise reschedules forever after dispose().
    // The render deadline below already bounds the entire request.
    reader.partialMessageTimeout = 0;
    const rpc = createMessageConnection(reader, new StreamMessageWriter(proc.stdin));
    let stopped = false;
    const finish = () => {
      proc.kill();
      rmSync(temp, { recursive: true, force: true, maxRetries: 2 });
    };
    const stop = () => {
      if (stopped) return;
      stopped = true;
      process.off('exit', finish);
      rpc.dispose();
      proc.kill();
      void rm(temp, { recursive: true, force: true, maxRetries: 4 }).catch(() => {});
    };
    process.once('exit', finish);
    proc.once('error', stop);
    proc.once('exit', stop);
    proc.stdin.on('error', stop);
    rpc.listen();
    let version = 0;
    const open = new Set<string>();
    const send = async (path: string, bytes: Buffer) => {
      const textDocument = { uri: pathToFileURL(join(work, path)).href, version: ++version };
      const text = bytes.toString('utf8');
      if (!open.has(path)) {
        open.add(path);
        await rpc.sendNotification('textDocument/didOpen', {
          textDocument: { ...textDocument, languageId: 'typst', text },
        });
      } else await rpc.sendNotification('textDocument/didChange', { textDocument, contentChanges: [{ text }] });
    };
    let last: Buffer | undefined;
    async function compile(next: Entries) {
      if (!version) {
        await rpc.sendRequest('initialize', {
          processId: process.pid,
          rootUri: pathToFileURL(work).href,
          capabilities: {},
          initializationOptions: {
            rootPath: work,
            fontPaths: [fonts, ...setup.fallback],
            systemFonts: false,
            exportPdf: 'never',
            typstExtraArgs: ['--creation-timestamp', '0'],
          },
        });
        await rpc.sendNotification('initialized', {});
        await send('index.typ', entries.get('index.typ')!);
        await rpc.sendRequest('workspace/executeCommand', { command: 'tinymist.pinMain', arguments: [file] });
      }
      let changed = false;
      for (const [path, bytes] of next) {
        if (entries.get(path)?.equals(bytes)) continue;
        changed = true;
        await send(path, bytes);
      }
      if (!changed && last) return last;
      const result = await rpc.sendRequest<{ path: string }>('workspace/executeCommand', {
        command: 'tinymist.exportPdf',
        arguments: [file, {}],
      });
      if (!result?.path || resolve(result.path) !== join(work, 'index.pdf')) throw new Error('预览输出不可用。');
      const bytes = await readFile(result.path);
      if (!bytes.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw new Error('预览文件不完整。');
      entries = next;
      last = bytes;
      return bytes;
    }
    return {
      root,
      stop,
      compile,
      matches: (project: string, selection: Setup, next: Entries) => {
        if (stopped || root !== project || selection !== setup || entries.size !== next.size) return false;
        for (const [path, bytes] of next) {
          const before = entries.get(path);
          if (!before || (path !== 'index.typ' && !/^article\/.+\.typ$/.test(path) && !before.equals(bytes)))
            return false;
        }
        return true;
      },
    };
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
}

export class LivePreview {
  private live?: Live;
  private idle?: NodeJS.Timeout;
  private tail: Promise<unknown> = Promise.resolve();
  constructor(private executable: string) {}
  dispose(onlyRoot?: string) {
    if (onlyRoot !== undefined && this.live?.root !== onlyRoot) return;
    clearTimeout(this.idle);
    this.live?.stop();
    this.live = undefined;
  }
  render(root: string, setup: Setup, entries: Entries) {
    const work = async () => {
      clearTimeout(this.idle);
      if (!this.live?.matches(root, setup, entries)) {
        this.dispose();
        this.live = await start(this.executable, root, setup, entries);
      }
      const live = this.live;
      const timeout = setTimeout(() => live.stop(), 15000);
      try {
        const pdf = await live.compile(entries);
        this.idle = setTimeout(() => this.dispose(), 90_000);
        this.idle.unref();
        return pdf;
      } catch (error) {
        this.dispose();
        throw error;
      } finally {
        clearTimeout(timeout);
      }
    };
    const result = this.tail.then(work, work);
    this.tail = result.then(
      () => {},
      () => {},
    );
    return result;
  }
}
