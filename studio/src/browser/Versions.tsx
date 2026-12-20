import * as React from 'react';
import {
  Copy,
  GitCommitHorizontal,
  History,
  PencilLine,
  ChevronRight,
  FileText,
  GitBranch,
  CircleAlert,
} from 'lucide-react';
import type { Chapter, Dialogs, Project, ThesisService, Version, GitChanges } from '../common/protocol';
import { compare, type Change, type Side } from '../common/changes';
import { Empty, errorText, Modal } from './ui';
import '../../src/browser/versions.css';

const empty: GitChanges = { added: [], modified: [], head: '', branch: '' };
export function useVersions(service: ThesisService, project: Project | undefined, visible: boolean) {
  const [status, set] = React.useState(empty);
  const [epoch, reload] = React.useReducer((n) => n + 1, 0);
  React.useEffect(() => {
    if (!project) {
      set(empty);
      return;
    }
    let closed = false,
      running = false;
    const check = async () => {
      if (closed || running || document.hidden) return;
      running = true;
      try {
        const value = await service.changes(project.root);
        if (!closed) set((previous) => (JSON.stringify(previous) === JSON.stringify(value) ? previous : value));
      } catch {
        if (!closed) set(empty);
      } finally {
        running = false;
      }
    };
    void check();
    window.addEventListener('focus', check);
    const timer = window.setInterval(check, visible ? 3500 : 10000);
    return () => {
      closed = true;
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
    };
  }, [service, project, visible, epoch]);
  return {
    status,
    reload,
    pending:
      !!project &&
      ((!project.git && !status.branch && !status.head) || !!(status.added.length + status.modified.length)),
  };
}

function Cell({ side, kind }: { side?: Side; kind: string }) {
  return (
    <div className="zt-diff-side" data-kind={side ? kind : 'blank'}>
      <span className="zt-gutter">{side?.line}</span>
      <span aria-hidden>{side ? (kind === 'remove' ? '−' : kind === 'add' ? '+' : '') : ''}</span>
      <code>{side?.text}</code>
    </div>
  );
}

const documentPath = /^(article\/|assets\/|index\.typ$|references\.bib$)/;
function ChangedFile({ file, chapters, expanded }: { file: Change; chapters: Chapter[]; expanded: boolean }) {
  const [open, toggle] = React.useState(expanded);
  const { path, added, removed, rows, kind } = file;
  const title =
    path === 'index.typ'
      ? '论文属性与结构'
      : path === 'references.bib'
        ? '参考文献'
        : chapters
            .filter((c) => c.path === path)
            .map((c) => c.title)
            .join('、');
  return (
    <div className="zt-change-file">
      <button className="zt-file-summary" aria-expanded={open} onClick={() => toggle(!open)} title={path}>
        <ChevronRight size={14} />
        <FileText size={14} />
        <strong className="zt-truncate">{path}</strong>
        {title && <small className="zt-truncate">{title}</small>}
        <span className="zt-spacer" />
        <small data-status={kind}>{{ added: '新增', modified: '修改', deleted: '删除' }[kind]}</small>
        {!!added && <span className="zt-plus">+{added}</span>}
        {!!removed && <span className="zt-minus">−{removed}</span>}
      </button>
      {open &&
        (file.binary || !rows.length ? (
          <p>{file.binary ? '二进制文件，无法逐行对比' : '文件属性已更改，暂无文本差异。'}</p>
        ) : (
          <div className="zt-file-diff">
            <div className="zt-diff-pair zt-diff-heading">
              <span>修改前</span>
              <span>修改后</span>
            </div>
            {rows.map((row, i) =>
              row.separator ? (
                <div key={i} className="zt-hunk">
                  {row.separator}
                </div>
              ) : (
                <div key={i} className="zt-diff-pair">
                  <Cell side={row.before} kind={row.context ? 'same' : 'remove'} />
                  <Cell side={row.after} kind={row.context ? 'same' : 'add'} />
                </div>
              ),
            )}
          </div>
        ))}
    </div>
  );
}

function Comparison({ diff, chapters }: { diff: string; chapters: Chapter[] }) {
  const changes = React.useMemo(() => compare(diff), [diff]);
  const content = changes.filter((f) => documentPath.test(f.path));
  const template = changes.filter((f) => !documentPath.test(f.path));
  return (
    <div className="zt-scroll zt-comparison">
      {content.map((file, i) => (
        <ChangedFile file={file} chapters={chapters} key={file.path} expanded={i === 0} />
      ))}
      {!!template.length && (
        <details className="zt-template-changes">
          <summary>模板与排版文件 · {template.length}</summary>
          {template.map((file) => (
            <ChangedFile file={file} chapters={chapters} key={file.path} expanded={false} />
          ))}
        </details>
      )}
    </div>
  );
}

