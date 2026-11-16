import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, FileText, RefreshCw, ZoomIn, ZoomOut } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { PdfViewer, type PdfViewerHandle } from "@/components/pdf/PdfViewer";
import { compileThesisProject, useThesisStore } from "@/features/zufe/store";
import { cn } from "@/lib/utils";
import { useShallow } from "zustand/react/shallow";

const StablePdfViewer = memo(PdfViewer);

/** The Oleafly PDF renderer, with a reading mode independent of left-side editing. */
export const ThesisPdfPreview = memo(function ThesisPdfPreview() {
  const state = useThesisStore(useShallow(store => ({
    projectId: store.projectId, pdfBytes: store.pdfBytes, compiling: store.compiling,
    pdfLoading: store.pdfLoading, compileError: store.compileError,
  })));
  const loading = state.compiling || state.pdfLoading;
  const [mode, setMode] = useState<"continuous" | "paged">("continuous");
  const [scale, setScale] = useState(0.8);
  const [fitWidth, setFitWidth] = useState(true);
  const [pages, setPages] = useState({ current: 1, total: 0 });
  const [pageInput, setPageInput] = useState("1");
  const viewer = useRef<PdfViewerHandle>(null);
  const scrollPane = useRef<HTMLDivElement>(null);
  const data = useMemo(() => state.pdfBytes ? new Uint8Array(state.pdfBytes) : null, [state.pdfBytes]);
  const fitToWidth = useCallback(() => {
    const next = viewer.current?.getFitScale("width");
    if (next && Number.isFinite(next) && next > 0) {
      setScale(current => Math.abs(current - next) < 0.0001 ? current : next);
    }
  }, []);
  useLayoutEffect(() => { setPages({ current: 1, total: 0 }); setPageInput("1"); setFitWidth(true); }, [state.projectId]);
  useEffect(() => setPageInput(String(pages.current)), [pages.current]);
  useEffect(() => {
    if (!fitWidth) return;
    fitToWidth();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(fitToWidth) : null;
    if (scrollPane.current) observer?.observe(scrollPane.current);
    window.addEventListener("resize", fitToWidth);
    return () => { observer?.disconnect(); window.removeEventListener("resize", fitToWidth); };
  }, [fitWidth, fitToWidth, pages.current, pages.total, state.projectId]);
  const onPageChange = useCallback((current: number, total: number) => setPages({ current, total }), []);
  const onLoadStateChange = useCallback((load: { status: string }) => { if (fitWidth && load.status === "ready") fitToWidth(); }, [fitWidth, fitToWidth]);
  const zoom = (delta: number) => {
    setFitWidth(false);
    setScale(current => Math.max(0.3, Math.min(2, current + delta)));
  };
  const compile = () => void compileThesisProject().catch(error => toast.error(String(error)));
  const goto = (page: number) => {
    if (!Number.isFinite(page) || !pages.total) return;
    const target = Math.max(1, Math.min(pages.total, Math.floor(page)));
    setPageInput(String(target));
    viewer.current?.gotoPage(target);
  };
  const submitPage = () => {
    const page = Number(pageInput);
    if (pageInput.trim() && Number.isFinite(page)) goto(page);
    else setPageInput(String(pages.current));
  };
  return <section className="flex min-h-0 flex-1 flex-col bg-muted/40" aria-label="PDF 预览">
    <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-2 border-b bg-background px-2 py-1 text-xs">
      <span className="mr-auto shrink-0 pl-1 font-medium">PDF 预览</span>
      <div className="flex shrink-0 items-center rounded-md bg-muted p-0.5" role="group" aria-label="PDF 阅读方式">
        {([["continuous", "滚动", "连续滚动"], ["paged", "翻页", "单页翻页"]] as const).map(([value, label, description]) => <button key={value} type="button" aria-label={description} aria-pressed={mode === value} className={cn("rounded px-2 py-1 text-xs transition-colors", mode === value ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")} onClick={() => setMode(value)}>{label}</button>)}
      </div>
      <Tooltip label="重新排版"><Button size="icon" className="size-7" variant="ghost" disabled={state.compiling} onClick={compile} aria-label="重新排版"><RefreshCw className={cn(state.compiling && "animate-spin")} /></Button></Tooltip>
    </div>
    {state.compileError && <div role="alert" className="shrink-0 border-b bg-destructive/5 px-3 py-2 text-xs text-destructive">{state.compileError}</div>}
    <div ref={scrollPane} className="relative min-h-0 flex-1 overflow-auto overscroll-contain" data-testid="thesis-pdf-scroll-pane">
      {data ? <StablePdfViewer key={state.projectId} ref={viewer} data={data} scale={scale} layout={mode === "paged" ? "paged" : "single"} documentIdentity={state.projectId ?? "thesis-preview"} onPageChange={onPageChange} onLoadStateChange={onLoadStateChange} /> : <div className="flex h-full min-h-48 flex-col items-center justify-center gap-3 p-5 text-center text-sm text-muted-foreground"><FileText className="size-8 opacity-40" /><p>{loading ? "正在生成预览…" : "排版后将在这里显示论文"}</p>{!loading && <Button size="sm" variant="outline" onClick={compile}>生成预览</Button>}</div>}
    </div>
    <div className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-1 border-t bg-background px-2 py-1 text-xs text-muted-foreground">
      <div className="flex items-center gap-0.5">
        <Button size="icon" className="size-7" variant="ghost" disabled={!data || scale <= 0.3} onClick={() => zoom(-0.1)} aria-label="缩小预览"><ZoomOut /></Button>
        <Tooltip label="适合宽度"><button type="button" className="w-11 rounded py-1 text-center tabular-nums hover:bg-accent disabled:opacity-40" disabled={!data} aria-label="适合宽度" aria-pressed={fitWidth} onClick={() => { setFitWidth(true); fitToWidth(); }}>{Math.round(scale * 100)}%</button></Tooltip>
        <Button size="icon" className="size-7" variant="ghost" disabled={!data || scale >= 2} onClick={() => zoom(0.1)} aria-label="放大预览"><ZoomIn /></Button>
      </div>
      <div className="flex items-center gap-1">
        <Button size="icon" className="size-7" variant="ghost" disabled={!pages.total || pages.current <= 1} aria-label="上一页" onClick={() => goto(pages.current - 1)}><ChevronLeft /></Button>
        <input aria-label="PDF 页码" type="text" inputMode="numeric" className="h-6 w-9 rounded border bg-background px-1 text-center tabular-nums text-foreground disabled:opacity-40" disabled={!pages.total} value={pageInput} onChange={event => setPageInput(event.target.value)} onBlur={submitPage} onKeyDown={event => { if (event.key === "Enter") { event.preventDefault(); submitPage(); } }} />
        <span aria-label="PDF 总页数" className="whitespace-nowrap tabular-nums">/ {pages.total || "—"}</span>
        <Button size="icon" className="size-7" variant="ghost" disabled={!pages.total || pages.current >= pages.total} aria-label="下一页" onClick={() => goto(pages.current + 1)}><ChevronRight /></Button>
      </div>
    </div>
  </section>;
});
