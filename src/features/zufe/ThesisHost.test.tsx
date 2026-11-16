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
  mocks.compile.mockReset().mockResolvedValue(undefined);
  mocks.mount.mockReset().mockImplementation(() => ({ flush: vi.fn(), destroy: vi.fn(), setMode: vi.fn(), setCompilation: vi.fn() }));
  adoptThesisSession({ projectId: "paper", documentPath: ".thesis/document.json", project: createProject() });
});
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); });
function type() {
  const state = useThesisStore.getState();
  updateThesisProject("paper", { ...state.session!.project, revision: state.session!.project.revision + 1 });
}

describe("interactive compilation scheduling", () => {
  it("submits a settled edit after 35 ms instead of waiting half a second", async () => {
    render(<ThesisHost projectId="paper" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(34); });
    expect(mocks.compile).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(mocks.compile).toHaveBeenCalledExactlyOnceWith("paper");
    act(type);
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    act(type);
    await act(async () => { await vi.advanceTimersByTimeAsync(34); });
    expect(mocks.compile).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(mocks.compile).toHaveBeenCalledTimes(2);
  });

  it("continues to submit revisions at most 100 ms apart while input never pauses", async () => {
    render(<ThesisHost projectId="paper" />);
    for (let index = 0; index < 10; index++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(20); });
      act(type);
    }
    expect(mocks.compile).toHaveBeenCalledTimes(2);
    expect(mocks.compile.mock.calls).toEqual([["paper"], ["paper"]]);
  });

  it("cancels an old scheduled revision on project replacement and unmount", async () => {
    const view = render(<ThesisHost projectId="paper" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    act(() => adoptThesisSession({ projectId: "second", documentPath: ".thesis/document.json", project: createProject() }));
    view.rerender(<ThesisHost projectId="second" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(15); });
    expect(mocks.compile).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect(mocks.compile).toHaveBeenCalledExactlyOnceWith("second");
    act(() => {
      const project = useThesisStore.getState().session!.project;
      updateThesisProject("second", { ...project, revision: project.revision + 1 });
    });
    view.unmount();
    await vi.advanceTimersByTimeAsync(100);
    expect(mocks.compile).toHaveBeenCalledOnce();
  });
});
