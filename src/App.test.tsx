// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountThesisEditor, type ThesisEditorHandle } from "@zufe/thesis-editor";
import { createProject } from "@zufe/thesis-editor/model";
import { adoptThesisSession, updateThesisProject, useThesisStore } from "./features/zufe/store";
import { usePreferencesStore } from "./features/zufe/preferences";
import type { LibraryPaper } from "./features/library/native";

const native = vi.hoisted(() => ({
  invoke: vi.fn(), listPapers: vi.fn(), importPaper: vi.fn(), destroy: vi.fn(), unlisten: vi.fn(),
  close: null as null | ((event: { preventDefault: () => void }) => Promise<void>),
  error: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke, isTauri: () => true }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({
  onCloseRequested: async (callback: typeof native.close) => { native.close = callback; return native.unlisten; },
  destroy: native.destroy,
}) }));
vi.mock("./features/library/native", () => ({ listPapers: native.listPapers, importPaper: native.importPaper }));
vi.mock("sonner", () => ({ toast: { error: native.error, success: vi.fn(), info: vi.fn() } }));
vi.mock("@/features/zufe/ThesisHost", async () => {
  const { TypstToolbar } = await import("@/components/editor/TypstToolbar");
  return { ThesisHost: () => <div data-testid="thesis-document"><TypstToolbar /></div> };
});
vi.mock("@/components/pdf/PdfViewer", () => ({
  PdfViewer: ({ data, scale }: { data: Uint8Array; scale: number }) => <div role="img" aria-label="已排版论文预览" data-bytes={data.length} data-scale={scale} />,
}));
import App from "./App";

function paper() {
  const project = createProject(); project.info.title = "本校论文";
  return { projectId: "paper", documentPath: ".thesis/document.json" as const, project };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve };
}
beforeEach(() => {
  vi.clearAllMocks(); native.close = null;
  native.listPapers.mockResolvedValue([]); native.importPaper.mockResolvedValue(null); native.invoke.mockResolvedValue(undefined); native.destroy.mockResolvedValue(undefined);
  useThesisStore.setState({ projectId: null, session: null, status: "idle", generation: useThesisStore.getState().generation + 1,
    dirty: false, saving: false, error: null, compilation: null, pdfBytes: null, compiling: false, compileError: null,
    editorState: null, handle: null, dialog: null, mode: "continuous", editorRequest: null });
  usePreferencesStore.setState({ theme: "system", uiFontSize: "normal", settingsSection: "appearance" });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1400);
});
const resourceHandles: ThesisEditorHandle[] = [];
afterEach(() => { cleanup(); for (const handle of resourceHandles.splice(0)) handle.destroy(); document.querySelectorAll("[data-resource-guard-fixture]").forEach(node => node.remove()); vi.restoreAllMocks(); });
function openResourceDraft() {
  const session = paper(); adoptThesisSession(session);
  const mount = document.createElement("div"); mount.dataset.resourceGuardFixture = ""; document.body.append(mount);
  const handle = mountThesisEditor(mount, { project: session.project, onChange: project => updateThesisProject("paper", project), renderMath: async () => "<svg></svg>" });
  resourceHandles.push(handle); useThesisStore.setState({ handle });
  render(<App />);
  fireEvent.click(screen.getByRole("button", { name: "资源与文献" }));
  fireEvent.pointerDown(screen.getByRole("button", { name: "新建资源" }), { button: 0, ctrlKey: false, pointerType: "mouse" });
  fireEvent.click(screen.getByRole("menuitem", { name: "新建表格" }));
  fireEvent.change(screen.getByRole("textbox", { name: "资源名称" }), { target: { value: "退出前的资源" } });
  fireEvent.change(screen.getByRole("textbox", { name: "资源题注" }), { target: { value: "调查结果" } });
  return handle;
}

