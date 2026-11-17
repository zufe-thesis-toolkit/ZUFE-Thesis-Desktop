import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { generateMappedProject, generateProject, validateProject, type Project } from "@zufe/thesis-editor/model";
import type { Compilation, ThesisEditorHandle, ThesisEditorState } from "@zufe/thesis-editor";

interface CompilationUpdate extends Omit<Compilation, "pages"> {
  baseRevision: number | null;
  pages: (string | null)[];
}

export interface ThesisSession {
  projectId: string;
  documentPath: ".thesis/document.json";
  project: Project;
}
export type ThesisDialog = "metadata" | "abstract" | "bibliography" | "resources" | "export" | "fonts";
export type ThesisEditorRequest = "reference" | "citation" | "resource" | "link" | "object" | "find";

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
  pdfRevision: number | null;
  pdfLoading: boolean;
  compiling: boolean;
  compileError: string | null;
  editorState: ThesisEditorState | null;
  handle: ThesisEditorHandle | null;
  dialog: ThesisDialog | null;
  resourceSelectionId: string | null;
  mode: "continuous" | "accurate";
  editorRequest: ThesisEditorRequest | null;
}

const emptySession = {
  projectId: null, session: null, status: "idle" as const,
  dirty: false, saving: false, error: null, compilation: null,
  pdfBytes: null, pdfRevision: null, pdfLoading: false, compiling: false, compileError: null,
  editorState: null, handle: null, dialog: null, resourceSelectionId: null, mode: "accurate" as const, editorRequest: null,
};
export const useThesisStore = create<ThesisState>(() => ({ ...emptySession, generation: 0 }));

let loadSequence = 0;
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let pdfTimer: ReturnType<typeof setTimeout> | undefined;
let pdfRequestSequence = 0;
let renderEpoch = 0;
const writes = new Map<string, Promise<void>>();
const compilations = new Map<number, { revision: number; promise: Promise<Compilation> }>();
let compiledAssets: { generation: number; assets: Project["assets"] } | null = null;

