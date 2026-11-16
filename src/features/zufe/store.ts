import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { generateProject, validateProject, type Project } from "@zufe/thesis-editor/model";
import type { Compilation, ThesisEditorHandle, ThesisEditorState } from "@zufe/thesis-editor";
import { setThesisManagedPaths } from "./managed-paths";

export interface ThesisSession {
  projectId: string;
  documentPath: ".thesis/document.json";
  project: Project;
}
export type ThesisDialog = "metadata" | "bibliography" | "export" | "fonts";
export type ThesisEditorRequest = "reference" | "link" | "object" | "find";

interface ThesisState {
  projectId: string | null;
  session: ThesisSession | null;
  status: "idle" | "loading" | "ready" | "ordinary" | "error";
  generation: number;
  dirty: boolean;
  saving: boolean;
  error: string | null;
  compilation: Compilation | null;
  editorState: ThesisEditorState | null;
  handle: ThesisEditorHandle | null;
  dialog: ThesisDialog | null;
  mode: "continuous" | "accurate";
  editorRequest: ThesisEditorRequest | null;
}

export const useThesisStore = create<ThesisState>(() => ({
  projectId: null, session: null, status: "idle", generation: 0,
  dirty: false, saving: false, error: null, compilation: null,
  editorState: null, handle: null, dialog: null, mode: "continuous", editorRequest: null,
}));

let loadSequence = 0;
let loadPromise: Promise<ThesisSession | null> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
const writes = new Map<string, Promise<void>>();

export function adoptThesisSession(session: ThesisSession): void {
  const project = validateProject(session.project);
  // Explicit adoption (new/imported project) supersedes a concurrent disk read.
  loadSequence++;
  const current = useThesisStore.getState();
  setThesisManagedPaths(session.projectId, Object.keys(generateProject(project, { preview: true })));
  useThesisStore.setState({
    projectId: session.projectId, session: { ...session, project }, status: "ready",
    generation: current.generation + 1, dirty: false, saving: false, error: null,
    compilation: null, handle: null, editorState: null, dialog: null, mode: "continuous", editorRequest: null,
  });
}

export async function loadThesisProject(projectId: string | null): Promise<ThesisSession | null> {
  const current = useThesisStore.getState();
  if (current.projectId === projectId) {
    if (current.status === "loading" && loadPromise) return loadPromise;
    if (current.status === "ready" || current.status === "ordinary") return current.session;
  }
  const sequence = ++loadSequence;
  clearTimeout(saveTimer);
  setThesisManagedPaths(null);
  useThesisStore.setState({ projectId, session: null, status: projectId ? "loading" : "idle",
    dirty: false, saving: false, error: null, compilation: null, handle: null, editorState: null, dialog: null, editorRequest: null });
  if (!projectId) return null;
  const pending = invoke<ThesisSession | null>("zufe_project_open", { projectId }).then(session => {
    if (sequence !== loadSequence) return null;
    if (session) adoptThesisSession(session);
    else useThesisStore.setState({ status: "ordinary" });
    return session;
  }).catch((error: unknown) => {
    if (sequence === loadSequence) useThesisStore.setState({ status: "error", error: String(error) });
    throw error;
  });
  loadPromise = pending;
  try { return await pending; } finally { if (loadPromise === pending) loadPromise = null; }
}

export function updateThesisProject(projectId: string, project: Project): void {
  const state = useThesisStore.getState();
  if (!state.session || state.projectId !== projectId || project.id !== state.session.project.id) return;
  setThesisManagedPaths(projectId, Object.keys(generateProject(project, { preview: true })));
  useThesisStore.setState({ session: { ...state.session, project }, dirty: true, error: null });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { void saveThesisProject(projectId).catch(() => {}); }, 800);
}

/** Awaited by Oleafly's existing save, project-switch and quit barriers. */
export async function saveThesisProject(projectId: string): Promise<void> {
  clearTimeout(saveTimer);
  const first = useThesisStore.getState();
  if (first.projectId !== projectId || !first.session) return;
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
      if (latest.session?.project.revision === snapshot.revision) {
        useThesisStore.setState({ dirty: false, saving: false, error: null });
        return;
      }
      // A save finishing does not clear edits that happened during the write.
    }
  });
  writes.set(projectId, write);
  try { await write; } finally { if (writes.get(projectId) === write) writes.delete(projectId); }
}

export async function compileThesisProject(projectId: string): Promise<Compilation> {
  const owner = useThesisStore.getState();
  if (owner.projectId !== projectId || !owner.session) throw new Error("论文项目已切换。");
  const generation = owner.generation;
  const documentId = owner.session.project.id;
  await saveThesisProject(projectId);
  const state = useThesisStore.getState();
  if (state.projectId !== projectId || state.generation !== generation || state.session?.project.id !== documentId) throw new Error("论文会话已切换，排版请求已取消。");
  const snapshot = structuredClone(state.session.project);
  const compilation = await invoke<Compilation>("zufe_compile_project", {
    projectId, revision: snapshot.revision, files: generateProject(snapshot, { preview: true }),
    assets: snapshot.assets, anonymous: false,
  });
  const latest = useThesisStore.getState();
  if (latest.projectId !== projectId || latest.generation !== generation || latest.session?.project.id !== snapshot.id) {
    throw new Error("论文会话已切换，排版结果已丢弃。");
  }
  if (compilation.revision !== snapshot.revision) throw new Error("排版结果与请求版本不一致。");
  if (latest.session.project.revision === compilation.revision) {
    useThesisStore.setState({ compilation });
    latest.handle?.setCompilation(compilation);
  }
  return compilation;
}

export function setThesisEditor(handle: ThesisEditorHandle | null): void {
  useThesisStore.setState({ handle, ...(handle ? {} : { editorState: null }) });
}

export function requestThesisDialog(dialog: ThesisDialog): void {
  useThesisStore.getState().handle?.flush();
  useThesisStore.setState({ dialog });
}

export function closeThesisDialog(): void {
  useThesisStore.setState({ dialog: null });
}

export function setThesisMode(mode: "continuous" | "accurate"): void {
  useThesisStore.getState().handle?.setMode(mode);
  useThesisStore.setState({ mode });
}
