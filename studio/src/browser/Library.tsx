import * as React from 'react';
import { ClipboardPaste, FileUp, Search, Settings, Plus, Upload } from 'lucide-react';
import type { BibProblem, BibRules } from '../common/bib-checks';
import { omittedCitation } from '../common/document';
import { deleteBib, mergeBib } from '../common/bibliography';
import { manuscriptNames } from '../common/names';
import type { Asset, Paper, Target, ThesisService } from '../common/protocol';
import { Confirm, Empty, errorText, IconButton, Modal, Tabs, useStoredSize } from './ui';
import { BibSettings } from './BibSettings';
import { CitationList } from './CitationList';
import { BlockEditor } from './BlockEditor';
import { CodeLibrary } from './CodeLibrary';
import { Equations } from './EquationSettings';
import { ImageLibrary } from './ImageLibrary';
import { TableLibrary } from './TableLibrary';
import { TableEditor } from './TableEditor';
import { ResourceSettings } from './ResourceSettings';
import {
  filterResources,
  libraryBlocks,
  libraryPictures,
  libraryTables,
  ResourceEmpty,
  ResourceLocation,
  placementHint,
  resourceItems,
  startReferenceDrag,
  type ResourcePage,
  type ValidateName,
} from './ResourceItems';
import { SidebarSection, SectionDivider } from './SidebarSection';
import '../../src/browser/library.css';

export { ResourceSettings };
export type { ResourcePage };

type Common = {
  paper: Paper;
  targets: Target[];
  insert: (text: string) => void;
  report: (message: string, error?: boolean) => void;
  readOnly: boolean;
};

function Filter({
  query,
  change,
  label = '搜索',
}: {
  query: string;
  change: (q: string) => void;
  label?: string;
}) {
  return (
    <label className="zt-filter">
      <Search size={14} aria-hidden="true" />
      <input
        type="search"
        value={query}
        placeholder={label}
        aria-label={label}
        onChange={(e) => change(e.currentTarget.value)}
      />
    </label>
  );
}

function matches(q: string, t: Target) {
  return (t.title + ' ' + t.key).toLowerCase().includes(q.trim().toLowerCase());
}

type ResourcesProps = Pick<Common, 'paper' | 'targets' | 'report'> & {
  page: ResourcePage;
  change: (next: Paper) => void;
  validateName: ValidateName;
  assets: Asset[];
  go: (id: string, line?: number, title?: string, column?: number) => void;
  root: string;
  service: ThesisService;
  add: (images: Asset[]) => void;
  renameImage: (asset: Asset, name: string) => void;
};

export function Resources(props: ResourcesProps) {
  return <ResourcePanels key={props.page} {...props} />;
}

function settingsLabel(target: Target) {
  if (target.kind === 'figure' && target.assetPath) return '编辑图注';
  if (target.kind === 'table' && target.table) return '编辑表注';
  if (target.kind === 'code' && target.block) return '编辑题注';
}

