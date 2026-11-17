import { useCallback, useEffect, useState } from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { BookOpen, FolderOpen, Loader2, Plus, Settings } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Book } from "@/components/library/Book";
import { NewThesisDialog, NewThesisForm } from "@/features/zufe/NewThesisDialog";
import { ThesisDialogs } from "@/features/zufe/ThesisDialogs";
import { ThesisSettings } from "@/features/zufe/ThesisSettings";
import { applyPreferences } from "@/features/zufe/preferences";
import {
  adoptThesisSession,
  closeThesisProject,
  openThesisProject,
  saveThesisProject,
  useThesisStore,
} from "@/features/zufe/store";
import { importPaper, listPapers, type LibraryPaper } from "@/features/library/native";
import { ThesisWorkspace } from "@/features/workspace/ThesisWorkspace";
import { prepareThesisWindowClose } from "@/features/zufe/window-close-guard";

/** Application shell: library, independent preferences, and the document workspace. */
export default function App() {
  const session = useThesisStore((state) => state.session);
  const [papers, setPapers] = useState<LibraryPaper[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState(false);
  const [creating, setCreating] = useState(false);
  const refresh = useCallback(async () => {
    try {
      setPapers(await listPapers());
      setError(null);
    } catch (cause) {
      setError(String(cause));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => applyPreferences(), []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key.toLowerCase() === "s") {
        event.preventDefault();
        void saveThesisProject().catch((cause) => toast.error(`保存失败：${String(cause)}`));
      } else if (event.key === ",") {
        event.preventDefault();
        setSettings(true);
      }
    };
    window.addEventListener("keydown", onKey);
    if (!isTauri()) return () => window.removeEventListener("keydown", onKey);
    let disposed = false;
    let unlisten: (() => void) | undefined;
    let closing = false;
    void getCurrentWindow()
      .onCloseRequested(async (event) => {
        event.preventDefault();
        if (closing) return;
        closing = true;
        try {
          if (!await prepareThesisWindowClose()) { closing = false; return; }
          await saveThesisProject();
          await getCurrentWindow().destroy();
        } catch (cause) {
          toast.error(`未能保存论文，窗口仍保持打开：${String(cause)}`);
          closing = false;
        }
      })
      .then((stop) => {
        if (disposed) stop();
        else unlisten = stop;
      });
    return () => {
      disposed = true;
      unlisten?.();
      window.removeEventListener("keydown", onKey);
    };
  }, []);
  async function perform(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (cause) {
      toast.error(String(cause));
    } finally {
      setBusy(false);
    }
  }
  async function home() {
    await closeThesisProject();
    await refresh();
  }
  async function openExisting() {
    await saveThesisProject();
    const imported = await importPaper();
    if (imported) {
      adoptThesisSession(imported);
      await refresh();
    }
  }
  const created = async () => {
    setCreating(false);
    await refresh();
  };
  return (
    <div className="flex h-dvh min-h-0 flex-col overflow-hidden bg-background text-foreground">
      {session ? (
        <ThesisWorkspace
          onHome={() => void perform(home)}
          onSettings={() => setSettings(true)}
          busy={busy}
        />
      ) : (
        <div className="flex min-h-0 flex-1">
          <aside
            className="flex w-56 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground max-[800px]:w-48"
            aria-label="工作区导航"
          >
            <div
              className="zufe-titlebar flex h-16 items-center gap-2.5 border-b border-sidebar-border px-4"
              data-tauri-drag-region
            >
              <img src="/brand/app-icon.png" alt="" className="size-8 rounded-lg" />
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">浙财论文</p>
                <p className="text-[0.6875rem] text-muted-foreground">ZUFE Thesis</p>
              </div>
            </div>
            <nav className="space-y-1 p-2">
              <Button variant="secondary" className="w-full justify-start" aria-current="page">
                <BookOpen />
                我的论文
              </Button>
              <Button
                variant="ghost"
                className="w-full justify-start"
                disabled={busy || loading}
                onClick={() => setCreating(true)}
              >
                <Plus />
                新建论文
              </Button>
              <Button
                variant="ghost"
                className="w-full justify-start"
                disabled={busy}
                onClick={() => void perform(openExisting)}
              >
                <FolderOpen />
                打开论文文件夹
              </Button>
            </nav>
            <div className="mt-auto border-t border-sidebar-border p-2">
              <Button
                variant="ghost"
                className="w-full justify-start"
                onClick={() => setSettings(true)}
              >
                <Settings />
                设置
              </Button>
            </div>
          </aside>
          <main className="min-w-0 flex-1 overflow-auto">
            <header
              className="sticky top-0 z-10 flex h-16 items-center justify-between border-b bg-background/95 px-7 backdrop-blur-sm"
              data-tauri-drag-region
            >
              <h1 className="text-sm font-medium">我的论文</h1>
              {papers.length > 0 && (
                <Button size="sm" disabled={busy} onClick={() => setCreating(true)}>
                  <Plus />
                  新建论文
                </Button>
              )}
            </header>
            {loading ? (
              <div
                role="status"
                className="flex h-64 items-center justify-center gap-2 text-sm text-muted-foreground"
              >
                <Loader2 className="size-4 animate-spin" />
                正在打开论文库…
              </div>
            ) : error ? (
              <div role="alert" className="mx-auto max-w-lg space-y-4 p-10">
                <h2 className="font-medium">暂时无法打开论文库</h2>
                <p className="break-words text-sm text-muted-foreground">{error}</p>
                <Button variant="outline" onClick={() => void refresh()}>
                  重试
                </Button>
              </div>
            ) : papers.length === 0 ? (
              <div className="mx-auto max-w-xl px-8 py-10 animate-in fade-in slide-in-from-bottom-2 duration-300">
                <img src="/brand/app-icon.png" alt="" className="mb-5 size-14 rounded-2xl" />
                <h2 className="mb-2 text-2xl font-semibold tracking-tight">开始你的第一篇论文</h2>
                <p className="mb-7 text-sm leading-relaxed text-muted-foreground">
                  选择文档类型，学校要求的格式已经为你准备好。
                </p>
                <NewThesisForm onCreated={created} onBusyChange={setBusy} />
              </div>
            ) : (
              <div className="px-8 py-7 animate-in fade-in duration-200">
                <p className="mb-7 text-xs text-muted-foreground">
                  最近编辑 · {papers.length} 篇论文
                </p>
                <div className="flex flex-wrap gap-x-10 gap-y-9" aria-busy={busy}>
                  {papers.map((paper, index) => (
                    <Book
                      key={paper.projectId}
                      title={paper.name}
                      width={164}
                      color={["#4c88d4", "#719c90", "#9984b5", "#b89576"][index % 4]}
                      openLabel={`打开论文：${paper.name}`}
                      date={new Date(paper.updatedAt).toLocaleDateString("zh-CN")}
                      onClick={() => {
                        if (!busy) void perform(() => openThesisProject(paper.projectId));
                      }}
                      illustration={<BookOpen className="size-9 opacity-60" />}
                    />
                  ))}
                </div>
              </div>
            )}
          </main>
        </div>
      )}
      <NewThesisDialog open={creating} onClose={() => setCreating(false)} onCreated={created} />
      <ThesisSettings open={settings} onClose={() => setSettings(false)} />
      <ThesisDialogs />
    </div>
  );
}
