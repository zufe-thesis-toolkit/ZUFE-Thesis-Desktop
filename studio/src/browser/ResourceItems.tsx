import * as React from 'react';
import { Settings } from 'lucide-react';
import { codeBlocks, newKey, visibleChapters } from '../common/document';
import { labeled } from '../common/code-blocks';
import { chapterLabel } from '../common/numbering';
import type { Chapter, Paper, Target, ThesisTable } from '../common/protocol';
import { languageLabel } from './CodeLibrary';
import { IconButton } from './ui';

export const resourcePages = ['图片', '表格', '公式', '代码'] as const;
export type ResourcePage = (typeof resourcePages)[number];
export type ResourceItem = {
  page: ResourcePage;
  chapter: Chapter;
  chapterLabel: string;
  line: number;
  title: string;
  target?: Target;
  source?: string;
  language?: string;
};

type Payload = { key: string; image: boolean } | { key: string; table: true } | { text: string };

export function startReferenceDrag(event: React.DragEvent, payload: Payload) {
  event.dataTransfer.effectAllowed = 'copy';
  event.dataTransfer.setData('application/x-zufe-reference', JSON.stringify(payload));
}

export function libraryPayload(kind: '图片' | '表格', key: string): Payload {
  return kind === '表格' ? { key, table: true } : { key, image: true };
}

// Manuscript rows reference their exact occurrence. An uncaptioned code
// block has no label, so dragging it always copies the original source.
export function resourcePayload(item: ResourceItem, copy: boolean): Payload {
  if (item.page === '代码' && (copy || !item.target)) {
    let body = (item.source ?? '').replace(labeled, '');
    if (/\n:\s+[^\n]+$/.test(body)) body += ' {#' + newKey('code') + '}';
    return { text: '\n\n' + body + '\n\n' };
  }
  return { key: item.target!.key, image: false };
}

const kinds = { 图片: 'figure', 表格: 'table', 公式: 'equation', 代码: 'code' } as const;

export function resourceItems(paper: Paper, targets: Target[], page: ResourcePage) {
  const byChapter = new Map<string, Target[]>();
  for (const target of targets) {
    if (target.kind !== kinds[page] || !target.chapterId) continue;
    const items = byChapter.get(target.chapterId) ?? [];
    items.push(target);
    byChapter.set(target.chapterId, items);
  }
  const ordered = visibleChapters(paper);
  if (page === '代码') ordered.push(...paper.chapters.filter((c) => c.detached));
  return ordered.flatMap((chapter): ResourceItem[] => {
    const targets = byChapter.get(chapter.id) ?? [];
    const title = targets[0]?.chapterLabel ?? chapterLabel(paper, chapter);
    if (page === '代码') {
      const lines = chapter.text.split('\n');
      const keyed = new Map(targets.map((t) => [t.line, t]));
      return codeBlocks(chapter).map((block) => ({
        page,
        chapter,
        chapterLabel: title,
        line: block.line,
        target: keyed.get(block.line),
        language: languageLabel(block.language),
        title: block.title || block.text.trim().split('\n', 1)[0] || '空代码块',
        source: lines.slice(block.line - 1, block.endLine).join('\n'),
      }));
    }
    return targets
      .map((target) => ({
        page,
        chapter,
        chapterLabel: title,
        line: target.line ?? 1,
        target,
        title: target.title,
      }))
      .sort((a, b) => a.line - b.line);
  });
}

// Number before filtering. The manuscript keeps repeated uses of the same
// object. The code library holds one reusable copy of each distinct source.
export function filterResources(all: ResourceItem[], filter: string) {
  const query = filter.trim().toLowerCase();
  const library = new Map<string, ResourceItem>();
  const rows: { item: ResourceItem; index: number }[] = [];
  let position = 0;
  for (const item of all) {
    if (!item.chapter.detached) position++;
    const { target } = item;
    if (
      query &&
      ![
        item.title,
        item.source,
        target && '@' + target.key,
        target?.assetPath,
        target?.table?.name,
        target?.table && '@' + target.table.key,
        item.chapterLabel,
        item.language,
      ].some((field) => field?.toLowerCase().includes(query))
    )
      continue;
    if (!item.chapter.detached) rows.push({ item, index: position });
    if (item.page !== '代码' || !item.source) continue;
    const key = item.source.replace(labeled, '');
    if (!library.has(key)) library.set(key, item);
  }
  return { resources: [...library.values()], rows };
}

export function libraryTables(paper: Paper, targets: Target[], filter: string) {
  const tables = new Map<string, ThesisTable>((paper.tables ?? []).map((table) => [table.key, table]));
  const used = new Set<string>();
  for (const target of targets) {
    if (target.kind !== 'table') continue;
    const key = target.table?.key ?? target.key;
    used.add(key);
    if (target.table && !tables.has(key)) tables.set(key, target.table);
  }
  const query = filter.trim().toLowerCase();
  return [...tables.values()]
    .filter((table) => [table.name, '@' + table.key].some((part) => part.toLowerCase().includes(query)))
    .map((table) => ({ table, used: used.has(table.key) }));
}

export function Unused({ label }: { label: string }) {
  return (
    <span className="zt-unused" role="img" aria-label={label} title={label}>
      !
    </span>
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
}: {
  kind: '图片' | '表格';
  name: string;
  reference?: string;
  preview: () => void;
  settings: () => void;
  used: boolean;
  children: React.ReactNode;
}) {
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
        className={kind === '图片' ? 'zt-picture' : 'zt-table-link'}
        draggable={!!reference}
        title={'预览「' + name + '」' + (reference ? ' · 拖到编辑区或输入 @' + reference + ' 插入' : '')}
        aria-label={'预览' + kind + ' ' + name}
        onClick={preview}
        onDragStart={(event) => {
          if (reference) startReferenceDrag(event, libraryPayload(kind, reference));
        }}
      >
        <span className="zt-library-thumb">{children}</span>
        <span className="zt-resource-body">
          <span className="zt-resource-name">{name}</span>
          {reference && <small className="zt-resource-key">@{reference}</small>}
        </span>
        {!used && <Unused label={'正文尚未使用这张' + kind} />}
      </button>
      <IconButton label={kind + '设置 ' + name} onClick={settings}>
        <Settings size={15} />
      </IconButton>
    </div>
  );
}
