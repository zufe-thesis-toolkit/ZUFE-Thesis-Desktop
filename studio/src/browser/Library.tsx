import * as React from 'react';
import { ClipboardPaste, FileUp, Plus, Search, Settings } from 'lucide-react';
import { deleteBib, mergeBib } from '../common/bibliography';
import { newKey } from '../common/markdown';
import type { Asset, Paper, Target, ThesisService } from '../common/protocol';
import { Confirm, Empty, errorText, IconButton, Modal, Tabs, useStored } from './ui';
import { CitationList } from './CitationList';
import { NewCode } from './CodeLibrary';
import { ImageEditor, ImageLibrary, Thumbnail } from './ImageLibrary';
import {
  filterResources,
  Formula,
  NewFormula,
  resourceItems,
  resourcePages,
  resourcePayload,
  startReferenceDrag,
  type ResourceItem,
  type ResourcePage,
} from './ResourceItems';
import { SidebarSection, SectionDivider } from './SidebarSection';
import '../../src/browser/library.css';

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

type ResourcesProps = Common & {
  assets: Asset[];
  go: (id: string, line?: number, title?: string, column?: number) => void;
  root: string;
  service: ThesisService;
  add: (images: Asset[]) => void;
  renameImage: (asset: Asset, name: string, reference: string) => void;
  setFigureCaption: (target: Target, caption: string) => void;
};

export function Resources(props: ResourcesProps) {
  const [page, select] = React.useState<ResourcePage>('图片');
  const [filter, change] = React.useState('');
  return (
    <>
      <div className="zt-side-title">
        <h2>资源管理</h2>
      </div>
      <Tabs
        labels={resourcePages}
        active={page}
        select={(p) => {
          select(p);
          change('');
        }}
      />
      <Filter query={filter} change={change} />
      <ResourcePanels key={page} {...props} page={page} filter={filter} reset={() => change('')} />
    </>
  );
}

function ResourcePanels({
  page,
  filter,
  reset,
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
  renameImage,
  setFigureCaption,
}: ResourcesProps & { page: ResourcePage; filter: string; reset: () => void }) {
  const initialHeight = 46;
  const [height, resize] = useStored('zufe.resources.height.' + page, initialHeight);
  const [topClosed, closeTop] = React.useState(false);
  const [bottomClosed, closeBottom] = React.useState(false);
  const [preview, view] = React.useState<ResourceItem>();
  const [caption, edit] = React.useState<Target>();
  const images = { root, service, assets, renameImage, setFigureCaption };
  const all = React.useMemo(() => resourceItems(paper, targets, page), [paper, targets, page]);
  const { resources, rows } = React.useMemo(() => filterResources(all, filter), [all, filter]);
  const assetFor = (target?: Target) => assets.find((a) => a.path === target?.assetPath);
  const addText = (text: string) => {
    reset();
    closeBottom(false);
    insert(text);
  };
  const label = (item: ResourceItem) => {
    if (item.page === '公式') return item.inline ? '行内公式' : '独立公式';
    return item.title || '未命名' + item.page;
  };
  const entry = (item: ResourceItem, index?: number) => {
    const copy = index === undefined;
    const { chapter, page, line, target } = item;
    const image = assetFor(target);
    const canDrag = !!target || page !== '图片';
    const dragHint = copy || !target ? '拖到编辑区复用' : '拖到编辑区引用 @' + target.key;
    const tip = copy ? '预览' + label(item) : '转到' + chapter.title + '第 ' + line + ' 行';
    const detail = [
      item.language,
      page === '公式' && label(item),
      !copy && chapter.title,
      !copy && '第 ' + line + ' 行' + (item.column ? ' ' + item.column + ' 列' : ''),
      !copy && target && '@' + target.key,
    ]
      .filter(Boolean)
      .join(' · ');
    const settings = !copy && page === '图片' && target?.assetPath && !chapter.readonly;
    return (
      <div
        key={chapter.id + '/' + line + '/' + (item.column ?? 0)}
        className="zt-resource-row"
        onContextMenu={(event) => {
          if (!settings) return;
          event.preventDefault();
          edit(target);
        }}
      >
        <button
          type="button"
          className="zt-resource-link"
          draggable={canDrag}
          onDragStart={(event) => startReferenceDrag(event, resourcePayload(item, copy))}
          title={tip + (canDrag ? ' · ' + dragHint : '')}
          onClick={() => (copy ? view(item) : go(chapter.id, line, undefined, item.column))}
        >
          {!copy && <span className="zt-resource-index">{index}.</span>}
          {image && <Thumbnail root={root} service={service} asset={image} />}
          <span className="zt-resource-body">
            {page === '公式' ? (
              <Formula tex={item.title} inline={item.inline} />
            ) : (
              <span className="zt-resource-name">{label(item)}</span>
            )}
            {detail && <small className="zt-truncate">{detail}</small>}
          </span>
        </button>
        {settings && (
          <IconButton label={'编辑图注 ' + item.title} onClick={() => edit(target)}>
            <Settings size={15} />
          </IconButton>
        )}
      </div>
    );
  };
  return (
    <div className="zt-tree-view zt-resources">
      <div className="zt-outline-tree">
        <SidebarSection
          id="library"
          title={page + '库'}
          height={height}
          closed={topClosed}
          otherClosed={bottomClosed}
          toggle={() => closeTop(!topClosed)}
        >
          {page === '图片' ? (
            <ImageLibrary
              images={images}
              targets={targets}
              filter={filter}
              add={(items) => {
                add(items);
                reset();
              }}
              report={report}
            />
          ) : (
            <>
              {page === '表格' && (
                <button
                  type="button"
                  className="zt-add"
                  disabled={readOnly}
                  onClick={() =>
                    addText(
                      '\n\n| 项目 | 数据 |\n| --- | --- |\n| 示例 | 1 |\n: 表题 {#' + newKey('table') + '}\n\n',
                    )
                  }
                >
                  <Plus size={14} />
                  插入表格
                </button>
              )}
              {page === '代码' && <NewCode insert={addText} readOnly={readOnly} />}
              {page === '公式' && <NewFormula insert={addText} readOnly={readOnly} />}
              {resources.map((item) => entry(item))}
              {!resources.length && <Empty>{filter.trim() ? '未找到匹配结果' : '暂无可复用的' + page}</Empty>}
            </>
          )}
        </SidebarSection>
        {!topClosed && !bottomClosed && (
          <SectionDivider
            label={'调整' + page + '分区高度'}
            initialHeight={initialHeight}
            height={height}
            resize={resize}
          />
        )}
        <SidebarSection
          id="manuscript"
          title={'正文中的' + page}
          count={rows.length}
          height={100 - height}
          closed={bottomClosed}
          otherClosed={topClosed}
          toggle={() => closeBottom(!bottomClosed)}
        >
          <div className={page === '代码' ? 'zt-code-section' : undefined}>
            {rows.map(({ item, index }) => entry(item, index))}
            {!rows.length && <Empty>{filter.trim() ? '未找到匹配结果' : '正文中暂无' + page}</Empty>}
          </div>
        </SidebarSection>
      </div>
      {caption && (
        <ImageEditor {...images} target={caption} asset={assetFor(caption)} close={() => edit(undefined)} />
      )}
      {preview && (
        <Modal title={page + '预览'} onClose={() => view(undefined)} wide>
          <div className="zt-modal-body zt-stack zt-resource-preview">
            {page === '公式' ? (
              <Formula tex={preview.title} inline={preview.inline} />
            ) : (
              <pre>{preview.source}</pre>
            )}
            <span className="zt-muted">
              {preview.chapter.title} · 第 {preview.line} 行{preview.column && ' ' + preview.column + ' 列'}
            </span>
          </div>
          <footer>
            <button type="button" onClick={() => view(undefined)}>
              关闭
            </button>
            <button
              type="button"
              className="zt-primary"
              onClick={() => {
                view(undefined);
                go(preview.chapter.id, preview.line, undefined, preview.column);
              }}
            >
              查看原文
            </button>
          </footer>
        </Modal>
      )}
    </div>
  );
}

