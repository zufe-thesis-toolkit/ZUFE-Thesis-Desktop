import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { getDocument, GlobalWorkerOptions, PDFWorker, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import { followOffset, manuscriptLocation, type Location } from './sync';
import type { PreviewProps } from './props';
import '../../src/browser/preview.css';

GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.mjs', document.baseURI).href;

function Sheet({ pdf, num, width }: { pdf: PDFDocumentProxy; num: number; width: number }) {
  const node = useRef<HTMLDivElement>(null);
  const [visible, show] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => show(entry.isIntersecting), { rootMargin: '45px' });
    observer.observe(node.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const host = node.current!;
    if (!visible) {
      host.replaceChildren();
      return;
    }
    let cancelled = false;
    let task: RenderTask | undefined;
    async function paint() {
      const page = await pdf.getPage(num);
      if (cancelled) return;
      const density = Math.min(window.devicePixelRatio || 1, 2.5, 3000 / width);
      const viewport = page.getViewport({ scale: (width * density) / page.getViewport({ scale: 1 }).width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      task = page.render({ canvas, viewport });
      await task.promise;
      if (!cancelled) host.replaceChildren(canvas);
    }
    void paint().catch((e) => {
      if (!cancelled) {
        host.textContent = '本页显示失败';
        console.error(e);
      }
    });
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, num, width, visible]);
  return <div ref={node} className="zp-sheet" aria-label={'第 ' + num + ' 页'} style={{ width }} />;
}

const normalize = (s: string) => s.replace(/^\s*\d+(?:\.\d+)*\s+/, '').replace(/\s/g, '');
async function resolveChapter(pdf: PDFDocumentProxy, title: string): Promise<number | undefined> {
  if (title === '__cover__') return 1;
  // Graduate templates may omit the declaration and move the title pages.
  if (title === '__english__') return Math.max(1, ((await resolveChapter(pdf, '摘要')) ?? 2) - 1);
  const match = normalize(title);
  if (!match) return;
  const outline = await pdf.getOutline();
  const items = [...(outline || [])];
  for (const item of items) {
    items.push(...item.items);
    if (!normalize(item.title).endsWith(match) || !item.dest) continue;
    const dest = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest;
    if (dest?.[0] != null) return 1 + (typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0]));
  }
}

const coverLabels: Record<string, RegExp> = {
  author: /姓名/,
  'student-id': /学号/,
  supervisor: /指导教师/,
  major: /专业/,
  department: /所在学院/,
  class: /班级/,
  date: /年\d+月/,
  'date-cn': /年\d+月/,
};
// Resolve against the PDF itself. A long abstract may move the keywords onto
// the next page, and undergraduate abstracts often share a single page.
async function locate(
  pdf: PDFDocumentProxy,
  jump: NonNullable<PreviewProps['jump']>,
  active: () => boolean,
  previous?: Location,
) {
  if (jump.trail) {
    const result = await manuscriptLocation(pdf, jump, active, previous);
    if (result) return result;
  }
  const { title, field, value } = jump;
  const keyword = field === 'keywords-cn' || field === 'keywords-en';
  const english = field === 'keywords-en';
  const start = await resolveChapter(pdf, keyword ? (english ? 'Abstract' : '摘要') : title);
  if (!field) return { num: start, ratio: 0 };
  const label = keyword ? (english ? /keywords[:：]/i : /关键词[:：]/) : coverLabels[field];
  const needle = value?.replace(/\s/g, '');
  if (!label && !needle) return { num: start, ratio: 0 };
  const end = keyword
    ? Math.min(pdf.numPages, (await resolveChapter(pdf, english ? '目录' : 'Abstract')) ?? (start ?? 1) + 6)
    : (start ?? 1);
  for (let num = start ?? 1; num <= end; num++) {
    const page = await pdf.getPage(num);
    const text = await page.getTextContent();
    let line = '';
    for (const item of text.items) {
      if (!('str' in item)) continue;
      line += item.str.replace(/\s/g, '');
      if (label?.test(line) || (!label && needle && line.includes(needle))) {
        return { num, ratio: 1 - item.transform[5] / page.view[3] };
      }
      line = line.slice(-Math.max(48, needle?.length ?? 0));
    }
  }
  return { num: start, ratio: 0 };
}
function decode(value: string) {
  const typed = Uint8Array as typeof Uint8Array & { fromBase64?: (text: string) => Uint8Array };
  return typed.fromBase64?.(value) ?? Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}

