import * as React from 'react';
import { Copy, GitCommitHorizontal, History, PencilLine } from 'lucide-react';
import type { Chapter, Dialogs, Project, ThesisService, Version } from '../common/protocol';
import { Empty, errorText, Modal } from './ui';

// Ignore Git transport details and present only thesis content in the comparison.
// All files, including the bundled template, remain part of the actual commit.
function Comparison({ diff, chapters }: { diff: string; chapters: Chapter[] }) {
  const summary = React.useMemo(() => {
    const groups: { title: string; lines: string[] }[] = [];
    let template = 0;
    for (const file of diff.split(/^diff --git /m)) {
      if (!file) continue;
      const [first, ...lines] = file.split('\n');
      const path = first.match(/^a\/(.+) b\/\1$/)?.[1];
      if (!path || !/^(article\/|assets\/|index\.typ$|references\.bib$)/.test(path)) {
        template++;
        continue;
      }
      const title =
        path === 'index.typ'
          ? '论文属性与结构'
          : path === 'references.bib'
            ? '参考文献'
            : path.startsWith('assets/')
              ? '图片 · ' + path.split('/').at(-1)
              : chapters
                  .filter((c) => c.path === path)
                  .map((c) => c.title)
                  .join('、') || '历史章节';
      const changes = lines.filter((line) => /^[+-]/.test(line) && !/^(--- |\+\+\+ )/.test(line));
      const status = lines[0].startsWith('new file')
        ? '新增'
        : lines[0].startsWith('deleted file')
          ? '删除'
          : '修改';
      groups.push({ title: status + ' · ' + title, lines: changes });
    }
    return { groups, template };
  }, [diff, chapters]);
  return (
    <div className="zt-scroll zt-comparison">
      {summary.groups.map(({ title, lines }, index) => (
        <div key={index}>
          <h4>{title}</h4>
          {lines.length > 0 && (
            <pre className="zt-diff">
              {lines.map((line, idx) => (
                <span key={idx} className={line.startsWith('+') ? 'zt-plus' : 'zt-minus'}>
                  {line + '\n'}
                </span>
              ))}
            </pre>
          )}
        </div>
      ))}
      {summary.template > 0 && <h4>另含 {summary.template} 项排版模板变更</h4>}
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
}: {
  service: ThesisService;
  dialogs: Dialogs;
  project: Project;
  dirty: boolean;
  chapters: Chapter[];
  enabled: () => void;
  close: () => void;
}) {
  const { root, git } = project;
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
  }, [git, revision, service, root, selected]);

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
          <p>在论文文件夹中启用 Git，随时查看历史改动、恢复副本。版本记录仅保存在这台电脑上。</p>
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
          <nav>
            <button type="button" aria-current={!selected} onClick={() => select(undefined)}>
              <PencilLine size={15} />
              当前改动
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
              <Comparison diff={diff} chapters={chapters} />
            )}
          </section>
        </div>
      )}
    </Modal>
  );
}
