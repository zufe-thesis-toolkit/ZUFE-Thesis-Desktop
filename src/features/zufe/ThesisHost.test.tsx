// @vitest-environment happy-dom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProject } from "@zufe/thesis-editor/model";
const mocks = vi.hoisted(() => ({ compile: vi.fn(), mount: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@zufe/thesis-editor", () => ({ mountThesisEditor: mocks.mount }));
vi.mock("@/components/editor/TypstToolbar", () => ({ TypstToolbar: () => null }));
vi.mock("./ThesisEditorDialog", () => ({ ThesisEditorDialog: () => null }));
vi.mock("./fonts", () => ({ refreshThesisFonts: async () => {}, releaseThesisFonts: vi.fn() }));
vi.mock("./store", async (original) => ({
  ...(await original<typeof import("./store")>()), compileThesisProject: mocks.compile,
}));
import { ThesisHost } from "./ThesisHost";
import { adoptThesisSession, updateThesisProject, useThesisStore } from "./store";

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  mocks.compile.mockReset().mockResolvedValue(undefined);
  mocks.mount.mockReset().mockImplementation(() => ({ flush: vi.fn(), destroy: vi.fn(), setMode: vi.fn(), setCompilation: vi.fn() }));
  adoptThesisSession({ projectId: "paper", documentPath: ".thesis/document.json", project: createProject() });
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); });
function type() {
  const state = useThesisStore.getState();
  updateThesisProject("paper", { ...state.session!.project, revision: state.session!.project.revision + 1 });
}

describe("interactive compilation scheduling", () => {
  it("lets local text paint before compilation without waiting for a typing pause", async () => {
    render(<ThesisHost projectId="paper" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(mocks.compile).toHaveBeenCalledExactlyOnceWith("paper");
    act(type);
    expect(mocks.compile).toHaveBeenCalledOnce();
    await act(async () => {});
    expect(mocks.compile).toHaveBeenCalledOnce();
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(mocks.compile).toHaveBeenCalledTimes(2);
  });

  it("coalesces synchronous changes and continues submitting while input never pauses", async () => {
    render(<ThesisHost projectId="paper" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    act(() => { type(); type(); type(); });
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(mocks.compile).toHaveBeenCalledTimes(2);
    for (let index = 0; index < 10; index++) {
      act(type);
      await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    }
    expect(mocks.compile).toHaveBeenCalledTimes(12);
  });

  it("cancels queued work on project replacement and unmount", async () => {
    const view = render(<ThesisHost projectId="paper" />);
    act(() => adoptThesisSession({ projectId: "second", documentPath: ".thesis/document.json", project: createProject() }));
    view.rerender(<ThesisHost projectId="second" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(mocks.compile).toHaveBeenCalledExactlyOnceWith("second");
    act(() => {
      const project = useThesisStore.getState().session!.project;
      updateThesisProject("second", { ...project, revision: project.revision + 1 });
    });
    view.unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(mocks.compile).toHaveBeenCalledOnce();
  });
});