describe("minimal thesis desktop application flows", () => {
  it("opens directly to the five school document types and creates the chosen paper", async () => {
    native.invoke.mockImplementation(async (command, args) => command === "zufe_project_create"
      ? { projectId: "created", documentPath: ".thesis/document.json", project: args.project } : undefined);
    render(<App />);
    expect(await screen.findByRole("heading", { name: "开始你的第一篇论文" })).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(5);
    expect(screen.queryByLabelText(/匿名/)).toBeNull();
    expect(screen.queryByText(/AI|下载模板|终端|无障碍|协作/)).toBeNull();
    fireEvent.click(screen.getByRole("radio", { name: "本科专业实践二" }));
    fireEvent.click(screen.getByRole("button", { name: "开始写作" }));
    expect(await screen.findByLabelText("论文导航")).toBeInTheDocument();
    expect(useThesisStore.getState().session?.project.info).toMatchObject({ degree: "bachelor", reportStyle: 2 });
    expect(native.invoke).toHaveBeenCalledWith("zufe_project_create", expect.objectContaining({ project: expect.objectContaining({ info: expect.not.objectContaining({ anonymous: expect.anything() }) }) }));
  });

  it("keeps application settings independent from the paper metadata", async () => {
    adoptThesisSession(paper()); render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "设置" }));
    expect(screen.getByRole("dialog", { name: "设置" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "外观" })).toBeInTheDocument();
    expect(useThesisStore.getState().dialog).toBeNull();
    expect(screen.queryByRole("dialog", { name: "论文信息" })).toBeNull();
    fireEvent.click(within(screen.getByRole("dialog", { name: "设置" })).getByRole("button", { name: "关闭设置" }));
    fireEvent.pointerDown(screen.getByRole("button", { name: "设置封面" }), { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(screen.getByRole("menuitem", { name: "编辑论文信息" }));
    expect(useThesisStore.getState().dialog).toBe("metadata");
  });

  it("opens a library paper into the section navigation and single writing toolbar", async () => {
    const session = paper();
    native.listPapers.mockResolvedValue([{ projectId: "paper", name: "本校论文", updatedAt: 1 } satisfies LibraryPaper]);
    native.invoke.mockImplementation(async command => command === "zufe_project_open" ? session : undefined);
    render(<App />); fireEvent.click(await screen.findByRole("button", { name: "打开论文：本校论文" }));
    expect(await screen.findByLabelText("论文导航")).toBeInTheDocument();
    expect(screen.getAllByRole("toolbar", { name: "论文编辑工具栏" })).toHaveLength(1);
    expect(screen.getByText("中文摘要")).toBeInTheDocument(); expect(screen.getByText("结论")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "导出 PDF" })).toBeInTheDocument();
  });

  it("flushes and saves the document before returning to the library", async () => {
    const session = paper(); adoptThesisSession(session);
    const flush = vi.fn(() => {
      if (!useThesisStore.getState().dirty) updateThesisProject("paper", { ...session.project, revision: 1, info: { ...session.project.info, title: "尚在输入的题注" } });
      return useThesisStore.getState().session!.project;
    });
    useThesisStore.setState({ handle: { flush } as unknown as ThesisEditorHandle });
    const saved = deferred<void>(); native.invoke.mockReturnValue(saved.promise);
    render(<App />); fireEvent.click(screen.getByRole("button", { name: "返回我的论文" }));
    await waitFor(() => expect(native.invoke).toHaveBeenCalledWith("zufe_project_save", expect.objectContaining({ project: expect.objectContaining({ info: expect.objectContaining({ title: "尚在输入的题注" }) }) })));
    expect(screen.getByLabelText("论文导航")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "返回我的论文" })).toBeDisabled();
    await act(async () => saved.resolve());
    expect(await screen.findByRole("heading", { name: "开始你的第一篇论文" })).toBeInTheDocument();
    expect(useThesisStore.getState().session).toBeNull(); expect(flush).toHaveBeenCalledOnce();
  });

  it("reveals and hides the PDF panel without changing the document", async () => {
    const session = paper(); adoptThesisSession(session);
    useThesisStore.setState({ pdfBytes: new Uint8Array([37, 80, 68, 70]).buffer });
    render(<App />);
    expect(screen.queryByRole("img", { name: "已排版论文预览" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "显示 PDF 预览" }));
    expect(screen.getByRole("img", { name: "已排版论文预览" })).toHaveAttribute("data-bytes", "4");
    fireEvent.click(screen.getByRole("button", { name: "放大预览" }));
    expect(screen.getByRole("img", { name: "已排版论文预览" })).toHaveAttribute("data-scale", "0.9");
    fireEvent.click(screen.getByRole("button", { name: "收起 PDF 预览" }));
    expect(screen.queryByRole("img", { name: "已排版论文预览" })).toBeNull();
    expect(useThesisStore.getState().session?.project).toEqual(session.project);
  });

  it("routes native quit to the resource draft confirmation and resumes only after explicit discard", async () => {
    const handle = openResourceDraft();
    let attempt!: Promise<void>;
    const preventDefault = vi.fn();
    act(() => { attempt = native.close!({ preventDefault }); });
    expect(screen.getByRole("button", { name: "保存并关闭" })).toBeInTheDocument();
    expect(native.destroy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));
    await act(async () => { await attempt; });
    expect(native.destroy).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "资源名称" })).toHaveValue("退出前的资源");
    act(() => { attempt = native.close!({ preventDefault }); });
    fireEvent.click(screen.getByRole("button", { name: "放弃未保存修改" }));
    await act(async () => { await attempt; });
    expect(preventDefault).toHaveBeenCalledTimes(2);
    expect(native.destroy).toHaveBeenCalledOnce();
    expect(handle.getProject().resources).toHaveLength(0);
  });

  it("keeps resource and bibliography drafts across library tabs and confirms both before native quit", async () => {
    const handle = openResourceDraft();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "文献库" }), { button: 0, ctrlKey: false });
    fireEvent.click(screen.getByRole("button", { name: "添加文献" }));
    fireEvent.change(screen.getByRole("textbox", { name: "标题" }), { target: { value: "切换后保留的文献" } });
    fireEvent.mouseDown(screen.getByRole("tab", { name: "资源库" }), { button: 0, ctrlKey: false });
    expect(screen.getByRole("textbox", { name: "资源名称" })).toHaveValue("退出前的资源");
    fireEvent.mouseDown(screen.getByRole("tab", { name: "文献库" }), { button: 0, ctrlKey: false });
    expect(screen.getByRole("textbox", { name: "标题" })).toHaveValue("切换后保留的文献");
    const closeButton = screen.getByRole("button", { name: "关闭" }); closeButton.focus();
    fireEvent.keyDown(closeButton, { key: "Tab" });
    expect(screen.getByRole("dialog")).toContainElement(document.activeElement as HTMLElement);
    let attempt!: Promise<void>;
    act(() => { attempt = native.close!({ preventDefault: vi.fn() }); });
    expect(native.destroy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "保存并关闭" }));
    await act(async () => { await attempt; });
    expect(native.destroy).toHaveBeenCalledOnce();
    expect(handle.getProject().resources[0].name).toBe("退出前的资源");
    expect(handle.getProject().bibliography[0].fields.title).toBe("切换后保留的文献");
  });

  it("holds native quit until the resource draft has been applied and persisted", async () => {
    const handle = openResourceDraft();
    const saved = deferred<void>();
    native.invoke.mockImplementation(command => command === "zufe_project_save" ? saved.promise : Promise.resolve(undefined));
    let attempt!: Promise<void>;
    act(() => { attempt = native.close!({ preventDefault: vi.fn() }); });
    fireEvent.click(screen.getByRole("button", { name: "保存并关闭" }));
    await waitFor(() => expect(native.invoke).toHaveBeenCalledWith("zufe_project_save", expect.objectContaining({ project: expect.objectContaining({ resources: [expect.objectContaining({ name: "退出前的资源" })] }) })));
    expect(native.destroy).not.toHaveBeenCalled();
    await act(async () => { saved.resolve(); await attempt; });
    expect(native.destroy).toHaveBeenCalledOnce();
    expect(handle.getProject().resources).toHaveLength(1);
    expect(useThesisStore.getState().dirty).toBe(false);
  });

  it("waits for an already-running resource save when native quit arrives", async () => {
    openResourceDraft();
    const saved = deferred<void>();
    native.invoke.mockImplementation(command => command === "zufe_project_save" ? saved.promise : Promise.resolve(undefined));
    fireEvent.click(screen.getByRole("button", { name: "保存资源" }));
    await waitFor(() => expect(native.invoke).toHaveBeenCalledWith("zufe_project_save", expect.anything()));
    let attempt!: Promise<void>;
    act(() => { attempt = native.close!({ preventDefault: vi.fn() }); });
    expect(native.destroy).not.toHaveBeenCalled();
    await act(async () => { saved.resolve(); });
    await act(async () => { await attempt; });
    expect(native.destroy).toHaveBeenCalledOnce();
    expect(useThesisStore.getState().dirty).toBe(false);
  });

  it("keeps native quit pending after a resource disk failure and resumes after a successful retry", async () => {
    openResourceDraft();
    native.invoke.mockRejectedValueOnce(new Error("resource disk full")).mockResolvedValue(undefined);
    let attempt!: Promise<void>;
    act(() => { attempt = native.close!({ preventDefault: vi.fn() }); });
    fireEvent.click(screen.getByRole("button", { name: "保存并关闭" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("resource disk full");
    expect(native.destroy).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole("button", { name: "重试保存并关闭" })).not.toBeDisabled());
    fireEvent.click(screen.getByRole("button", { name: "重试保存并关闭" }));
    await act(async () => { await attempt; });
    expect(native.destroy).toHaveBeenCalledOnce();
    expect(useThesisStore.getState().dirty).toBe(false);
  });

  it("does not destroy the native window after saving fails and permits retry", async () => {
    const session = paper(); adoptThesisSession(session);
    updateThesisProject("paper", { ...session.project, revision: 1 });
    native.invoke.mockRejectedValueOnce(new Error("disk full")).mockResolvedValue(undefined);
    render(<App />); await waitFor(() => expect(native.close).not.toBeNull());
    const preventDefault = vi.fn();
    await act(async () => native.close!({ preventDefault }));
    expect(preventDefault).toHaveBeenCalledOnce(); expect(native.destroy).not.toHaveBeenCalled();
    expect(useThesisStore.getState().dirty).toBe(true);
    expect(native.error).toHaveBeenCalledWith(expect.stringContaining("窗口仍保持打开"));
    await act(async () => native.close!({ preventDefault }));
    expect(native.destroy).toHaveBeenCalledOnce(); expect(useThesisStore.getState().dirty).toBe(false);
  });

  it("leaves the paper and its dirty state available when returning home cannot save", async () => {
    const session = paper(); adoptThesisSession(session); updateThesisProject("paper", { ...session.project, revision: 1 });
    native.invoke.mockRejectedValue(new Error("disk full")); render(<App />);
    fireEvent.click(screen.getByRole("button", { name: "返回我的论文" }));
    await waitFor(() => expect(native.error).toHaveBeenCalledWith(expect.stringContaining("disk full")));
    expect(screen.getByLabelText("论文导航")).toBeInTheDocument();
    expect(useThesisStore.getState()).toMatchObject({ projectId: "paper", dirty: true });
  });
});
