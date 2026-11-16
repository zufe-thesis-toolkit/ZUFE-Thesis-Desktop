import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { generateProject, validateProject, type Project } from "@zufe/thesis-editor/model";
import type { Compilation, ThesisEditorHandle, ThesisEditorState } from "@zufe/thesis-editor";

export interface ThesisSession {
  projectId: string;
  documentPath: ".thesis/document.json";
  project: Project;
}
export type ThesisDialog = "metadata" | "bibliography" | "export" | "fonts";
export type ThesisEditorRequest = "reference" | "citation" | "link" | "object" | "find";

interface ThesisState {
  projectId: string | null;
  session: ThesisSession | null;
  status: "idle" | "loading" | "ready" | "error";
  generation: number;
  dirty: boolean;
  saving: boolean;
  error: string | null;
  compilation: Compilation | null;
  pdfBytes: ArrayBuffer | null;
  compiling: boolean;
  compileError: string | null;
  editorState: ThesisEditorState | null;
  handle: ThesisEditorHandle | null;
  dialog: ThesisDialog | null;
  mode: "continuous" | "accurate";
  editorRequest: ThesisEditorRequest | null;
}

const emptySession = {
  projectId: null, session: null, status: "idle" as const,
  dirty: false, saving: false, error: null, compilation: null,
  pdfBytes: null, compiling: false, compileError: null,
  editorState: null, handle: null, dialog: null, mode: "accurate" as const, editorRequest: null,
};
export const useThesisStore = create<ThesisState>(() => ({ ...emptySession, generation: 0 }));

let loadSequence = 0;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const writes = new Map<string, Promise<void>>();
const compilations = new Map<number, Promise<Compilation>>();

export function adoptThesisSession(session: ThesisSession): void {
  const project = validateProject(session.project);
  ++loadSequence;
  clearTimeout(saveTimer);
  useThesisStore.setState({
    ...emptySession, projectId: session.projectId, session: { ...session, project }, status: "ready",
    generation: useThesisStore.getState().generation + 1,
  });
}

/** A failed open never discards the paper still being edited. */
export async function openThesisProject(projectId: string): Promise<ThesisSession | null> {
  const current = useThesisStore.getState();
  if (current.projectId === projectId && current.status === "ready") return current.session;
  const sequence = ++loadSequence;
  useThesisStore.setState({ status: "loading", error: null });
  try {
    if (current.projectId) await saveThesisProject(current.projectId);
    if (sequence !== loadSequence) return null;
    const session = await invoke<ThesisSession | null>("zufe_project_open", { projectId });
    if (sequence !== loadSequence) return null;
    if (!session) throw new Error("这不是可打开的 ZUFE 论文。");
    // Inputs can change while the target is being read from disk.
    if (current.projectId) await saveThesisProject(current.projectId);
    if (sequence !== loadSequence) return null;
    adoptThesisSession(session);
    return session;
  } catch (error) {
    if (sequence === loadSequence) useThesisStore.setState({ status: useThesisStore.getState().session ? "ready" : "error", error: String(error) });
    throw error;
  }
}

export async function closeThesisProject(): Promise<void> {
  const sequence = ++loadSequence;
  const projectId = useThesisStore.getState().projectId;
  if (projectId) await saveThesisProject(projectId);
  if (sequence !== loadSequence) return;
  clearTimeout(saveTimer);
  useThesisStore.setState({ ...emptySession, generation: useThesisStore.getState().generation + 1 });
}

export async function createThesisProject(name: string, project: Project): Promise<ThesisSession> {
  const document = validateProject(project);
  const current = useThesisStore.getState();
  const sequence = ++loadSequence;
  if (current.projectId) await saveThesisProject(current.projectId);
  if (sequence !== loadSequence) throw new Error("论文会话已切换，请重新创建。");
  const session = await invoke<ThesisSession>("zufe_project_create", { name, project: document, files: generateProject(document, { preview: true }) });
  if (sequence !== loadSequence) throw new Error("论文已创建，请在最近论文中打开。");
  if (current.projectId) await saveThesisProject(current.projectId);
  if (sequence !== loadSequence) throw new Error("论文已创建，请在最近论文中打开。");
  adoptThesisSession(session);
  return session;
}

/** Kept as a small session API for hosts and integration tests. */
export async function loadThesisProject(projectId: string | null): Promise<ThesisSession | null> {
  if (projectId) return openThesisProject(projectId);
  await closeThesisProject();
  return null;
}

export function updateThesisProject(projectId: string, project: Project): void {
  const state = useThesisStore.getState();
  if (!state.session || state.projectId !== projectId || project.id !== state.session.project.id) return;
  useThesisStore.setState({ session: { ...state.session, project }, dirty: true, error: null });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { void saveThesisProject(projectId).catch(() => {}); }, 800);
}

