import * as React from 'react';
import { tableCatalogPath } from '../common/tables';
import {
  Copy,
  GitCommitHorizontal,
  History,
  PencilLine,
  ChevronRight,
  FileText,
  GitBranch,
  CircleAlert,
  Undo2,
  LockKeyhole,
} from 'lucide-react';
import type {
  Chapter,
  Dialogs,
  Project,
  ThesisService,
  Version,
  GitChanges,
  GitReview,
  GitSnapshot,
  Snapshot,
} from '../common/protocol';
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
type Undo = (path: string, hunk?: number) => void;

function ChangedFile({
  file,
  chapters,
  expanded,
  undo,
  staged,
  busy,
}: {
  file: Change;
  chapters: Chapter[];
  expanded: boolean;
  undo?: Undo;
  staged?: boolean;
  busy?: boolean;
}) {
  const [open, toggle] = React.useState(expanded);
  const { path, added, removed, rows, kind } = file;
  const catalog = path === tableCatalogPath ? '表格库' : path === 'assets/zufe-blocks.json' ? '公式与代码' : '';
  const previousTitle =
    kind === 'deleted' && path.startsWith('article/')
      ? rows
          .find((row) => row.before?.text.match(/^=\s+/))
          ?.before?.text.match(/^=\s+(.+?)(?:\s+<[^>]+>)?\s*$/)?.[1]
      : undefined;
  const title =
    previousTitle ||
    catalog ||
    (path === 'index.typ'
      ? '论文属性与结构'
      : path === 'references.bib'
        ? '参考文献'
        : chapters
            .filter((c) => c.path === path)
            .map((c) => c.title)
            .join('、'));
  const noun = title || path.split('/').at(-1);
  const action = (kind === 'deleted' ? '撤销删除' : kind === 'added' ? '撤销新增' : '撤销文件改动') + ' ' + noun;
  const partial = !!undo && !catalog && kind === 'modified' && !file.binary;
  let hunk = -1;
  return (
    <div className="zt-change-file" data-path={path}>
      <div className="zt-change-header">
        {undo && (
          <button
            type="button"
            className="zt-undo"
            disabled={busy}
            aria-label={action}
            title={action}
            onClick={() => undo(path)}
          >
            <Undo2 size={15} />
          </button>
        )}
        {staged && (
          <span title="已在其他工具中暂存，保留其改动">
            <LockKeyhole size={14} aria-label="已暂存" />
          </span>
        )}
        <button
          type="button"
          className="zt-file-summary"
          aria-expanded={open}
          onClick={() => toggle(!open)}
          title={path}
        >
          <ChevronRight size={14} />
          <FileText size={14} />
          <strong className="zt-truncate">{title || path}</strong>
          {title && <small className="zt-truncate">{path}</small>}
          <span className="zt-spacer" />
          <small data-status={kind}>{{ added: '新增', modified: '修改', deleted: '删除' }[kind]}</small>
          {!!added && <span className="zt-plus">+{added}</span>}
          {!!removed && <span className="zt-minus">−{removed}</span>}
        </button>
      </div>
      {open &&
        (file.binary || !rows.length ? (
          <p>{file.binary ? '二进制文件，无法逐行对比' : '文件属性已更改，暂无文本差异。'}</p>
        ) : (
          <div className="zt-file-diff" data-revertible={partial}>
            <div className="zt-diff-pair zt-diff-heading">
              <span>修改前</span>
              <span>修改后</span>
            </div>
            {rows.map((row, i) => {
              if (row.separator)
                return (
                  <div key={i} className="zt-hunk">
                    {row.separator}
                  </div>
                );
              const start = !row.context && (i === 0 || rows[i - 1].separator || rows[i - 1].context);
              const id = start ? ++hunk : -1;
              const label = '撤销此处修改 ' + noun + ' 第 ' + (row.after?.line ?? row.before?.line) + ' 行';
              return (
                <div key={i} className="zt-diff-pair">
                  <Cell side={row.before} kind={row.context ? 'same' : 'remove'} />
                  <Cell side={row.after} kind={row.context ? 'same' : 'add'} />
                  {partial && start && (
                    <button
                      type="button"
                      className="zt-undo"
                      aria-label={label}
                      title={label}
                      disabled={busy}
                      onClick={() => undo(path, id)}
                    >
                      <Undo2 size={14} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ))}
    </div>
  );
}

function Comparison({
  diff,
  chapters,
  review,
  undo,
  busy,
}: {
  diff: string;
  chapters: Chapter[];
  review?: GitReview;
  undo?: Undo;
  busy: boolean;
}) {
  const changes = React.useMemo(() => compare(diff), [diff]);
  const content = changes
    .filter((f) => documentPath.test(f.path))
    .sort((a, b) => Number(a.path === 'index.typ') - Number(b.path === 'index.typ'));
  const template = changes.filter((f) => !documentPath.test(f.path));
  return (
    <div className="zt-scroll zt-comparison">
      {content.map((file, i) => (
        <ChangedFile
          file={file}
          chapters={chapters}
          key={file.path}
          expanded={i === 0}
          staged={review?.staged.includes(file.path)}
          undo={review?.undoable.includes(file.path) ? undo : undefined}
          busy={busy}
        />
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
  snapshot,
  deleted,
  onRestore,
}: {
  snapshot?: Snapshot;
  deleted?: GitSnapshot['deleted'];
  onRestore: (next: Snapshot, base: Snapshot) => void | Promise<void>;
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
  const [review, setReview] = React.useState<GitReview>();
  const [busy, setBusy] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [result, show] = React.useState('');
  const [error, report] = React.useState('');
  const [revision, reload] = React.useReducer((n) => n + 1, 0);

  const base = snapshot ?? project;
  const invalid = dirty && !snapshot;
  const view = React.useMemo<GitSnapshot>(
    () => (dirty && snapshot && deleted ? { ...snapshot, deleted } : base),
    [base, deleted, dirty, snapshot],
  );
  React.useEffect(() => {
    let ignore = false;
    setLoading(true);
    report('');
    setDiff('');
    setReview(undefined);
    Promise.all([
      git ? service.history(root) : Promise.resolve([]),
      selected ? service.diff(root, selected.hash) : service.reviewChanges(view),
    ])
      .then(([list, changes]) => {
        if (ignore) return;
        setHistory(list);
        if (typeof changes === 'string') setDiff(changes);
        else {
          setReview(changes);
          setDiff(changes.diff);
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
  }, [git, revision, service, root, selected, status, view]);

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

  const undo: Undo = (path, hunk) => {
    if (busy || loading || !review || selected || invalid) return;
    void run(async () => {
      const next = await service.undoChange(view, review.token, path, hunk);
      await onRestore(next, base);
      show(hunk === undefined ? '已撤销文件改动。' : '已撤销此处修改。');
      refresh();
      reload();
    });
  };

  return (
    <Modal title="本地版本记录" wide onClose={close} busy={busy}>
      <div className="zt-split-dialog zt-versions">
        <nav className="zt-scroll">
          <div className="zt-branch">
            <GitBranch size={14} />
            <span className="zt-truncate">{status.branch || status.head.slice(0, 8) || '本地版本'}</span>
          </div>
          <button type="button" aria-current={!selected} onClick={() => select(undefined)}>
            <PencilLine size={15} />
            当前改动
            {(pending || dirty) && <CircleAlert className="zt-warning" size={14} aria-label="有改动尚未提交" />}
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
          {!loading && !history.length && <Empty>{git ? '还没有提交记录' : '尚未开启版本记录'}</Empty>}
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
              {!git ? (
                <div className="zt-enable-history">
                  <span>开启后可保留多个版本，随时恢复副本。</span>
                  <button
                    data-guide="enable-git"
                    type="button"
                    className="zt-primary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        await service.enableGit(root);
                        enabled();
                        refresh();
                      })
                    }
                  >
                    <History size={16} />
                    开启本地版本记录
                  </button>
                </div>
              ) : (
                <form
                  className="zt-actions"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (dirty || !message.trim() || busy || loading || !review?.canCommit) return;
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
                    disabled={dirty || !message.trim() || busy || loading || !review?.canCommit}
                  >
                    <GitCommitHorizontal size={16} />
                    提交版本
                  </button>
                </form>
              )}
              {(pending || dirty) && !!diff.trim() && (
                <p className="zt-pending">
                  <CircleAlert size={14} />
                  当前改动未被版本化管理
                </p>
              )}
              {invalid ? (
                <p className="zt-warning">当前草稿有错误，暂时只显示已保存的改动。修正后可撤销。</p>
              ) : dirty ? (
                <p className="zt-warning">包含未保存的改动。撤销后请保存论文。</p>
              ) : (
                !review?.head && git && <small>首次提交会记录整篇已保存的论文。</small>
              )}
              {!!review?.staged.length && <small>已在其他工具中暂存的文件已锁定，避免覆盖暂存内容。</small>}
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
            <Empty>
              {loading
                ? '正在读取版本…'
                : !selected && !review?.head && git && review?.canCommit
                  ? '可提交初稿'
                  : '没有改动'}
            </Empty>
          ) : (
            <Comparison
              key={selected?.hash ?? 'working'}
              diff={diff}
              chapters={chapters}
              review={selected ? undefined : review}
              undo={invalid ? undefined : undo}
              busy={busy || loading}
            />
          )}
        </section>
      </div>
    </Modal>
  );
}
