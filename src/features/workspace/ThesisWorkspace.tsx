import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  ArrowLeft,
  BookOpen,
  Check,
  Download,
  Loader2,
  Library,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Save,
  Settings,
} from "lucide-react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { ThesisPdfPreview } from "./ThesisPdfPreview";
import { ThesisHost } from "@/features/zufe/ThesisHost";
import { ThesisOutline } from "@/features/zufe/ThesisOutline";
import {
  compileThesisProject,
  requestThesisDialog,
  saveThesisProject,
  useThesisStore,
} from "@/features/zufe/store";
import { cn } from "@/lib/utils";

export function ThesisWorkspace({
  onHome,
  onSettings,
  busy,
}: Readonly<{ onHome: () => void; onSettings: () => void; busy: boolean }>) {
  const state = useThesisStore(useShallow(store => ({
    projectId: store.projectId, hasProject: !!store.session,
    title: store.session?.project.info.title, dirty: store.dirty, saving: store.saving,
    error: store.error, compileError: store.compileError,
  })));
  const [sidebar, setSidebar] = useState(true);
  const [preview, setPreview] = useState(false);
  if (!state.hasProject || !state.projectId) return null;
  const save = () =>
    void saveThesisProject()
      .then(() => toast.success("论文已保存"))
      .catch((cause) => toast.error(String(cause)));
  const saved = !state.dirty && !state.saving;
  return (
    <>
      <header
        className="zufe-titlebar flex h-12 shrink-0 items-center gap-2 border-b bg-background px-2.5"
        data-tauri-drag-region
      >
        <Tooltip label="返回我的论文">
          <Button
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label="返回我的论文"
            disabled={busy}
            onClick={onHome}
          >
            <ArrowLeft />
          </Button>
        </Tooltip>
        <img src="/brand/app-icon.png" alt="" className="size-6 rounded-md" />
        <span className="min-w-0 max-w-[38vw] truncate text-sm font-medium">
          {state.title || "未命名论文"}
        </span>
        <output
          className={cn(
            "hidden items-center gap-1 text-xs sm:flex",
            state.error ? "text-destructive" : "text-muted-foreground",
          )}
          aria-live="polite"
        >
          {state.saving ? (
            <Loader2 className="size-3 animate-spin" />
          ) : saved ? (
            <Check className="size-3" />
          ) : null}
          {state.error ? "保存失败" : state.saving ? "正在保存" : saved ? "已保存" : "正在编辑"}
        </output>
        <span className="flex-1" />
        <Button size="sm" variant="outline" onClick={() => requestThesisDialog("resources")}><Library className="size-4" />资源与文献</Button>
        <Tooltip label="保存 · ⌘/Ctrl S">
          <Button
            size="icon"
            variant="ghost"
            className="size-8"
            onClick={save}
            aria-label="保存论文"
          >
            <Save />
          </Button>
        </Tooltip>
        <Tooltip label={preview ? "收起 PDF 预览" : "显示 PDF 预览"}>
          <Button
            size="icon"
            variant={preview ? "secondary" : "ghost"}
            className="size-8"
            onClick={() => {
              if (!preview && window.innerWidth < 1080) setSidebar(false);
              setPreview(!preview);
            }}
            aria-label={preview ? "收起 PDF 预览" : "显示 PDF 预览"}
          >
            {preview ? <PanelRightClose /> : <PanelRightOpen />}
          </Button>
        </Tooltip>
        <Button size="sm" onClick={() => requestThesisDialog("export")}>
          <Download />
          导出 PDF
        </Button>
        <Tooltip label="设置">
          <Button
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label="设置"
            onClick={onSettings}
          >
            <Settings />
          </Button>
        </Tooltip>
      </header>
      {state.error && (
        <div
          role="alert"
          className="flex shrink-0 items-center gap-3 border-b border-destructive/20 bg-destructive/5 px-4 py-2 text-xs text-destructive"
        >
          <span className="flex-1">{state.error}</span>
          <Button size="xs" variant="outline" onClick={save}>
            重试保存
          </Button>
        </div>
      )}
      {state.compileError && !preview && (
        <div
          role="alert"
          className="flex items-center gap-2 border-b bg-destructive/5 px-4 py-2 text-xs text-destructive"
        >
          <span className="flex-1">排版暂未更新：{state.compileError}</span>
          <Button size="xs" variant="outline" onClick={() => requestThesisDialog("fonts")}>
            检查字体
          </Button>
          <RetryCompilation />
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {sidebar && (
          <aside
            className="flex w-60 shrink-0 flex-col border-r border-sidebar-border bg-sidebar"
            aria-label="论文导航"
          >
            <div className="flex h-10 shrink-0 items-center gap-2 border-b border-sidebar-border px-3 text-xs font-medium">
              <BookOpen className="size-3.5 text-muted-foreground" />
              论文工作区
            </div>
            <div className="min-h-0 flex-1 overflow-auto">
              <ThesisOutline />
            </div>
            <div className="border-t border-sidebar-border px-3 py-3 text-[0.6875rem] leading-relaxed text-muted-foreground">
              按学校模板自动排版
              <br />
              匿名版本可在导出时选择
            </div>
          </aside>
        )}
        <Group orientation="horizontal" className="min-w-0 flex-1">
          <Panel id="writing" defaultSize="60%" minSize={360} className="flex min-h-0 flex-col">
            <div className="flex h-10 shrink-0 items-center gap-2 border-b bg-background px-2">
              <Tooltip label={sidebar ? "收起论文导航" : "展开论文导航"}>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-7"
                  aria-label={sidebar ? "收起论文导航" : "展开论文导航"}
                  onClick={() => {
                    if (!sidebar && window.innerWidth < 1080) setPreview(false);
                    setSidebar(!sidebar);
                  }}
                >
                  {sidebar ? <PanelLeftClose /> : <PanelLeftOpen />}
                </Button>
              </Tooltip>
              <span className="text-xs font-medium">可视编辑</span>
              <CompilationStatus />
            </div>
            <ThesisHost projectId={state.projectId} />
          </Panel>
          {preview && (
            <>
              <Separator
                className="w-1 shrink-0 bg-border/70 transition-colors hover:bg-primary/40 focus-visible:bg-primary/40"
                aria-label="调整编辑区和预览区宽度"
              />
              <Panel
                id="preview"
                defaultSize="40%"
                minSize={280}
                className="flex min-h-0 flex-col bg-muted/40"
              >
                <ThesisPdfPreview />
              </Panel>
            </>
          )}
        </Group>
      </div>
    </>
  );
}

// Compilation status changes for every edit; keep it out of the workspace's
// document/tree/toolbar render so the page input keeps the main thread.
function CompilationStatus() {
  const compiling = useThesisStore(state => state.compiling);
  return <span className="ml-auto text-[0.6875rem] text-muted-foreground">
    {compiling ? "正在更新排版…" : "点击页面中的内容开始编辑"}
  </span>;
}
function RetryCompilation() {
  const compiling = useThesisStore(state => state.compiling);
  return <Button size="xs" variant="outline" disabled={compiling}
    onClick={() => void compileThesisProject().catch(cause => toast.error(String(cause)))}>
    重试排版
  </Button>;
}