/** Shared save barrier for autosave, project switching, export and closing. */
export async function saveThesisProject(projectId = useThesisStore.getState().projectId): Promise<void> {
  clearTimeout(saveTimer);
  const first = useThesisStore.getState();
  if (!projectId || first.projectId !== projectId || !first.session) return;
  const generation = first.generation;
  const documentId = first.session.project.id;
  first.handle?.flush();
  const previous = writes.get(projectId) ?? Promise.resolve();
  const write = previous.catch(() => {}).then(async () => {
    for (;;) {
      const state = useThesisStore.getState();
      if (state.projectId !== projectId || state.generation !== generation || state.session?.project.id !== documentId || !state.dirty) return;
      const snapshot = structuredClone(state.session.project);
      useThesisStore.setState({ saving: true });
      try {
        await invoke("zufe_project_save", { projectId, project: snapshot, files: generateProject(snapshot, { preview: true }) });
      } catch (error) {
        const current = useThesisStore.getState();
        if (current.projectId === projectId && current.generation === generation && current.session?.project.id === documentId) useThesisStore.setState({ saving: false, error: String(error) });
        throw error;
      }
      const latest = useThesisStore.getState();
      if (latest.projectId !== projectId || latest.generation !== generation || latest.session?.project.id !== documentId) return;
      if (latest.session.project.revision === snapshot.revision) {
        useThesisStore.setState({ dirty: false, saving: false, error: null });
        return;
      }
    }
  });
  writes.set(projectId, write);
  try { await write; } finally { if (writes.get(projectId) === write) writes.delete(projectId); }
}

export async function compileThesisProject(projectId = useThesisStore.getState().projectId): Promise<Compilation> {
  const owner = useThesisStore.getState();
  if (!projectId || owner.projectId !== projectId || !owner.session) throw new Error("论文项目已切换。");
  const generation = owner.generation;
  const pending = compilations.get(generation);
  if (pending) {
    await pending.catch(() => {});
    const latest = useThesisStore.getState();
    if (latest.generation !== generation) throw new Error("论文会话已切换，排版请求已取消。");
    if (latest.compilation?.revision === latest.session?.project.revision) return latest.compilation!;
    return compileThesisProject(projectId);
  }
  const documentId = owner.session.project.id;
  const ownsSession = () => {
    const state = useThesisStore.getState();
    return state.projectId === projectId && state.generation === generation && state.session?.project.id === documentId;
  };
  useThesisStore.setState({ compiling: true, compileError: null });
  const work = (async () => {
    await saveThesisProject(projectId);
    if (!ownsSession()) throw new Error("论文会话已切换，排版请求已取消。");
    const snapshot = structuredClone(useThesisStore.getState().session!.project);
    const compilation = await invoke<Compilation>("zufe_compile_project", {
      projectId, revision: snapshot.revision, files: generateProject(snapshot, { preview: true }),
      assets: snapshot.assets, anonymous: false,
    });
    if (!ownsSession()) throw new Error("论文会话已切换，排版结果已丢弃。");
    if (compilation.revision !== snapshot.revision) throw new Error("排版结果与请求版本不一致。");
    if (useThesisStore.getState().session?.project.revision !== compilation.revision) return compilation;
    const pdf = await invoke<ArrayBuffer | number[]>("zufe_read_compiled_pdf", { projectId, revision: snapshot.revision });
    if (!ownsSession()) throw new Error("论文会话已切换，排版结果已丢弃。");
    const latest = useThesisStore.getState();
    if (latest.session?.project.revision === compilation.revision) {
      const pdfBytes = pdf instanceof ArrayBuffer ? pdf : new Uint8Array(pdf).buffer;
      useThesisStore.setState({ compilation, pdfBytes });
      latest.handle?.setCompilation(compilation);
    }
    return compilation;
  })();
  compilations.set(generation, work);
  try { return await work; }
  catch (error) {
    if (ownsSession()) useThesisStore.setState({ compileError: String(error) });
    throw error;
  } finally {
    if (compilations.get(generation) === work) compilations.delete(generation);
    if (ownsSession()) useThesisStore.setState({ compiling: false });
  }
}

export function setThesisEditor(handle: ThesisEditorHandle | null): void {
  useThesisStore.setState({ handle, ...(handle ? {} : { editorState: null }) });
}
export function requestThesisDialog(dialog: ThesisDialog): void {
  useThesisStore.getState().handle?.flush();
  useThesisStore.setState({ dialog });
}
export function closeThesisDialog(): void { useThesisStore.setState({ dialog: null }); }
export function setThesisMode(mode: "continuous" | "accurate"): void {
  useThesisStore.getState().handle?.setMode(mode);
  useThesisStore.setState({ mode });
}
