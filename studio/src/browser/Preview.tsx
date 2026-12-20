import { useEffect, useRef, useState } from 'react';
import { FileText } from 'lucide-react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import type { PreviewProps } from './props';
import '../../src/browser/preview.css';

GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.min.mjs', document.baseURI).href;

function Sheet({ pdf, num, width }: { pdf: PDFDocumentProxy; num: number; width: number }) {
  const node = useRef<HTMLDivElement>(null);
  const [visible, show] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => show(entry.isIntersecting), { rootMargin: '700px' });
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
async function resolveChapter(pdf: PDFDocumentProxy, title: string) {
  if (title === '__cover__') return 1;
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

export function Preview({ pdf: encoded, page, jump, zoom }: PreviewProps) {
  const viewport = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [error, setError] = useState(false);
  const [box, setBox] = useState({ width: 440, height: 700 });
  const [custom, setCustom] = useState<number>();
  const [mode, setMode] = useState(zoom);
  const [current, setCurrent] = useState(1);
  const [typed, setTyped] = useState<string>();
  const lastJump = useRef<object | undefined>(undefined);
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
  useEffect(() => {
    const el = viewport.current!;
    if (width !== previous.current)
      el.scrollTop *= (width * Math.SQRT2 + 15) / (previous.current * Math.SQRT2 + 15);
    previous.current = width;
  }, [width]);
  // The previous pages stay visible (and scrollable) while the next PDF
  // loads. Release their worker only after React has replaced those pages.
  useEffect(
    () => () => {
      if (pdf) void pdf.loadingTask.destroy();
    },
    [pdf],
  );
  useEffect(() => {
    if (!encoded) {
      setPdf(undefined);
      return;
    }
    let active = true;
    let ready = false;
    const task = getDocument({
      data: Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)),
      wasmUrl: new URL('./wasm/', document.baseURI).href,
      standardFontDataUrl: new URL('./standard_fonts/', document.baseURI).href,
    });
    void task.promise
      .then((doc) => {
        if (active) {
          ready = true;
          setError(false);
          setPdf(doc);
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
  useEffect(() => {
    if (page) go(page);
  }, [page]);
  useEffect(() => {
    if (!pdf || !jump || lastJump.current === jump) return;
    let active = true;
    void resolveChapter(pdf, jump.title)
      .then((n) => {
        if (active && n) {
          go(n);
          lastJump.current = jump;
        }
      })
      .catch(() => {
        /* canceled during recompile */
      });
    return () => {
      active = false;
    };
  }, [pdf, jump]);
  const adjust = (step: number) => setCustom(Math.min(2 * full, Math.max(200, width + step * 0.1 * full)));
  return (
    <section className="zp-preview" aria-label="PDF 预览">
      <header>
        <span className="zp-title">
          <i className="codicon codicon-file-pdf" />
          PDF 预览
        </span>
        <div>
          <button title="上一页" disabled={current <= 1} onClick={() => go(current - 1)}>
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
              if (typed) go(Number(typed));
              setTyped(undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
          <span>/ {pages}</span>
          <button title="下一页" disabled={current >= pages} onClick={() => go(current + 1)}>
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