function ResourcePanels({
  page,
  paper,
  targets,
  assets,
  report,
  go,
  root,
  service,
  add,
  renameImage,
  change,
  validateName,
}: ResourcesProps) {
  const [filter, search] = React.useState('');
  const initialHeight = 46;
  const [height, resize] = useStoredSize('zufe.resources.height.' + page, initialHeight);
  const [topClosed, closeTop] = React.useState(false);
  const [bottomClosed, closeBottom] = React.useState(false);
  const [creating, create] = React.useState(false);
  const [selection, edit] = React.useState<Target>();
  const input = React.useRef<HTMLInputElement>(null);
  const source = { root, service, assets };
  const reset = () => search('');
  const save = (next: Paper) => {
    change(next);
    reset();
  };
  const shared = { paper, change: save, filter, validateName };
  const items = React.useMemo(() => {
    const all = resourceItems(paper, targets, page);
    if (!all.some((item) => item.title.includes('@'))) return all;
    const names = manuscriptNames(paper, targets);
    return all.map((item) => ({ ...item, title: names.display(item.title) }));
  }, [paper, targets, page]);
  const rows = React.useMemo(() => filterResources(items, filter), [items, filter]);
  const library = React.useMemo(() => {
    switch (page) {
      case '图片':
        return { page, entries: libraryPictures(assets, targets, filter) } as const;
      case '表格':
        return { page, entries: libraryTables(paper, targets, filter) } as const;
      case '代码':
      case '公式':
        return {
          page,
          entries: libraryBlocks(paper, items, page === '代码' ? 'code' : 'equation', filter),
        } as const;
    }
  }, [page, assets, paper, targets, items, filter]);
  const action = page === '图片' ? '导入图片' : '新建' + page;
  const hint = {
    图片: '选择要加入图片库的文件',
    表格: '新建表格或导入 CSV、TSV 文件',
    公式: '用 LaTeX 新建独立公式',
    代码: '新建代码片段并设置编程语言',
  }[page];
  const ActionIcon = page === '图片' ? Upload : Plus;
  const start = () => {
    closeTop(false);
    if (page === '图片') input.current?.click();
    else create(true);
  };
  const done = () => create(false);
  return (
    <div className="zt-tree-view zt-resources">
      <div className="zt-side-title">
        <h2>{page}管理</h2>
        <button
          type="button"
          className="zt-add-resource"
          title={hint}
          data-guide={'create-' + page}
          onClick={start}
        >
          <ActionIcon size={15} aria-hidden="true" />
          {action}
        </button>
      </div>
      <Filter query={filter} change={search} label={'搜索' + page} />
      {library.page === '公式' ? (
        <Equations {...shared} entries={library.entries} go={go} />
      ) : (
        <div className="zt-outline-tree">
          <SidebarSection
            id="library"
            title={page + '库'}
            count={library.entries.length}
            height={height}
            closed={topClosed}
            otherClosed={bottomClosed}
            toggle={() => closeTop(!topClosed)}
          >
            {library.page === '图片' && (
              <ImageLibrary
                images={{
                  ...source,
                  renameImage: (asset, name) => {
                    renameImage(asset, name);
                    reset();
                  },
                  validateName,
                }}
                input={input}
                entries={library.entries}
                filter={filter}
                add={(images) => {
                  add(images);
                  reset();
                }}
                report={report}
              />
            )}
            {library.page === '表格' && <TableLibrary {...shared} entries={library.entries} />}
            {library.page === '代码' && <CodeLibrary {...shared} entries={library.entries} />}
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
            {rows.map(({ index, title, target, chapter, chapterLabel, line }) => {
              const settings = !chapter.readonly && settingsLabel(target);
              return (
                <div
                  key={chapter.id + '/' + line + '/' + target.key}
                  className="zt-resource-row"
                  onContextMenu={(event) => {
                    if (settings) {
                      event.preventDefault();
                      edit(target);
                    }
                  }}
                >
                  <button
                    type="button"
                    className="zt-resource-link"
                    data-guide={'cite-' + page}
                    draggable
                    onDragStart={(event) => startReferenceDrag(event, { key: target.key })}
                    title={placementHint(page, chapterLabel)}
                    onClick={() => go(chapter.id, line)}
                  >
                    <span className="zt-resource-index">{index}.</span>
                    <span className="zt-resource-body">
                      <span className="zt-resource-name">{title}</span>
                      <ResourceLocation chapterLabel={chapterLabel} />
                    </span>
                  </button>
                  {settings && (
                    <IconButton
                      label={settings + ' ' + title}
                      title={target.kind === 'figure' ? '编辑此处的图注和图片宽度' : settings + '，仅影响此处'}
                      data-guide={'caption-' + page}
                      onClick={() => edit(target)}
                    >
                      <Settings size={15} />
                    </IconButton>
                  )}
                </div>
              );
            })}
            {!rows.length && <ResourceEmpty page={page} filter={filter} manuscript />}
          </SidebarSection>
        </div>
      )}
      {creating && page === '表格' && (
        <TableEditor paper={paper} change={save} validateName={validateName} mode="create" close={done} />
      )}
      {creating && (page === '代码' || page === '公式') && (
        <BlockEditor
          paper={paper}
          change={save}
          validateName={validateName}
          kind={page === '公式' ? 'equation' : 'code'}
          close={done}
        />
      )}
      {selection && (
        <ResourceSettings
          paper={paper}
          target={selection}
          images={source}
          validateName={validateName}
          change={save}
          close={() => edit(undefined)}
        />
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
  rules,
  setRules,
  checks,
  sandbox,
}: Common & {
  rules: BibRules;
  setRules: (value: BibRules) => void;
  checks: BibProblem[];
  sandbox: boolean;
  usedKeys: Set<string>;
  source: boolean;
  setSource: (active: boolean, line?: number) => void;
  update: (bib: string) => void;
}) {
  const [filter, change] = React.useState('');
  const [checking, configure] = React.useState(false);
  const missing = React.useMemo(() => new Map(checks.map((p) => [p.key, p])), [checks]);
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
        <button
          type="button"
          className="zt-bib-setup"
          title="选择要检查的文献类型和必填字段"
          onClick={() => configure(true)}
        >
          <Settings size={14} aria-hidden="true" />
          自动检查
        </button>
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
          missing={missing}
          usedKeys={usedKeys}
          openSource={(line) => setSource(true, line)}
          remove={remove}
          view={view}
        />
      </div>
      <div className="zt-actions zt-reference-actions">
        <button
          title="粘贴一条或多条 BibTeX 文献"
          type="button"
          onClick={() => {
            edit('');
            setError('');
          }}
        >
          <ClipboardPaste size={14} />
          粘贴
        </button>
        <button type="button" title="从本机文件导入 BibTeX 文献" onClick={() => input.current?.click()}>
          <FileUp size={14} />
          导入
        </button>
      </div>
      {checking && (
        <BibSettings
          sandbox={sandbox}
          bib={paper.bib}
          rules={rules}
          apply={setRules}
          close={() => configure(false)}
        />
      )}
      {detail && (
        <Modal icon="bib" title="文献详情" onClose={() => view(undefined)}>
          <div className="zt-modal-body zt-stack zt-reference-detail">
            <strong>{detail.title.split(' · ')[0]}</strong>
            {detail.title.includes(' · ') && <span>{detail.title.split(' · ').slice(1).join(' · ')}</span>}
            <code>@{detail.key}</code>
            {missing.has(detail.key) && <span className="zt-error">{missing.get(detail.key)!.message}</span>}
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
        <Modal icon="bib" title="粘贴 BibTeX 文献" onClose={() => edit(undefined)}>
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
                onChange={(e) => {
                  setError('');
                  edit(e.currentTarget.value);
                }}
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
          icon="bib"
          title="删除文献？"
          message={pending.title}
          action="删除"
          danger
          onClose={() => remove(undefined)}
          onAction={() => {
            const protectedBy = omittedCitation(paper, pending.key);
            if (usedKeys.has(pending.key)) report('正文仍然引用这条文献，请先移除相关引用。', true);
            else if (protectedBy) {
              const state = protectedBy.detached ? '未进入文章的章节' : '已隐藏的';
              report(state + '「' + protectedBy.title + '」仍引用这条文献。请先移除引用。', true);
            } else update(deleteBib(paper.bib, pending.key));
            remove(undefined);
          }}
        />
      )}
    </>
  );
}
