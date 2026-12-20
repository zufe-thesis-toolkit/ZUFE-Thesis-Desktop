import * as React from 'react';
import katex from 'katex';
import { Plus } from 'lucide-react';
import { codeBlocks, inlineEquations, newKey, visibleChapters } from '../common/document';
import { captionAt, labeled } from '../common/code-blocks';
import { nativeMath } from '../common/equations';
import type { Chapter, Paper, Target } from '../common/protocol';
import { languageLabel } from './CodeLibrary';
import { Modal } from './ui';

export const resourcePages = ['图片', '表格', '公式', '代码'] as const;
export type ResourcePage = (typeof resourcePages)[number];
export type ResourceItem = {
  page: ResourcePage;
  chapter: Chapter;
  line: number;
  column?: number;
  title: string;
  target?: Target;
  source?: string;
  language?: string;
  inline?: boolean;
};

type Payload = { key: string; image: boolean } | { text: string };

export function startReferenceDrag(event: React.DragEvent, payload: Payload) {
  event.dataTransfer.effectAllowed = 'copy';
  event.dataTransfer.setData('application/x-zufe-reference', JSON.stringify(payload));
}

function equation(text: string, inline: boolean) {
  return inline ? '$' + text + '$' : '\n\n$$\n' + text + '\n$$ {#' + newKey('equation') + '}\n\n';
}

// Dragging a library item creates a new object. Dragging a numbered item from
// the manuscript references the existing object and preserves its label.
export function resourcePayload(item: ResourceItem, copy: boolean): Payload {
  if (!copy && item.target) return { key: item.target.key, image: false };
  if (item.page === '公式') return { text: equation(item.title, !!item.inline) };
  let body = item.source ?? '';
  if (item.target || item.page === '代码') {
    body = body.replace(labeled, '');
    if (/\n:\s+[^\n]+$/.test(body)) body += ' {#' + newKey(item.page === '代码' ? 'code' : 'table') + '}';
  }
  return { text: '\n\n' + body + '\n\n' };
}

function tableAt(lines: string[], line: number) {
  const start = line - 1;
  let end = start + 1;
  while (end < lines.length && lines[end].includes('|') && !/^:\s/.test(lines[end])) end++;
  const caption = captionAt(lines, end);
  if (caption) end = caption.index + 1;
  return lines.slice(start, end).join('\n');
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
    if (page === '代码') {
      const lines = chapter.text.split('\n');
      const keyed = new Map(targets.map((t) => [t.line, t]));
      return codeBlocks(chapter).map((block) => ({
        page,
        chapter,
        line: block.line,
        target: keyed.get(block.line),
        language: languageLabel(block.language),
        title: block.title || block.text.trim().split('\n', 1)[0] || '空代码块',
        source: lines.slice(block.line - 1, block.endLine).join('\n'),
      }));
    }
    const lines = page === '表格' ? chapter.text.split('\n') : [];
    const rows: ResourceItem[] = targets.map((target) => ({
      page,
      chapter,
      line: target.line ?? 1,
      target,
      title: target.title,
      source: page === '表格' ? tableAt(lines, target.line ?? 1) : undefined,
    }));
    if (page === '公式') {
      for (const { tex, line, column } of inlineEquations(chapter)) {
        rows.push({ page, chapter, line, column, title: tex, inline: true });
      }
    }
    return rows.sort((a, b) => a.line - b.line);
  });
}

// Number the original document first, so a filtered result keeps its place.
// The upper list shows one reusable copy of each source, regardless of label.
export function filterResources(all: ResourceItem[], filter: string) {
  const query = filter.trim().toLowerCase();
  const library = new Map<string, ResourceItem>();
  const rows: { item: ResourceItem; index: number }[] = [];
  let position = 0;
  for (const item of all) {
    if (!item.chapter.detached) position++;
    if (
      query &&
      ![item.title, item.source, item.target?.key, item.target?.assetPath, item.chapter.title, item.language]
        .join(' ')
        .toLowerCase()
        .includes(query)
    )
      continue;
    if (!item.chapter.detached) rows.push({ item, index: position });
    if (item.page === '图片') continue;
    const key = item.source?.replace(labeled, '') ?? (item.inline ? 'inline:' : 'block:') + item.title;
    if (!library.has(key)) library.set(key, item);
  }
  return { resources: [...library.values()], rows };
}

export const Formula = React.memo(function Formula({ tex, inline }: { tex: string; inline?: boolean }) {
  const ref = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    const node = ref.current!;
    try {
      katex.render(tex, node, {
        displayMode: !inline,
        throwOnError: true,
        trust: false,
        maxSize: 8,
        maxExpand: 500,
        strict: 'ignore',
      });
    } catch {
      // Partially typed input and unsupported extensions should remain legible.
      node.textContent = tex;
    }
  }, [tex, inline]);
  return <span ref={ref} className="zt-equation-preview" title={tex} />;
});

export function NewFormula({ readOnly, insert }: { readOnly: boolean; insert: (value: string) => void }) {
  const [open, show] = React.useState(false);
  const [inline, setInline] = React.useState(false);
  const [source, edit] = React.useState('');
  const [error, report] = React.useState('');
  const tex = source.trim();
  return (
    <>
      <button
        type="button"
        className="zt-add"
        disabled={readOnly}
        onClick={() => {
          report('');
          edit('');
          show(true);
        }}
      >
        <Plus size={14} />
        插入公式
      </button>
      {open && (
        <Modal title="插入公式" onClose={() => show(false)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              try {
                if (inline && tex.includes('\n')) throw new Error();
                nativeMath(tex);
              } catch {
                report('请检查公式内容。只需输入 LaTeX 公式，无需输入美元符号。');
                return;
              }
              show(false);
              insert(equation(tex, inline));
            }}
          >
            <div className="zt-modal-body zt-stack">
              <label className="zt-field">
                显示方式
                <select
                  value={inline ? 'inline' : 'block'}
                  onChange={(e) => setInline(e.currentTarget.value === 'inline')}
                >
                  <option value="block">独立公式（带编号）</option>
                  <option value="inline">行内公式</option>
                </select>
              </label>
              <label className="zt-field">
                LaTeX 公式
                <textarea
                  data-focus
                  rows={3}
                  spellCheck={false}
                  placeholder="E = mc^2"
                  required
                  value={source}
                  onChange={(e) => {
                    edit(e.currentTarget.value);
                    report('');
                  }}
                />
              </label>
              {tex && <Formula tex={tex} inline={inline} />}
              {error && (
                <p role="alert" className="zt-error">
                  {error}
                </p>
              )}
            </div>
            <footer>
              <button type="button" onClick={() => show(false)}>
                取消
              </button>
              <button type="submit" className="zt-primary" disabled={!tex}>
                插入
              </button>
            </footer>
          </form>
        </Modal>
      )}
    </>
  );
}

export function Unused({ label }: { label: string }) {
  return (
    <span className="zt-unused" role="img" aria-label={label} title={label}>
      !
    </span>
  );
}
