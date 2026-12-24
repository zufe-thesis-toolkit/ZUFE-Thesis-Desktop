import * as React from 'react';
import { Settings } from 'lucide-react';
import { visibleChapters } from '../common/document';
import { chapterLabel } from '../common/numbering';
import type { Asset, Chapter, Paper, Target, ThesisBlock, ThesisTable } from '../common/protocol';
import { IconButton } from './ui';

export const resourcePages = ['图片', '表格', '公式', '代码'] as const;
export type ResourcePage = (typeof resourcePages)[number];
export type ValidateName = (name: string, key: string) => string;
export type LibraryProps = {
  paper: Paper;
  change: (paper: Paper) => void;
  filter: string;
  validateName: ValidateName;
};

export interface ResourceItem {
  chapter: Chapter;
  chapterLabel: string;
  line: number;
  title: string;
  target: Target;
  index: number;
}

type Payload = { key: string; block?: boolean };

export function startReferenceDrag(event: React.DragEvent, payload: Payload | { key: string; image: false }) {
  event.dataTransfer.effectAllowed = 'copy';
  const value: Payload = { key: payload.key };
  if ('block' in payload && payload.block) value.block = true;
  event.dataTransfer.setData('application/x-zufe-reference', JSON.stringify(value));
}

export function containsResource(filter: string, ...fields: (string | undefined)[]) {
  const query = filter.trim().normalize('NFKC').toLowerCase().replace(/^@/, '');
  return !query || fields.some((field) => field?.normalize('NFKC').toLowerCase().includes(query));
}

const kinds = { 图片: 'figure', 表格: 'table', 公式: 'equation', 代码: 'code' } as const;

// Each occurrence has its own caption and section location. Number before
// filtering and never use an object's internal key as its display title.
export function resourceItems(paper: Paper, targets: Target[], page: ResourcePage) {
  const byChapter = new Map<string, Target[]>();
  for (const target of targets) {
    if (target.kind !== kinds[page] || !target.chapterId) continue;
    const group = byChapter.get(target.chapterId) ?? [];
    group.push(target);
    byChapter.set(target.chapterId, group);
  }
  const items: ResourceItem[] = [];
  for (const chapter of visibleChapters(paper)) {
    const group = byChapter.get(chapter.id) ?? [];
    group.sort((a, b) => (a.line ?? 1) - (b.line ?? 1));
    for (const target of group) {
      const title =
        target.kind === 'equation'
          ? target.block?.name || target.displayName
          : target.caption || (target.kind === 'code' ? target.block?.name : target.title) || target.displayName;
      items.push({
        chapter,
        chapterLabel: target.sectionLabel || target.chapterLabel || chapterLabel(paper, chapter),
        line: target.line ?? 1,
        title: title && title !== target.key ? title.replace(' · ' + target.key, '') : '未命名' + page,
        target,
        index: items.length + 1,
      });
    }
  }
  return items;
}

export function filterResources(all: ResourceItem[], filter: string) {
  return all.filter(({ target, title, chapterLabel }) =>
    containsResource(
      filter,
      title,
      target.displayName,
      target.block?.name,
      target.block?.source,
      target.block?.language,
      target.table?.name,
      chapterLabel,
    ),
  );
}

export function libraryPictures(assets: Asset[], targets: Target[], filter: string) {
  const used = new Set(targets.filter((t) => t.kind === 'figure').map((t) => t.assetPath));
  return assets
    .filter((asset) => containsResource(filter, asset.name, asset.path))
    .map((asset) => ({ asset, used: used.has(asset.path) }));
}

// Draft objects can already be placed in the manuscript before the first save.
export function libraryTables(paper: Paper, targets: Target[], filter: string) {
  const tables = new Map<string, ThesisTable>((paper.tables ?? []).map((table) => [table.key, table]));
  const used = new Set<string>();
  for (const target of targets) {
    if (target.kind !== 'table') continue;
    const key = target.table?.key ?? target.key;
    used.add(key);
    if (target.table && !tables.has(key)) tables.set(key, target.table);
  }
  return [...tables.values()]
    .filter((table) => containsResource(filter, table.name))
    .map((table) => ({ table, used: used.has(table.key) }));
}