export function Versions({
  service,
  dialogs,
  project,
  dirty,
  enabled,
  close,
  chapters,
  status,
  pending,
  refresh,
}: {
  service: ThesisService;
  dialogs: Dialogs;
  project: Project;
  status: GitChanges;
  pending: boolean;
  refresh: () => void;
  dirty: boolean;
  chapters: Chapter[];
  enabled: () => void;
  close: () => void;
}) {
  const { root } = project;
  const git = project.git || !!(status.branch || status.head);
  const [history, setHistory] = React.useState<Version[]>([]);
  const [selected, select] = React.useState<Version>();
  const [diff, setDiff] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [result, show] = React.useState('');
  const [error, report] = React.useState('');
  const [revision, reload] = React.useReducer((n) => n + 1, 0);

  React.useEffect(() => {
    if (!git) return;
    let ignore = false;
    setLoading(true);
    report('');
    setDiff('');
    Promise.all([service.history(root), service.diff(root, selected?.hash)])
      .then(([list, changes]) => {
        if (!ignore) {
          setHistory(list);
          setDiff(changes);
        }
      })
      .catch((err) => {
        if (!ignore) report(errorText(err));
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [git, revision, service, root, selected, status]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    report('');
    show('');
    try {
      await action();
    } catch (err) {
      report(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="本地版本记录" wide={git} onClose={close} busy={busy}>
      {!git ? (
        <div className="zt-modal-body zt-stack">
          <p>当前改动未被版本化管理。开启本地版本记录后，可查看历史改动、恢复副本。</p>
          {error && (
            <div className="zt-error" role="alert">
              {error}
            </div>
          )}
          <button
            type="button"
            className="zt-primary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await service.enableGit(root);
                enabled();
              })
            }
          >
            <History size={16} />
            开启本地版本记录
          </button>
        </div>
      ) : (
        <div className="zt-split-dialog zt-versions">
          <nav className="zt-scroll">
            <div className="zt-branch">
              <GitBranch size={14} />
              <span className="zt-truncate">{status.branch || status.head.slice(0, 8) || '本地版本'}</span>
            </div>
            <button type="button" aria-current={!selected} onClick={() => select(undefined)}>
              <PencilLine size={15} />
              当前改动{pending && <CircleAlert className="zt-warning" size={14} aria-label="有改动尚未提交" />}
            </button>
            <h4>历史版本</h4>
            {history.map((item) => (
              <button
                className="zt-version"
                type="button"
                key={item.hash}
                aria-current={selected?.hash === item.hash}
                onClick={() => select(item)}
                title={item.message}
              >
                <span className="zt-truncate">{item.message}</span>
                <small>
                  {item.hash.slice(0, 7)} ·{' '}
                  {new Date(item.date).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' })}
                </small>
              </button>
            ))}
            {!loading && !history.length && <Empty>还没有提交记录</Empty>}
          </nav>
          <section>
            {selected ? (
              <div className="zt-row">
                <strong className="zt-truncate" title={selected.message}>
                  {selected.message}
                </strong>
                <button
                  type="button"
                  disabled={busy || loading}
                  onClick={() =>
                    void run(async () => {
                      const destination = await dialogs.save(
                        '将历史版本恢复到新文件夹',
                        '论文副本-' + selected.hash.slice(0, 7),
                      );
                      if (!destination) return;
                      await service.restore(root, selected.hash, destination);
                      show('已恢复副本至 ' + destination);
                    })
                  }
                >
                  <Copy size={14} />
                  恢复为副本
                </button>
              </div>
            ) : (
              <>
                <form
                  className="zt-actions"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (dirty || !message.trim() || busy || loading || !diff.trim()) return;
                    void run(async () => {
                      await service.commit(root, message.trim());
                      setMessage('');
                      show('版本已记录');
                      refresh();
                      reload();
                    });
                  }}
                >
                  <input
                    aria-label="提交说明"
                    placeholder="简述这次修改"
                    value={message}
                    onChange={(e) => setMessage(e.currentTarget.value)}
                  />
                  <button
                    type="submit"
                    className="zt-primary"
                    disabled={dirty || !message.trim() || busy || loading || !diff.trim()}
                  >
                    <GitCommitHorizontal size={16} />
                    提交版本
                  </button>
                </form>
                {pending && !!diff.trim() && (
                  <p className="zt-pending">
                    <CircleAlert size={14} />
                    当前改动未被版本化管理
                  </p>
                )}
                {dirty && <p className="zt-warning">这里只显示已保存的改动。请先保存论文，再提交版本。</p>}
              </>
            )}
            {result && (
              <p className="zt-success" role="status">
                {result}
              </p>
            )}
            {error && (
              <p className="zt-error" role="alert">
                {error}
              </p>
            )}
            {loading || !diff.trim() ? (
              <Empty>{loading ? '正在读取版本…' : '没有改动'}</Empty>
            ) : (
              <Comparison key={selected?.hash ?? 'working'} diff={diff} chapters={chapters} />
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}
