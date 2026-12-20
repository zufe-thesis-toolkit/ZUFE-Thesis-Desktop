import * as React from 'react';
import { ArrowUpRight, ClipboardPaste, FileUp, ImagePlus, Plus, Search, Trash2 } from 'lucide-react';
import { deleteBib, mergeBib } from '../common/bibliography';
import { newKey } from '../common/markdown';
import type { Asset, Paper, Target, ThesisService } from '../common/protocol';
import { Confirm, Empty, errorText, IconButton, Modal, Tabs } from './ui';
import { CodeLibrary } from './CodeLibrary';

type Common = {
  paper: Paper;
  targets: Target[];
  insert: (text: string) => void;
  report: (message: string, error?: boolean) => void;
  readOnly: boolean;
};

function Filter({ query, change }: { query: string; change: (q: string) => void }) {
  return (
    <label className="zt-filter">
      <Search size={14} />
      <input
        type="search"
        value={query}
        placeholder="搜索"
        aria-label="搜索"
        onChange={(e) => change(e.currentTarget.value)}
      />
    </label>
  );
}

function matches(q: string, t: Target) {
  return (t.title + ' ' + t.key).toLowerCase().includes(q.trim().toLowerCase());
}

const imageExtensions = ['png', 'jpg', 'jpeg', 'webp', 'svg'];

function imageUrl(asset: Asset, data: string) {
  // Native Typst figures are rendered by the backend before they reach the library.
  if (data.startsWith('data:image/png;base64,')) return data;
  const ext = asset.path.split('.').at(-1)?.toLowerCase();
  const mime = ext === 'svg' ? 'svg+xml' : ext === 'jpg' ? 'jpeg' : ext;
  return 'data:image/' + mime + ';base64,' + data;
}

function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('读取图片失败，请重试。'));
    reader.readAsDataURL(file);
  });
}