export function Preview({ pdf: encoded, synchronized, jump, zoom }: PreviewProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const [documentState, setDocument] = useState<{ pdf: PDFDocumentProxy; encoded: string }>();
  const pdf = documentState?.pdf;
  const lastMatch = useRef<{ section: string; line: number; point: Location } | undefined>(undefined);
  const aligned = useRef<PreviewProps['jump']>(undefined);
  const [error, setError] = useState(false);
  const [box, setBox] = useState({ width: 440, height: 700 });
  const [custom, setCustom] = useState<number>();
  const [mode, setMode] = useState(zoom);
  const [current, setCurrent] = useState(1);
  const [typed, setTyped] = useState<string>();
  const manual = useRef<PreviewProps['jump']>(undefined);
  const userScrolled = () => {
    manual.current = jump;
  };
  const pages = pdf?.numPages ?? 0;
  const full = 794;
  const width = Math.max(
    160,
    Math.round(
      custom ??
        (mode === '100'
          ? full
          : mode === 'page'
            ? Math.min(box.width - 40, (box.height - 40) / Math.SQRT2)
            : box.width - 40),
    ),
  );
  const worker = useRef<PDFWorker | undefined>(undefined);
  useEffect(() => {
    const active = (worker.current = new PDFWorker());
    return () => active.destroy();
  }, []);
  const previous = useRef(width);
  useEffect(() => {
    const node = viewport.current!;
    const observer = new ResizeObserver(() => setBox({ width: node.clientWidth, height: node.clientHeight }));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    setMode(zoom);
    setCustom(undefined);
  }, [zoom]);
  useLayoutEffect(() => {
    const el = viewport.current!;
    if (width !== previous.current)
      el.scrollTop *= (width * Math.SQRT2 + 15) / (previous.current * Math.SQRT2 + 15);
    previous.current = width;
  }, [width]);
  // The previous pages stay visible (and scrollable) while the next PDF
  // loads. Reuse the worker and destroy the previous document once replaced.
  useEffect(
    () => () => {
      if (pdf) void pdf.loadingTask.destroy();
    },
    [pdf],
  );
  useEffect(() => {
    if (!encoded) {
      setDocument(undefined);
      return;
    }
    let active = true;
    let ready = false;
    const task = getDocument({
      data: decode(encoded),
      worker: worker.current,
      wasmUrl: new URL('./wasm/', document.baseURI).href,
      standardFontDataUrl: new URL('./standard_fonts/', document.baseURI).href,
    });
    void task.promise
      .then((doc) => {
        if (active) {
          ready = true;
          setError(false);
          setDocument({ pdf: doc, encoded });
        }
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
      if (!ready) void task.destroy();
    };
  }, [encoded]);
  const go = (n: number) => {
    if (!pages || !Number.isFinite(n)) return;
    const target = Math.max(1, Math.min(Math.floor(n), pages));
    const el = viewport.current!;
    const child = el.children[target - 1] as HTMLElement | undefined;
    if (child) el.scrollTop = child.offsetTop - 16;
    setCurrent(target);
  };
  // A jump must not search the previous PDF (or an intermediate typing
  // frame). PDF.js also loads the new document asynchronously after compilation.
  const ready = synchronized && documentState?.encoded === encoded;
  useLayoutEffect(() => {
    if (!pdf || !jump || manual.current === jump || aligned.current === jump) return;
    const editing = !!jump.anchors || !!jump.field;
    if (!ready && editing) return;
    let active = true;
    const valid = () => active && manual.current !== jump;
    const section = JSON.stringify(jump.trail ?? jump.title);
    const last = lastMatch.current;
    const previous =
      jump.line !== undefined && last?.section === section && Math.abs(jump.line - last.line) <= 2
        ? last.point
        : undefined;
    void locate(pdf, jump, valid, previous)
      .then((target) => {
        const el = viewport.current;
        if (!valid() || !target.num || !el) return;
        const sheet = el.children[target.num - 1] as HTMLElement | undefined;
        if (!sheet) return;
        const point: Location = { ...target, num: target.num };
        const offset = followOffset(el, sheet, point, editing);
        if (jump.line !== undefined && !point.fallback) lastMatch.current = { section, line: jump.line, point };
        else if (!jump.anchors) lastMatch.current = undefined;
        if (ready) aligned.current = jump;
        if (offset !== undefined) el.scrollTop = offset;
      })
      .catch(() => {
        /* The PDF was replaced while resolving a bookmark. */
      });
    return () => {
      active = false;
    };
  }, [pdf, jump, ready]);
  const adjust = (step: number) => setCustom(Math.min(2 * full, Math.max(200, width + step * 0.1 * full)));
  return (
    <section className="zp-preview" aria-label="PDF 预览">
      <header onPointerDown={userScrolled}>
        <span className="zp-title">
          <i className="codicon codicon-file-pdf" />
          PDF 预览
        </span>
        <div>
          <button
            title="上一页"
            disabled={current <= 1}
            onClick={() => {
              userScrolled();
              go(current - 1);
            }}
          >
            <i className="codicon codicon-arrow-up" />
          </button>
          <input
            aria-label="跳转到页"
            inputMode="numeric"
            value={typed ?? (pages ? current : 0)}
            disabled={!pages}
            onChange={(e) => setTyped(e.target.value.replace(/\D/g, ''))}
            onFocus={(e) => e.target.select()}
            onBlur={() => {
              if (typed) {
                userScrolled();
                go(Number(typed));
              }
              setTyped(undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
          <span>/ {pages}</span>
          <button
            title="下一页"
            disabled={current >= pages}
            onClick={() => {
              userScrolled();
              go(current + 1);
            }}
          >
            <i className="codicon codicon-arrow-down" />
          </button>
        </div>
        <div>
          <button title="缩小" onClick={() => adjust(-1)}>
            <i className="codicon codicon-remove" />
          </button>
          <button
            title="适应宽度"
            onClick={() => {
              setCustom(undefined);
              setMode('width');
            }}
          >
            {Math.round((100 * width) / full)}%
          </button>
          <button title="放大" onClick={() => adjust(1)}>
            <i className="codicon codicon-add" />
          </button>
          <button
            title={mode === 'page' ? '适应宽度' : '显示整页'}
            onClick={() => {
              setCustom(undefined);
              setMode(mode === 'page' ? 'width' : 'page');
            }}
          >
            {mode === 'page' ? (
              <i className="codicon codicon-screen-normal" />
            ) : (
              <i className="codicon codicon-screen-full" />
            )}
          </button>
        </div>
      </header>
      <div
        className="zp-pages"
        ref={viewport}
        onWheel={userScrolled}
        onPointerDown={userScrolled}
        onTouchStart={userScrolled}
        onScroll={(e) => {
          if (pages)
            setCurrent(
              Math.max(
                1,
                Math.min(
                  pages,
                  1 + Math.floor((e.currentTarget.scrollTop + 0.33 * box.height) / (width * Math.SQRT2 + 15)),
                ),
              ),
            );
        }}
      >
        {pdf ? (
          Array.from({ length: pages }, (_, i) => <Sheet key={i} num={i + 1} width={width} pdf={pdf} />)
        ) : (
          <div className="zp-empty">
            <FileText size={32} strokeWidth={1.2} />
            {error ? '暂时无法显示 PDF' : '等待论文排版'}
          </div>
        )}
      </div>
    </section>
  );
}
