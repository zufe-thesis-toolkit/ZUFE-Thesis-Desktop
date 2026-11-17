import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProject } from "@zufe/thesis-editor/model";
import type { Compilation } from "@zufe/thesis-editor";
import {
  adoptThesisSession,
  compileThesisProject,
  invalidateThesisCompilation,
  saveThesisProject,
  updateThesisProject,
  useThesisStore,
} from "./store";

const native = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function layout(font: string): Compilation {
  return {
    revision: 0,
    pages: [`<svg>${font}</svg>`],
    mappings: [],
    diagnostics: [],
    references: [],
    citations: [],
    compilerVersion: "test",
    compatibility: true,
  };
}
beforeEach(() => {
  vi.useFakeTimers();
  native.invoke.mockReset();
  adoptThesisSession({
    projectId: "paper",
    documentPath: ".thesis/document.json",
    project: createProject(),
  });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe("font changes at the same document revision", () => {
  it("clears cached previews and recompiles without changing document/save ownership", async () => {
    const oldPdf = new ArrayBuffer(4),
      newPdf = new ArrayBuffer(8);
    native.invoke.mockImplementation((command) =>
      Promise.resolve(command === "zufe_compile_project" ? layout("old") : oldPdf),
    );
    await compileThesisProject();
    await vi.advanceTimersByTimeAsync(350);
    const before = useThesisStore.getState();
    expect(before.pdfBytes).toBe(oldPdf);
    invalidateThesisCompilation();
    expect(useThesisStore.getState()).toMatchObject({
      compilation: null,
      pdfBytes: null,
      pdfRevision: null,
      generation: before.generation,
      dirty: false,
    });
    expect(useThesisStore.getState().session).toBe(before.session);
    native.invoke.mockImplementation((command) =>
      Promise.resolve(command === "zufe_compile_project" ? layout("new") : newPdf),
    );
    await compileThesisProject();
    await vi.advanceTimersByTimeAsync(350);
    expect(
      native.invoke.mock.calls.filter(([command]) => command === "zufe_compile_project")[1][1],
    ).toMatchObject({ revision: 0, baseRevision: null, reuseAssets: false, assets: {} });
    expect(useThesisStore.getState()).toMatchObject({
      compilation: { pages: ["<svg>new</svg>"] },
      pdfBytes: newPdf,
      pdfRevision: 0,
    });
  });

  it("does not reuse an in-flight old-font SVG or let it overwrite the new result", async () => {
    const old = deferred<Compilation>();
    native.invoke.mockReturnValueOnce(old.promise).mockResolvedValue(layout("new"));
    const first = compileThesisProject(),
      waiter = compileThesisProject();
    const settled = Promise.allSettled([first, waiter]);
    invalidateThesisCompilation();
    await compileThesisProject();
    expect(native.invoke).toHaveBeenCalledTimes(2);
    old.resolve(layout("old"));
    expect((await settled).every((item) => item.status === "rejected")).toBe(true);
    expect(useThesisStore.getState()).toMatchObject({
      compilation: { pages: ["<svg>new</svg>"] },
      compiling: false,
      compileError: null,
    });
    await compileThesisProject();
    // The discarded old request must not clear the new worker's asset cache.
    expect(native.invoke.mock.calls[2][1]).toMatchObject({ reuseAssets: true });
  });

  it("discards a late old-font PDF even when the new PDF has the same revision", async () => {
    const old = deferred<ArrayBuffer>(),
      newer = new ArrayBuffer(8);
    native.invoke.mockImplementation((command) =>
      command === "zufe_compile_project" ? Promise.resolve(layout("old")) : old.promise,
    );
    await compileThesisProject();
    await vi.advanceTimersByTimeAsync(350);
    invalidateThesisCompilation();
    native.invoke.mockImplementation((command) =>
      Promise.resolve(command === "zufe_compile_project" ? layout("new") : newer),
    );
    await compileThesisProject();
    await vi.advanceTimersByTimeAsync(350);
    old.resolve(new ArrayBuffer(4));
    await Promise.resolve();
    expect(useThesisStore.getState()).toMatchObject({
      pdfBytes: newer,
      pdfRevision: 0,
      compileError: null,
    });
  });

  it("cancels a scheduled old-font PDF before it starts", async () => {
    native.invoke.mockResolvedValue(layout("old"));
    await compileThesisProject();
    await vi.advanceTimersByTimeAsync(300);
    invalidateThesisCompilation();
    await vi.advanceTimersByTimeAsync(100);
    expect(native.invoke.mock.calls.map(([command]) => command)).toEqual(["zufe_compile_project"]);
    expect(useThesisStore.getState().pdfLoading).toBe(false);
  });

  it("lets an already-started document save finish across font invalidation", async () => {
    const original = useThesisStore.getState().session!.project;
    updateThesisProject("paper", { ...original, revision: 1 });
    const write = deferred<void>();
    native.invoke.mockReturnValue(write.promise);
    const saving = saveThesisProject();
    await Promise.resolve();
    await Promise.resolve();
    expect(native.invoke).toHaveBeenCalledOnce();
    invalidateThesisCompilation();
    expect(useThesisStore.getState()).toMatchObject({ saving: true, dirty: true });
    write.resolve();
    await saving;
    expect(useThesisStore.getState()).toMatchObject({ saving: false, dirty: false });
    expect(useThesisStore.getState().session!.project.revision).toBe(1);
  });
});