function ImportImage({
  files,
  assets,
  close,
  apply,
}: {
  files: File[];
  assets: Asset[];
  close: () => void;
  apply: (items: Asset[]) => void;
}) {
  const [names, update] = React.useState(() => {
    const taken = new Set(assets.map((a) => a.name.toLowerCase()));
    return files.map((f) => {
      const original = f.name.replace(/\.[^.]+$/, '').replace(/[<>:"\\|?*()\[\]]/g, '-');
      let name = original;
      for (let i = 2; taken.has(name.toLowerCase()); i++) name = original + '-' + i;
      taken.add(name.toLowerCase());
      return name;
    });
  });
  const [busy, setBusy] = React.useState(false);
  const [error, report] = React.useState('');
  return (
    <Modal title="导入图片" onClose={close} busy={busy}>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          try {
            const seen = new Set(assets.map((a) => a.name.normalize().toLowerCase()));
            const items: Asset[] = [];
            for (const [i, file] of files.entries()) {
              const name = names[i].trim();
              if (!name || /^[.]|[<>:"/\\|?*()\[\]]|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name))
                throw new Error('请使用简短的中文、英文或数字命名图片。');
              const key = name.normalize().toLowerCase();
              if (seen.has(key)) throw new Error('已有同名图片，请修改名称。');
              seen.add(key);
              const ext = file.name.split('.').at(-1)!.toLowerCase();
              items.push({ name, path: 'assets/' + name + '.' + ext, data: await readFile(file) });
            }
            apply(items);
            close();
          } catch (err) {
            report(errorText(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <div className="zt-modal-body zt-stack">
          {files.map((file, i) => (
            <label key={i} className="zt-field">
              图片名称 · {file.name}
              <input
                data-focus
                required
                value={names[i]}
                onChange={(e) => update(names.map((v, n) => (n === i ? e.currentTarget.value : v)))}
              />
            </label>
          ))}
          <span className="zt-muted">用这个名称搜索图片。图题在正文中单独填写。</span>
          {error && (
            <div className="zt-error" role="alert">
              {error}
            </div>
          )}
        </div>
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            取消
          </button>
          <button type="submit" className="zt-primary" disabled={busy}>
            导入
          </button>
        </footer>
      </form>
    </Modal>
  );
}

function Thumbnail({ asset, root, service }: { asset: Asset; root: string; service: ThesisService }) {
  const [data, load] = React.useState(asset.data);
  React.useEffect(() => {
    if (asset.data) {
      load(asset.data);
      return;
    }
    let active = true;
    service
      .asset(root, asset.path)
      .then((value) => {
        if (active) load(value);
      })
      .catch(() => {
        if (active) load(undefined);
      });
    return () => {
      active = false;
    };
  }, [asset, root, service]);
  return data ? (
    <img className="zt-thumb" src={imageUrl(asset, data)} alt={asset.name} />
  ) : (
    <ImagePlus size={20} />
  );
}

export function Resources({
  paper,
  targets,
  assets,
  insert,
  report,
  go,
  root,
  service,
  add,
  readOnly,
}: Common & {
  assets: Asset[];
  go: (id: string, line?: number) => void;
  root: string;
  service: ThesisService;
  add: (images: Asset[]) => void;
}) {
  const [page, select] = React.useState('图片');
  const [filter, change] = React.useState('');
  const [files, setFiles] = React.useState<File[]>([]);
  const [drag, dragging] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);
  const receive = (list: FileList | null) => {
    const incoming = Array.from(list ?? []);
    if (incoming.some((f) => !f.size || !imageExtensions.includes(f.name.split('.').at(-1)!.toLowerCase()))) {
      report('请选择 PNG、JPEG、SVG 或 WebP 图片。', true);
      return;
    }
    select('图片');
    setFiles(incoming);
  };
  const pictures =
    page === '图片' ? assets.filter((a) => a.name.toLowerCase().includes(filter.trim().toLowerCase())) : [];
  const placed = targets.filter(
    (t) => t.kind === (page === '图片' ? 'figure' : page === '表格' ? 'table' : 'equation') && matches(filter, t),
  );

  return (
    <>
      <div className="zt-side-title">
        <h2>资源管理</h2>
      </div>
      <Tabs
        labels={['图片', '表格', '公式', '代码']}
        active={page}
        select={(p) => {
          select(p);
          change('');
        }}
      />
      <Filter query={filter} change={change} />
      <div
        className="zt-scroll zt-library"
        data-drag={drag}
        onDragOver={(e) => {
          e.preventDefault();
          dragging(true);
        }}
        onDragLeave={() => dragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          dragging(false);
          receive(e.dataTransfer.files);
        }}
      >
        {page === '代码' ? (
          <CodeLibrary
            paper={paper}
            targets={targets}
            filter={filter}
            readOnly={readOnly}
            insert={insert}
            go={go}
          />
        ) : (
          <>
            {page === '图片' ? (
              <>
                <input
                  ref={input}
                  type="file"
                  hidden
                  multiple
                  accept={imageExtensions.map((ext) => '.' + ext).join(',')}
                  onChange={(e) => {
                    receive(e.currentTarget.files);
                    e.currentTarget.value = '';
                  }}
                />
                <button type="button" className="zt-drop" onClick={() => input.current?.click()}>
                  <ImagePlus size={18} />
                  点击或拖入图片
                </button>
                {pictures.map((a) => (
                  <button
                    type="button"
                    className="zt-picture"
                    key={a.path}
                    title={'插入图片「' + a.name + '」'}
                    disabled={readOnly}
                    onClick={() => insert('\n\n![图题](' + a.path + '){#' + newKey('figure') + '}\n\n')}
                  >
                    <Thumbnail asset={a} root={root} service={service} />
                    <span className="zt-truncate">{a.name}</span>
                    <Plus size={14} />
                  </button>
                ))}
              </>
            ) : (
              <button
                type="button"
                className="zt-add"
                disabled={readOnly}
                onClick={() =>
                  insert(
                    page === '表格'
                      ? '\n\n| 项目 | 数据 |\n| --- | --- |\n| 示例 | 1 |\n: 表题 {#' + newKey('table') + '}\n\n'
                      : '\n\n$$\nE = mc^2\n$$ {#' + newKey('equation') + '}\n\n',
                  )
                }
              >
                <Plus size={14} />
                插入{page}
              </button>
            )}
            {placed.length > 0 && <h4>正文中的{page}</h4>}
            {placed.map((t, i) => (
              <button
                key={t.key + i}
                type="button"
                className="zt-item"
                title={t.title}
                onClick={() => t.chapterId && go(t.chapterId, t.line)}
              >
                <span>{t.title}</span>
                <small className="zt-truncate">
                  {paper.chapters.find((c) => c.id === t.chapterId)?.title} · @{t.key}
                </small>
              </button>
            ))}
            {!pictures.length && !placed.length && <Empty>{filter ? '未找到匹配结果' : '暂无' + page}</Empty>}
          </>
        )}
      </div>
      {files.length > 0 && (
        <ImportImage
          files={files}
          assets={assets}
          apply={(items) => {
            add(items);
            change('');
          }}
          close={() => setFiles([])}
        />
      )}
    </>
  );
}

export function References({
  paper,
  targets,
  source,
  setSource,
  update,
  insert,
  report,
  readOnly,
}: Common & {
  source: boolean;
  setSource: (active: boolean, line?: number) => void;
  update: (bib: string) => void;
}) {
  const [filter, change] = React.useState('');
  const [paste, edit] = React.useState<string>();
  const [error, setError] = React.useState('');
  const [pending, remove] = React.useState<Target>();
  const input = React.useRef<HTMLInputElement>(null);
  const entries = targets.filter((t) => t.kind === 'bib' && matches(filter, t));
  const importText = (value: string) => {
    const { bib, added, skipped } = mergeBib(paper.bib, value);
    if (added) update(bib);
    report('已导入 ' + added + ' 条文献' + (skipped ? '，跳过 ' + skipped + ' 条重复记录' : ''));
    change('');
    edit(undefined);
  };
  return (
    <>
      <div className="zt-side-title">
        <h2>文献管理</h2>
      </div>
      <Tabs
        labels={['文献列表', 'BibTeX 源码']}
        active={source ? 'BibTeX 源码' : '文献列表'}
        select={(tab) => setSource(tab === 'BibTeX 源码')}
      />
      <Filter query={filter} change={change} />
      <div className="zt-scroll zt-library">
        <input
          type="file"
          hidden
          accept=".bib,.bibtex,.txt"
          ref={input}
          onChange={async (e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = '';
            if (file) {
              try {
                importText(await file.text());
              } catch (err) {
                report(errorText(err), true);
              }
            }
          }}
        />
        <div className="zt-actions">
          <button
            type="button"
            onClick={() => {
              edit('');
              setError('');
            }}
          >
            <ClipboardPaste size={14} />
            粘贴
          </button>
          <button type="button" onClick={() => input.current?.click()}>
            <FileUp size={14} />
            导入
          </button>
        </div>
        {entries.length > 0 ? (
          <h4>共 {entries.length} 条</h4>
        ) : (
          <Empty>{filter ? '未找到匹配结果' : '暂无文献'}</Empty>
        )}
        <ol className="zt-citations" aria-label="文献条目">
          {entries.map((t, i) => {
            const [title, ...details] = t.title.split(' · ');
            return (
              <li className="zt-entry" key={t.key + i}>
                <button
                  type="button"
                  className="zt-citation"
                  title={(source ? '跳转至源码 ' : '引用 ') + t.title}
                  disabled={readOnly && !source}
                  onClick={() => (source ? setSource(true, t.line) : insert('@' + t.key))}
                >
                  <span className="zt-citation-title">{title}</span>
                  {details.length > 0 && <span className="zt-citation-details">{details.join(' · ')}</span>}
                  <span className="zt-citation-key zt-truncate">@{t.key}</span>
                </button>
                <div className="zt-tools">
                  <IconButton label="查看源码" onClick={() => setSource(true, t.line)}>
                    <ArrowUpRight size={14} />
                  </IconButton>
                  <IconButton label="删除文献" onClick={() => remove(t)}>
                    <Trash2 size={13} />
                  </IconButton>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
      {paste !== undefined && (
        <Modal title="粘贴 BibTeX 文献" onClose={() => edit(undefined)}>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              try {
                importText(paste);
              } catch (err) {
                setError(errorText(err));
              }
            }}
          >
            <div className="zt-modal-body">
              <textarea
                data-focus
                aria-label="BibTeX 文献"
                rows={10}
                value={paste}
                placeholder="@article{…}"
                onChange={(e) => edit(e.currentTarget.value)}
              />
              {error && (
                <p role="alert" className="zt-error">
                  {error}
                </p>
              )}
            </div>
            <footer>
              <button type="button" onClick={() => edit(undefined)}>
                取消
              </button>
              <button type="submit" disabled={!paste.trim()} className="zt-primary">
                导入
              </button>
            </footer>
          </form>
        </Modal>
      )}
      {pending && (
        <Confirm
          title="删除文献？"
          message={pending.title}
          action="删除"
          danger
          onClose={() => remove(undefined)}
          onAction={() => {
            if (paper.chapters.some((c) => c.text.includes('@' + pending.key)))
              report('正文仍然引用这条文献，请先移除相关引用。', true);
            else update(deleteBib(paper.bib, pending.key));
            remove(undefined);
          }}
        />
      )}
    </>
  );
}