export function References({
  paper,
  targets,
  source,
  setSource,
  update,
  usedKeys,
  report,
}: Common & {
  usedKeys: Set<string>;
  source: boolean;
  setSource: (active: boolean, line?: number) => void;
  update: (bib: string) => void;
}) {
  const [filter, change] = React.useState('');
  const [paste, edit] = React.useState<string>();
  const [error, setError] = React.useState('');
  const [pending, remove] = React.useState<Target>();
  const [detail, view] = React.useState<Target>();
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
        {entries.length > 0 ? (
          <h4>共 {entries.length} 条</h4>
        ) : (
          <Empty>{filter ? '未找到匹配结果' : '暂无文献'}</Empty>
        )}
        <CitationList
          entries={entries}
          usedKeys={usedKeys}
          openSource={(line) => setSource(true, line)}
          remove={remove}
          view={view}
        />
      </div>
      <div className="zt-actions zt-reference-actions">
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
      {detail && (
        <Modal title="文献详情" onClose={() => view(undefined)}>
          <div className="zt-modal-body zt-stack zt-reference-detail">
            <strong>{detail.title.split(' · ')[0]}</strong>
            {detail.title.includes(' · ') && <span>{detail.title.split(' · ').slice(1).join(' · ')}</span>}
            <code>@{detail.key}</code>
            {!usedKeys.has(detail.key) && <span className="zt-muted">正文尚未引用这条文献。</span>}
          </div>
          <footer>
            <button type="button" onClick={() => view(undefined)}>
              关闭
            </button>
            <button
              type="button"
              className="zt-primary"
              onClick={() => {
                view(undefined);
                setSource(true, detail.line);
              }}
            >
              查看源码
            </button>
          </footer>
        </Modal>
      )}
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
            if (
              usedKeys.has(pending.key) ||
              paper.chapters.some((c) => c.detached && c.text.includes('@' + pending.key))
            )
              report('正文仍然引用这条文献，请先移除相关引用。', true);
            else update(deleteBib(paper.bib, pending.key));
            remove(undefined);
          }}
        />
      )}
    </>
  );
}