export function libraryBlocks(paper: Paper, items: ResourceItem[], kind: ThesisBlock['kind'], filter: string) {
  const blocks = new Map(
    (paper.blocks ?? []).filter((block) => block.kind === kind).map((block) => [block.key, block]),
  );
  const uses = new Map<string, ResourceItem[]>();
  for (const item of items) {
    if (item.target.kind !== kind) continue;
    const block = item.target.block;
    const key = block?.key ?? item.target.key;
    if (block && !blocks.has(key)) blocks.set(key, block);
    const group = uses.get(key) ?? [];
    group.push(item);
    uses.set(key, group);
  }
  const entries = [...blocks.values()]
    .map((block) => ({ block, placements: uses.get(block.key) ?? [] }))
    .filter(
      ({ block, placements }) =>
        containsResource(filter, block.name, block.source, block.language) ||
        placements.some((item) => containsResource(filter, item.chapterLabel, item.title)),
    );
  if (kind === 'equation')
    entries.sort(
      (a, b) => (a.placements[0]?.index ?? items.length + 1) - (b.placements[0]?.index ?? items.length + 1),
    );
  return entries;
}

export function Unused({ label }: { label: string }) {
  return (
    <span className="zt-unused" role="img" aria-label={label} title={label}>
      !
    </span>
  );
}

export function ResourceLocation({ chapterLabel }: Pick<ResourceItem, 'chapterLabel'>) {
  return <small className="zt-resource-location zt-truncate">{chapterLabel}</small>;
}

export function placementHint(kind: ResourcePage, chapter: string) {
  return '单击转到“' + chapter + '”中的' + kind + '。拖到正文中可引用编号。';
}

export function resourceHint(kind: ResourcePage, name: string, insert: boolean) {
  return '单击预览' + kind + '“' + name + '”。' + (insert ? '拖到正文中可插入' + kind + '。' : '');
}

export function ResourceEmpty({
  page,
  filter,
  manuscript = false,
}: {
  page: ResourcePage;
  filter: string;
  manuscript?: boolean;
}) {
  const label = page === '公式' ? '独立公式' : page;
  let text = '暂无' + label;
  if (filter.trim()) text = manuscript ? '正文中没有匹配项' : '未找到匹配的' + label;
  else if (manuscript) text = '将' + page + '拖到编辑区即可插入';
  return (
    <div className="zt-resource-empty" role="status">
      {text}
    </div>
  );
}

export function LibraryEntry({
  kind,
  name,
  reference,
  preview,
  settings,
  used,
  children,
  detail,
}: {
  kind: '图片' | '表格' | '代码';
  name: string;
  reference?: string;
  preview: () => void;
  settings: () => void;
  used: boolean;
  children: React.ReactNode;
  detail: string;
}) {
  const classes = { 图片: 'zt-picture', 表格: 'zt-table-link', 代码: 'zt-code-link' };
  const warning = used ? '' : '正文尚未使用这' + (kind === '代码' ? '段' : '张') + kind;
  return (
    <div
      className="zt-resource-row"
      onContextMenu={(event) => {
        event.preventDefault();
        settings();
      }}
    >
      <button
        type="button"
        className={classes[kind]}
        data-guide={'place-' + kind}
        draggable={!!reference}
        title={resourceHint(kind, name, !!reference)}
        aria-label={'预览' + kind + ' ' + name}
        aria-description={warning ? detail + '，' + warning : detail}
        onClick={preview}
        onDragStart={(event) => {
          if (reference) startReferenceDrag(event, { key: reference, block: true });
        }}
      >
        <span className="zt-library-thumb">{children}</span>
        <span className="zt-resource-body">
          <span className="zt-resource-name">{name}</span>
          <small className="zt-truncate">{detail}</small>
        </span>
        {warning && <Unused label={warning} />}
      </button>
      <IconButton
        label={kind + '设置 ' + name}
        title={
          kind === '图片' ? '重命名图片，保存时同步更改文件名' : '修改' + kind + '名称和内容，所有使用处将同步更新'
        }
        onClick={settings}
      >
        <Settings size={15} />
      </IconButton>
    </div>
  );
}
