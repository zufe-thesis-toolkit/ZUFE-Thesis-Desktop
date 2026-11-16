import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { mountThesisEditor, type ThesisEditorHandle } from "@zufe/thesis-editor";
import { generateProject } from "@zufe/thesis-editor/model";
import "@zufe/thesis-editor/style.css";
import { publishVisualEditorHistory } from "@/components/editor/history-signal";
import { setWysiwygFlushController } from "@/components/editor/wysiwyg/controller";
import { isEditorMutationLocked, registerEditorMutationOwner } from "@/lib/editor-mutation-lease";
import { useFilesStore } from "@/store/files";
import { stopTypstLivePreview, syncTypstLivePreview, useCompileStore } from "@/store/compile";
import { Button } from "@/components/ui/button";
import { insertThesisImage } from "./controller";
import { ThesisEditorDialog } from "./ThesisEditorDialog";
import { refreshThesisFonts, releaseThesisFonts } from "./fonts";
import { requestThesisDialog, saveThesisProject, setThesisEditor, setThesisMode, updateThesisProject, useThesisStore } from "./store";

/** Owns the editor lifecycle while Oleafly keeps its original workspace chrome. */
export function ThesisHost({ projectId, active }: Readonly<{ projectId: string; active: boolean }>) {
  const container = useRef<HTMLDivElement>(null);
  const handleRef = useRef<ThesisEditorHandle | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const generation = useThesisStore(state => state.generation);
  const revision = useThesisStore(state => state.session?.project.revision);
  const mode = useThesisStore(state => state.mode);
  const compilation = useThesisStore(state => state.compilation);
  const error = useThesisStore(state => state.error);
  const dirty = useThesisStore(state => state.dirty);
  const saving = useThesisStore(state => state.saving);
  const autoCompile = useCompileStore(state => state.autoCompile);
  const firstCompile = useRef(true);

  useEffect(() => {
    const initial = useThesisStore.getState();
    const session = initial.session;
    if (!container.current || !session || session.projectId !== projectId) return;
    firstCompile.current = true;
    stopTypstLivePreview();
    container.current.style.setProperty("--zufe-paper-fonts", "'ZUFE Times New Roman', 'ZUFE SimSun', 'Times New Roman', SimSun, serif");
    void refreshThesisFonts(projectId).catch(error => toast.error(`加载论文字体失败：${String(error)}`));
    const handle = mountThesisEditor(container.current, {
      project: session.project,
      onChange(project) {
        if (useFilesStore.getState().projectId !== projectId) return;
        updateThesisProject(projectId, project);
        const generated = generateProject(project, { preview: true });
        // Keep read-only source tabs current, without scheduling a second writer.
        useFilesStore.setState(state => {
          if (state.projectId !== projectId) return {};
          const files = { ...state.files };
          for (const [path, content] of Object.entries(generated)) {
            if (files[path]) files[path] = { ...files[path], content, dirty: false };
          }
          return { files, docVersion: state.docVersion + 1 };
        });
      },
      onState(state) {
        if (useThesisStore.getState().projectId !== projectId) return;
        useThesisStore.setState({ editorState: state, mode: state.mode });
        publishVisualEditorHistory({ canUndo: state.canUndo, canRedo: state.canRedo });
      },
      onRequest(action) {
        if (action === "image") insertThesisImage();
        else useThesisStore.setState({ editorRequest: action });
      },
      onError(error) { toast.error(String(error)); },
      renderMath: source => invoke<string>("zufe_native_fragment", { source, projectId }),
    });
    handleRef.current = handle;
    setThesisEditor(handle);
    if (initial.compilation?.revision === session.project.revision) handle.setCompilation(initial.compilation);
    if (initial.mode !== "continuous") handle.setMode(initial.mode);
    const updateLock = () => {
      const files = useFilesStore.getState();
      const locked = files.projectId !== projectId || files.loading || isEditorMutationLocked(projectId);
      handle.setEditable(activeRef.current && !locked);
      if (container.current) container.current.inert = locked;
    };
    updateLock();
    const unsubscribeFiles = useFilesStore.subscribe((state, previous) => {
      if (state.loading !== previous.loading || state.projectId !== previous.projectId) updateLock();
    });
    const flush = () => { handle.flush(); };
    setWysiwygFlushController(flush);
    const unregister = registerEditorMutationOwner({
      projectId: () => projectId,
      setLocked: updateLock,
      flush: () => saveThesisProject(projectId),
    });
    return () => {
      handle.flush();
      unregister();
      unsubscribeFiles();
      if (useThesisStore.getState().handle === handle) {
        setThesisEditor(null);
        setWysiwygFlushController(null);
        publishVisualEditorHistory(null);
      }
      handle.destroy();
      releaseThesisFonts(projectId);
      handleRef.current = null;
      syncTypstLivePreview();
    };
  }, [projectId, generation]);

  useEffect(() => {
    handleRef.current?.setEditable(active && !useFilesStore.getState().loading && !isEditorMutationLocked(projectId));
  }, [active, projectId]);

  useEffect(() => {
    if (revision === undefined || (!autoCompile && !firstCompile.current)) return;
    const timer = setTimeout(() => {
      if (useFilesStore.getState().projectId !== projectId) return;
      firstCompile.current = false;
      void useCompileStore.getState().recompile();
    }, 350);
    return () => clearTimeout(timer);
  }, [revision, autoCompile, projectId]);

  return <div className="flex min-h-0 flex-1 flex-col" data-testid="zufe-thesis-host">
    <div className="flex shrink-0 flex-wrap items-center gap-1 border-b px-3 py-1.5 text-xs">
      <Button size="sm" variant={mode === "continuous" ? "secondary" : "ghost"} onClick={() => setThesisMode("continuous")}>连续编辑</Button>
      <Button size="sm" variant={mode === "accurate" ? "secondary" : "ghost"} disabled={!compilation} onClick={() => setThesisMode("accurate")}>排版页面</Button>
      <Button size="sm" variant="ghost" onClick={() => requestThesisDialog("metadata")}>论文信息</Button>
      <Button size="sm" variant="ghost" onClick={() => requestThesisDialog("bibliography")}>参考文献</Button>
      <span role="status" className="ml-auto text-muted-foreground">{saving ? "正在保存…" : dirty ? "未保存" : "已保存"}</span>
    </div>
    {error && <output className="border-b px-3 py-2 text-sm text-destructive">{error}</output>}
    <div ref={container} className="relative min-h-0 flex-1 overflow-auto" />
    <ThesisEditorDialog />
  </div>;
}
