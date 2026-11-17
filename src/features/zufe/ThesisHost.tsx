import { invoke } from "@tauri-apps/api/core";
import { memo, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { Calendar } from "@/components/ui/calendar";
import { isoDate, parseIsoDate } from "@/components/ui/date-picker";
import { toast } from "sonner";
import { mountThesisEditor } from "@zufe/thesis-editor";
import "@zufe/thesis-editor/style.css";
import { TypstToolbar } from "@/components/editor/TypstToolbar";
import { ThesisEditorDialog } from "./ThesisEditorDialog";
import { refreshThesisFonts, releaseThesisFonts } from "./fonts";
import { compileThesisProject, requestThesisDialog, requestThesisResource, setThesisEditor, updateThesisProject, useThesisStore } from "./store";

/** The thesis editor owns its document; Oleafly's toolbar and chrome stay intact. */
export const ThesisHost = memo(function ThesisHost({ projectId }: Readonly<{ projectId: string }>) {
  const container = useRef<HTMLDivElement>(null);
  const generation = useThesisStore(state => state.generation);

  useEffect(() => {
    const initial = useThesisStore.getState();
    const session = initial.session;
    if (!container.current || !session || session.projectId !== projectId) return;
    let mounted = true, compileQueued = false;
    let compileFrame: number | undefined;
    let compileTimer: ReturnType<typeof setTimeout> | undefined;
    const ownsSession = () => mounted && useThesisStore.getState().generation === generation && useThesisStore.getState().projectId === projectId;
    // Give the local text and caret a paint opportunity before whole-document
    // serialization. Coalesce within a frame, without waiting for a typing pause.
    const queueCompile = () => {
      if (compileQueued) return;
      compileQueued = true;
      const compile = () => {
        compileFrame = undefined;
        compileTimer = undefined;
        compileQueued = false;
        if (ownsSession()) void compileThesisProject(projectId).catch(() => {});
      };
      if (document.hidden) compileTimer = setTimeout(compile, 0);
      else compileFrame = requestAnimationFrame(() => { compileTimer = setTimeout(compile, 0); });
    };
    container.current.style.setProperty("--zufe-paper-fonts", "'ZUFE Times New Roman', 'ZUFE SimSun', 'Times New Roman', SimSun, serif");
    void refreshThesisFonts(projectId).catch(error => { if (ownsSession()) toast.error(`加载论文字体失败：${String(error)}`); });
    const handle = mountThesisEditor(container.current, {
      project: session.project,
      renderDatePicker(element, value, onSelect) {
        const root = createRoot(element);
        const selected = parseIsoDate(value);
        root.render(<Calendar mode="single" selected={selected} defaultMonth={selected} autoFocus onSelect={date => { if (date) onSelect(isoDate(date)); }} />);
        return () => root.unmount();
      },
      onChange(project) { if (ownsSession()) updateThesisProject(projectId, project); },
      onState(state) { if (ownsSession()) useThesisStore.setState({ editorState: state, mode: state.mode }); },
      onRequest(action) {
        if (!ownsSession()) return;
        if (action === "metadata") requestThesisDialog("metadata");
        else if (action === "abstract") requestThesisDialog("abstract");
        else if (action === "object" && useThesisStore.getState().editorState?.object?.type === "resourceBlock") {
          requestThesisResource(String(useThesisStore.getState().editorState!.object!.attrs.resourceId));
        }
        else useThesisStore.setState({ editorRequest: action });
      },
      onError(error) { toast.error(String(error)); },
      onInputPaint: import.meta.env.VITE_ZUFE_INPUT_TIMING === "1"
        ? (revision, inputToPaintMs, timings) => { void invoke("zufe_record_input_latency", { revision, inputToPaintMs, timings }).catch(() => {}); }
        : undefined,
      onLocalInputPaint: import.meta.env.VITE_ZUFE_INPUT_TIMING === "1"
        ? (revision, duration, mode) => { void invoke("zufe_record_input_latency", { revision, inputToPaintMs: duration, timings: { localFeedback: 1, paragraphReflow: mode === "paragraph" ? 1 : 0 } }).catch(() => {}); }
        : undefined,
      renderMath: source => invoke<string>("zufe_native_fragment", { source, projectId }),
    });
    setThesisEditor(handle);
    if (initial.compilation?.revision === session.project.revision) handle.setCompilation(initial.compilation);
    if (initial.mode !== "continuous") handle.setMode(initial.mode);
    const unsubscribe = useThesisStore.subscribe((state, previous) => {
      if (ownsSession() && state.session?.project.revision !== previous.session?.project.revision) queueCompile();
    });
    queueCompile();
    return () => {
      handle.flush();
      mounted = false;
      if (compileFrame !== undefined) cancelAnimationFrame(compileFrame);
      clearTimeout(compileTimer);
      unsubscribe();
      if (useThesisStore.getState().handle === handle) setThesisEditor(null);
      handle.destroy();
      releaseThesisFonts(projectId);
    };
  }, [projectId, generation]);

  return <div className="flex min-h-0 flex-1 flex-col" data-testid="zufe-thesis-host">
    <TypstToolbar />
    <div ref={container} className="relative min-h-0 flex-1 overflow-auto" />
    <ThesisEditorDialog />
  </div>;
});
