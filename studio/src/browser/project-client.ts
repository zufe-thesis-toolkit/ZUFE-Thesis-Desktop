import { PROJECT_NOT_OPEN, type Project, type ThesisService } from '../common/protocol';

type Session = { root: string; disconnected?: boolean; reopening?: Promise<void> };

// A mounted editor outlives its Theia RPC channel. Only a successful open or
// create authorizes recovery of that window's project on a replacement service.
export function projectClient(remote: ThesisService, onConnect: (handler: () => void) => void): ThesisService {
  let active: Session | undefined;
  onConnect(() => {
    if (active) active.disconnected = true;
  });

  async function remember(request: Promise<Project>) {
    const project = await request;
    active = { root: project.root };
    return project;
  }

  async function resume(session: Session) {
    // Never adopt the returned draft or revision. Pending writes must still
    // pass the disk conflict check using the original revision.
    session.reopening ??= remote
      .open(session.root)
      .then(() => {
        session.disconnected = false;
      })
      .finally(() => {
        session.reopening = undefined;
      });
    await session.reopening;
    if (active !== session) throw new Error('论文已切换，已取消原来的操作。');
  }

  async function run<T>(root: string | undefined, request: () => Promise<T>, retryable = false): Promise<T> {
    const session = active;
    if (!session || session.root !== root) return request();
    // Theia queues calls until a new channel is ready. Only reads, draft
    // replacement and writes with a receipt may be replayed after dispatch.
    for (let attempt = 0; attempt < 2; attempt++) {
      let dispatched = false;
      try {
        if (session.disconnected || session.reopening) await resume(session);
        dispatched = true;
        return await request();
      } catch (error) {
        if (!(error instanceof Error) || active !== session) throw error;
        const message = error.message.replace(/^(?:Error: )+/, '');
        if (message !== 'reconnecting channel' && message !== PROJECT_NOT_OPEN) throw error;
        session.disconnected = true;
        if (message === 'reconnecting channel' && dispatched && !retryable)
          throw new Error('连接已中断，请检查操作结果后重试。');
      }
    }
    throw new Error('暂时无法连接到论文。请保留当前窗口，稍后重试。');
  }

  return {
    checkOpen: (root) => remote.checkOpen(root),
    open: (root) => remember(remote.open(root)),
    create: (...args) => remember(remote.create(...args)),
    save: (s, id = crypto.randomUUID()) => run(s.root, () => remote.save(s, id), true),
    saveInfo: (root, rev, info, draft, id = crypto.randomUUID()) =>
      run(root, () => remote.saveInfo(root, rev, info, draft, id), true),
    draft: (...args) => run(args[0], () => remote.draft(...args), true),
    render: (s) => run(s.root, () => remote.render(s), true),
    releaseSandbox: (root) => remote.releaseSandbox(root),
    exportPdf: (s, path) => run(s.root, () => remote.exportPdf(s, path)),
    asset: (root, path) => run(root, () => remote.asset(root, path), true),
    // An exercise uses application fonts only. It must not reopen a
    // disconnected paper to query that paper's private font directory.
    fonts: (sandbox) => run(sandbox ? undefined : active?.root, () => remote.fonts(sandbox), true),
    downloadFont: (name, sandbox) =>
      run(sandbox ? undefined : active?.root, () => remote.downloadFont(name, sandbox)),
    selectFont: (name, source, sandbox) =>
      run(sandbox ? undefined : active?.root, () => remote.selectFont(name, source, sandbox)),
    importFonts: (path, sandbox) =>
      run(sandbox ? undefined : active?.root, () => remote.importFonts(path, sandbox)),
  };
}
