import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { mountThesisEditor } from "@zufe/thesis-editor";
import "@zufe/thesis-editor/style.css";
import { TypstToolbar } from "@/components/editor/TypstToolbar";
import { insertThesisImage } from "./controller";
import { ThesisEditorDialog } from "./ThesisEditorDialog";
import { refreshThesisFonts, releaseThesisFonts } from "./fonts";
import { compileThesisProject, requestThesisDialog, setThesisEditor, updateThesisProject, useThesisStore } from "./store";

/** The thesis editor owns its document; Oleafly's toolbar and chrome stay intact. */
export function ThesisHost({ projectId }: Readonly<{ projectId: string }>) {
  const container = useRef<HTMLDivElement>(null);
  const generation = useThesisStore(state => state.generation);
  const revision = useThesisStore(state => state.session?.project.revision);

  useEffect(() => {
    const initial = useThesisStore.getState();
    const session = initial.session;
    if (!container.current || !session || session.projectId !== projectId) return;
    const ownsSession = () => useThesisStore.getState().generation === generation && useThesisStore.getState().projectId === projectId;
    container.current.style.setProperty("--zufe-paper-fonts", "'ZUFE Times New Roman', 'ZUFE SimSun', 'Times New Roman', SimSun, serif");
    void refreshThesisFonts(projectId).catch(error => { if (ownsSession()) toast.error(`加载论文字体失败：${String(error)}`); });
    const handle = mountThesisEditor(container.current, {
      project: session.project,
      onChange(project) { if (ownsSession()) updateThesisProject(projectId, project); },
      onState(state) { if (ownsSession()) useThesisStore.setState({ editorState: state, mode: state.mode }); },
      onRequest(action) {
        if (!ownsSession()) return;
        if (action === "image") insertThesisImage();
        else if (action === "metadata") requestThesisDialog("metadata");
        else useThesisStore.setState({ editorRequest: action });
      },
      onError(error) { toast.error(String(error)); },
      renderMath: source => invoke<string>("zufe_native_fragment", { source, projectId }),
    });
    setThesisEditor(handle);
    if (initial.compilation?.revision === session.project.revision) handle.setCompilation(initial.compilation);
    if (initial.mode !== "continuous") handle.setMode(initial.mode);
    return () => {
      handle.flush();
      if (useThesisStore.getState().handle === handle) setThesisEditor(null);
      handle.destroy();
      releaseThesisFonts(projectId);
    };
  }, [projectId, generation]);

  useEffect(() => {
    if (revision === undefined) return;
    const timer = setTimeout(() => {
      if (useThesisStore.getState().generation !== generation) return;
      void compileThesisProject(projectId).catch(() => {});
    }, 500);
    return () => clearTimeout(timer);
  }, [revision, projectId, generation]);

  return <div className="flex min-h-0 flex-1 flex-col" data-testid="zufe-thesis-host">
    <TypstToolbar />
    <div ref={container} className="relative min-h-0 flex-1 overflow-auto" />
    <ThesisEditorDialog />
  </div>;
}
