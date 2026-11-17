import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProject } from "@zufe/thesis-editor/model";
import { adoptThesisSession, loadThesisProject, saveThesisProject, updateThesisProject, useThesisStore } from "./store";

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.useFakeTimers();
  native.invoke.mockReset();
  useThesisStore.setState({ projectId: null, session: null, status: "idle", dirty: false, saving: false, error: null, compilation: null, handle: null });
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe("portable thesis session persistence", () => {
  it("writes edits made during a pending save before clearing dirty", async () => {
    const project = createProject();
    adoptThesisSession({ projectId: "ole-project", documentPath: ".thesis/document.json", project });
    updateThesisProject("ole-project", { ...project, revision: 1, info: { ...project.info, title: "第一版" } });
    const pending = deferred<void>();
    native.invoke.mockReturnValueOnce(pending.promise).mockResolvedValue(undefined);
    const saving = saveThesisProject("ole-project");
    await vi.waitFor(() => expect(native.invoke).toHaveBeenCalledTimes(1));
    updateThesisProject("ole-project", { ...project, revision: 2, info: { ...project.info, title: "保存期间的修改" } });
    pending.resolve();
    await saving;
    expect(native.invoke).toHaveBeenCalledTimes(2);
    expect(native.invoke.mock.calls[1][1].project.info.title).toBe("保存期间的修改");
    expect(useThesisStore.getState().dirty).toBe(false);
    expect(useThesisStore.getState().session?.project.revision).toBe(2);
  });

  it("keeps the document dirty and recoverable when native saving fails", async () => {
    const project = createProject();
    adoptThesisSession({ projectId: "ole-project", documentPath: ".thesis/document.json", project });
    updateThesisProject("ole-project", { ...project, revision: 1 });
    native.invoke.mockRejectedValue(new Error("disk full"));
    await expect(saveThesisProject("ole-project")).rejects.toThrow("disk full");
    expect(useThesisStore.getState()).toMatchObject({ dirty: true, saving: false, error: "Error: disk full" });
  });

  it("ignores an older open response after another project has been selected", async () => {
    const first = deferred<null>();
    const next = { projectId: "next", documentPath: ".thesis/document.json" as const, project: createProject() };
    native.invoke.mockReturnValueOnce(first.promise).mockResolvedValueOnce(next);
    const opening = loadThesisProject("old");
    await loadThesisProject("next");
    first.resolve(null);
    await opening;
    expect(useThesisStore.getState().session?.projectId).toBe("next");
    expect(useThesisStore.getState().status).toBe("ready");
  });

  it("keeps the open thesis when an unsupported document is selected", async () => {
    adoptThesisSession({ projectId: "thesis", documentPath: ".thesis/document.json", project: createProject() });
    native.invoke.mockResolvedValueOnce(null);
    await expect(loadThesisProject("ordinary")).rejects.toThrow("这不是可打开");
    expect(useThesisStore.getState().status).toBe("ready");
    expect(useThesisStore.getState().projectId).toBe("thesis");
  });
});