export function adoptThesisSession(session: ThesisSession): void {
  const project = validateProject(session.project);
  ++loadSequence;
  clearTimeout(saveTimer);
  cancelPdfPreview();
  compiledAssets = null;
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
  cancelPdfPreview();
  compiledAssets = null;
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
  cancelPdfPreview();
  useThesisStore.setState({ session: { ...state.session, project }, dirty: true, error: null, pdfLoading: false });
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

/** Keep expensive PDF generation off the interactive SVG/layout path. */
function cancelPdfPreview(): void {
  clearTimeout(pdfTimer);
  pdfTimer = undefined;
  ++pdfRequestSequence;
}

/** Fonts change rendered output without changing the document or save ownership. */
export function invalidateThesisCompilation(): void {
  ++renderEpoch;
  cancelPdfPreview();
  compilations.clear();
  compiledAssets = null;
  useThesisStore.setState({
    compilation: null, pdfBytes: null, pdfRevision: null,
    compiling: false, pdfLoading: false, compileError: null,
  });
}

function schedulePdfPreview(projectId: string, generation: number, documentId: string, revision: number): void {
  cancelPdfPreview();
  const sequence = pdfRequestSequence;
  const epoch = renderEpoch;
  const isCurrent = () => {
    const state = useThesisStore.getState();
    return epoch === renderEpoch && sequence === pdfRequestSequence && state.projectId === projectId &&
      state.generation === generation && state.session?.project.id === documentId &&
      state.session.project.revision === revision && state.compilation?.revision === revision;
  };
  if (!isCurrent()) return;
  useThesisStore.setState({ pdfLoading: true });
  pdfTimer = setTimeout(() => {
    pdfTimer = undefined;
    if (!isCurrent()) return;
    void (async () => {
      try {
        const pdf = await invoke<ArrayBuffer | number[]>("zufe_read_compiled_pdf", { projectId, revision });
        if (!isCurrent()) return;
        const pdfBytes = pdf instanceof ArrayBuffer ? pdf : new Uint8Array(pdf).buffer;
        useThesisStore.setState({ pdfBytes, pdfRevision: revision, pdfLoading: false });
      } catch (error) {
        if (isCurrent()) useThesisStore.setState({ pdfLoading: false, compileError: `PDF 预览生成失败：${String(error)}` });
      }
    })();
  }, 350);
}

export async function compileThesisProject(projectId = useThesisStore.getState().projectId): Promise<Compilation> {
  const owner = useThesisStore.getState();
  if (!projectId || owner.projectId !== projectId || !owner.session) throw new Error("论文项目已切换。");
  const generation = owner.generation;
  const epoch = renderEpoch;
  const pending = compilations.get(generation);
  if (pending) {
    let failure: unknown;
    try { await pending.promise; } catch (error) { failure = error; }
    const latest = useThesisStore.getState();
    if (latest.generation !== generation) throw new Error("论文会话已切换，排版请求已取消。");
    if (epoch !== renderEpoch) throw new Error("字体设置已改变，排版请求已取消。");
    if (latest.compilation?.revision === latest.session?.project.revision) return latest.compilation!;
    // Many keystrokes can wait for one worker. A failure only warrants another
    // compile when the editable revision has changed, not once per waiter.
    if (failure && latest.session?.project.revision === pending.revision) throw failure;
    return compileThesisProject(projectId);
  }
  const documentId = owner.session.project.id;
  const ownsSession = () => {
    const state = useThesisStore.getState();
    return epoch === renderEpoch && state.projectId === projectId && state.generation === generation && state.session?.project.id === documentId;
  };
  cancelPdfPreview();
  useThesisStore.setState({ compiling: true, compileError: null, pdfLoading: false });
  let requestedRevision = owner.session.project.revision;
  const work = (async () => {
    // The native compiler accepts complete files/assets. Persistence has its own
    // autosave and close barriers; typing must not wait for a disk save.
    const flushed = owner.handle?.flush({ snapshot: false });
    if (!ownsSession()) throw new Error("论文会话已切换，排版请求已取消。");
    const generationStarted = performance.now();
    // The editor publishes immutable versions; retain that version instead of
    // copying every image and resource before each keystroke can be compiled.
    const snapshot = flushed ?? useThesisStore.getState().session!.project;
    requestedRevision = snapshot.revision;
    const generated = generateMappedProject(snapshot, { preview: true });
    const base = useThesisStore.getState().compilation;
    const invokeStarted = performance.now();
    const reuseAssets = compiledAssets?.generation === generation && compiledAssets.assets === snapshot.assets;
    const request = (reuse: boolean) => invoke<CompilationUpdate>("zufe_compile_project", {
      projectId, revision: snapshot.revision, baseRevision: base?.revision ?? null, files: generated.files,
      ...(reuse ? {} : { assets: snapshot.assets }), reuseAssets: reuse, anonymous: false,
    });
    let response: CompilationUpdate;
    try { response = await request(reuseAssets); }
    catch (error) {
      // A restarted worker or changed font directory has no acknowledged asset
      // cache. Retry once with the exact same immutable version and full assets.
      if (!reuseAssets || !String(error).includes("ZUFE_ASSETS_REQUIRED") || !ownsSession()) throw error;
      response = await request(false);
    }
    const receivedAt = performance.now();
    if (!ownsSession()) throw new Error("论文会话已切换，排版结果已丢弃。");
    if (response.revision !== snapshot.revision) throw new Error("排版结果与请求版本不一致。");
    if (response.baseRevision != null && response.baseRevision !== base?.revision) throw new Error("排版增量的基础版本不一致。");
    const pages = response.pages.map((page, index) => {
      if (page !== null) return page;
      const previous = response.baseRevision != null ? base?.pages[index] : undefined;
      if (previous === undefined) throw new Error("排版增量缺少基础页面。");
      return previous;
    });
    const compilation: Compilation = { ...response, pages, sourceMap: generated.sourceMap, inputTiming: { generateMs: invokeStarted - generationStarted, invokeMs: receivedAt - invokeStarted, receivedAt } };
    compiledAssets = { generation, assets: snapshot.assets };
    const latest = useThesisStore.getState();
    // The editor maps completed layouts through subsequent transactions. Deliver
    // useful pages during sustained input without changing the editable project.
    if (!latest.compilation || compilation.revision >= latest.compilation.revision) {
      useThesisStore.setState({ compilation });
      latest.handle?.setCompilation(compilation);
      schedulePdfPreview(projectId, generation, documentId, compilation.revision);
    }
    return compilation;
  })();
  const entry = { revision: requestedRevision, promise: work };
  compilations.set(generation, entry);
  try { return await work; }
  catch (error) {
    // The worker may have accepted new asset bytes before compilation failed.
    // Undo can then restore the previous assets object: it must be uploaded
    // again rather than reusing the worker's now different cache.
    if (ownsSession()) {
      if (compiledAssets?.generation === generation) compiledAssets = null;
      useThesisStore.setState({ compileError: String(error) });
    }
    throw error;
  } finally {
    if (compilations.get(generation) === entry) compilations.delete(generation);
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
export function requestThesisResource(id: string | null = null): void {
  useThesisStore.getState().handle?.flush();
  useThesisStore.setState({ dialog: "resources", resourceSelectionId: id, editorRequest: null });
}
export function closeThesisDialog(): void { useThesisStore.setState({ dialog: null }); }
export function setThesisMode(mode: "continuous" | "accurate"): void {
  useThesisStore.getState().handle?.setMode(mode);
  useThesisStore.setState({ mode });
}
