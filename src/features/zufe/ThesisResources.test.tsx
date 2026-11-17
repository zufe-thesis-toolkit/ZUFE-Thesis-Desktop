// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountThesisEditor, type ThesisEditorHandle } from "@zufe/thesis-editor";
import {
  createProject,
  createResource,
  normalizeDocument,
  type Project,
} from "@zufe/thesis-editor/model";
const { invoke, save } = vi.hoisted(() => ({ invoke: vi.fn(), save: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./store")>()),
  saveThesisProject: save,
}));
import { ThesisDialogs } from "./ThesisDialogs";
import { adoptThesisSession, setThesisEditor, updateThesisProject, useThesisStore } from "./store";

let handle: ThesisEditorHandle;
beforeEach(() => {
  invoke.mockReset().mockResolvedValue("<svg></svg>");
  save.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  handle?.destroy();
  setThesisEditor(null);
  useThesisStore.setState({
    dialog: null,
    session: null,
    projectId: null,
    resourceSelectionId: null,
  });
  document.body.replaceChildren();
});
function setup(project = createProject(), selected: string | null = null) {
  adoptThesisSession({ projectId: "resources", documentPath: ".thesis/document.json", project });
  const mount = document.createElement("div");
  document.body.append(mount);
  handle = mountThesisEditor(mount, {
    project,
    onChange: (next) => updateThesisProject("resources", next),
    renderMath: async () => "<svg></svg>",
  });
  setThesisEditor(handle);
  useThesisStore.setState({ dialog: "resources", resourceSelectionId: selected });
  render(<ThesisDialogs />);
}
function newResource(name: string) {
  fireEvent.pointerDown(screen.getByRole("button", { name: "新建资源" }), {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
  fireEvent.click(screen.getByRole("menuitem", { name }));
}
function placementCount(project: Project) {
  return project.sections.reduce(
    (count, section) =>
      count +
      (section.content.content?.filter((node) => node.type === "resourceBlock").length ?? 0),
    0,
  );
}

describe("resource library", () => {
  it("keeps a failed disk save retryable without requiring another edit or duplicating the resource", async () => {
    const project = createProject();
    project.resources = [{ ...createResource("table"), name: "原表格", caption: "结果" }];
    setup(project);
    fireEvent.change(screen.getByRole("textbox", { name: "资源名称" }), {
      target: { value: "新表格名" },
    });
    save.mockRejectedValueOnce(new Error("磁盘空间不足"));
    expect(screen.getByRole("button", { name: "保存资源" })).not.toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "保存资源" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("磁盘空间不足");
    expect(handle.getProject().resources[0].name).toBe("新表格名");
    const revision = handle.getProject().revision;
    fireEvent.click(screen.getByRole("button", { name: "重试保存" }));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "保存资源" })).toBeDisabled());
    expect(handle.getProject().revision).toBe(revision);
    expect(handle.getProject().resources).toHaveLength(1);
  });
  it("keeps deletion consistent on disk failure, blocks abandoning that write, and leaves it undoable", async () => {
    const project = createProject();
    const resource = { ...createResource("table"), name: "待删除表格", caption: "结果" };
    project.resources = [resource];
    setup(project);
    save.mockRejectedValueOnce(new Error("磁盘只读"));
    fireEvent.click(screen.getByRole("button", { name: "删除资源" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("磁盘只读");
    expect(handle.getProject().resources).toHaveLength(0);
    expect(screen.queryByRole("button", { name: "编辑资源：待删除表格" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    expect(screen.queryByRole("button", { name: "放弃未保存修改" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "重试保存并关闭" }));
    await waitFor(() => expect(useThesisStore.getState().dialog).toBeNull());
    expect(save).toHaveBeenCalledTimes(2);
    expect(handle.getProject().resources).toHaveLength(0);
    act(() => {
      handle.dispatch({ type: "undo" });
    });
    expect(handle.getProject().resources[0].id).toBe(resource.id);
  });
  it("does not apply a pending formula check or close the next project's dialog after switching projects", async () => {
    setup();
    newResource("新建公式");
    fireEvent.change(screen.getByRole("textbox", { name: "资源名称" }), {
      target: { value: "旧项目公式" },
    });
    let finish!: (svg: string) => void;
    invoke.mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    );
    fireEvent.click(screen.getByRole("button", { name: "保存资源" }));
    expect(invoke).toHaveBeenCalled();
    const originalHandle = handle;
    act(() => {
      adoptThesisSession({
        projectId: "other",
        documentPath: ".thesis/document.json",
        project: createProject(),
      });
      useThesisStore.setState({ dialog: "metadata" });
    });
    await act(async () => {
      finish("<svg></svg>");
    });
    expect(originalHandle.getProject().resources).toHaveLength(0);
    expect(save).not.toHaveBeenCalled();
    expect(useThesisStore.getState().dialog).toBe("metadata");
  });
  it("requires a prepared name and caption, then saves a table without inserting it into the article", async () => {
    setup();
    newResource("新建表格");
    fireEvent.click(screen.getByRole("button", { name: "保存资源" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("请填写资源名称");
    fireEvent.change(screen.getByRole("textbox", { name: "资源名称" }), {
      target: { value: "问卷结果" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存资源" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("请填写图片或表格题注");
    fireEvent.change(screen.getByRole("textbox", { name: "资源题注" }), {
      target: { value: "问卷回收情况" },
    });
    fireEvent.click(screen.getByRole("button", { name: "添加行" }));
    fireEvent.click(screen.getByRole("button", { name: "保存资源" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("resources"));
    const saved = handle.getProject();
    expect(saved.resources).toHaveLength(1);
    expect(saved.resources[0]).toMatchObject({
      name: "问卷结果",
      caption: "问卷回收情况",
      kind: "table",
    });
    expect(saved.resources[0].content.content).toHaveLength(4);
    expect(placementCount(saved)).toBe(0);
    expect(screen.getByRole("button", { name: "保存资源" })).toBeDisabled();
  });
  it("rejects an oversized table before reading it and keeps the existing draft intact", async () => {
    setup(); newResource("新建表格");
    fireEvent.change(screen.getByRole("textbox", { name: "资源名称" }), { target: { value: "保留草稿" } });
    const text = vi.fn().mockResolvedValue("replace,me");
    fireEvent.change(screen.getByLabelText("导入资源表格"), { target: { files: [{ name: "huge.csv", size: 3 * 1024 * 1024, text }] } });
    expect(screen.getByRole("alert")).toHaveTextContent("表格超过 2 MB");
    expect(text).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: "资源名称" })).toHaveValue("保留草稿");
    expect(screen.getByRole("textbox", { name: "表格内容" }).querySelectorAll("tr")).toHaveLength(3);
  });
  it("imports a quoted CSV into editable cells before saving it in the library", async () => {
    setup();
    newResource("新建表格");
    fireEvent.change(screen.getByLabelText("导入资源表格"), {
      target: {
        files: [{ name: "调查.csv", text: async () => '项目,人数\n"甲、乙组",12\n丙组,8' }],
      },
    });
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "资源名称" })).toHaveValue("调查"),
    );
    expect(screen.getByRole("textbox", { name: "表格内容" })).toHaveTextContent("甲、乙组");
    fireEvent.change(screen.getByRole("textbox", { name: "资源题注" }), {
      target: { value: "分组人数" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存资源" }));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    const table = handle.getProject().resources[0].content;
    expect(table.content).toHaveLength(3);
    expect(table.content?.[1].content?.[0].content?.[0].content?.[0].text).toBe("甲、乙组");
  });
  it("does not save a formula that Typst cannot compile and validates again before saving valid content", async () => {
    setup();
    newResource("新建公式");
    fireEvent.change(screen.getByRole("textbox", { name: "资源名称" }), {
      target: { value: "回归方程" },
    });
    invoke.mockRejectedValue(new Error("公式括号不匹配"));
    fireEvent.change(screen.getByRole("textbox", { name: "公式内容" }), {
      target: { value: "frac(" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存资源" }));
    await waitFor(() =>
      expect(
        screen.getAllByRole("alert").some((node) => node.textContent?.includes("公式括号不匹配")),
      ).toBe(true),
    );
    expect(handle.getProject().resources).toHaveLength(0);
    invoke.mockResolvedValue("<svg></svg>");
    fireEvent.change(screen.getByRole("textbox", { name: "公式内容" }), {
      target: { value: "y = a + b x" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存资源" }));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(handle.getProject().resources[0].content.attrs?.src).toBe("y = a + b x");
    expect(placementCount(handle.getProject())).toBe(0);
  });
  it("previews image assets after reopening, prevents deletion while used, and keeps placement identity while updating", async () => {
    const project = createProject();
    const resource = {
      ...createResource("image"),
      name: "实验流程",
      caption: "实验流程图",
      content: { type: "image", attrs: { path: "assets/flow.png", width: 75 } },
    };
    project.resources = [resource];
    project.assets["assets/flow.png"] = "AA==";
    project.sections[2].content = normalizeDocument({
      type: "doc",
      content: [{ type: "resourceBlock", attrs: { id: "placement", resourceId: resource.id } }],
    });
    setup(project, resource.id);
    expect(screen.getByRole("img", { name: "实验流程图" })).toHaveAttribute(
      "src",
      "data:image/png;base64,AA==",
    );
    expect(screen.getByRole("button", { name: "删除资源" })).toBeDisabled();
    fireEvent.change(screen.getByRole("textbox", { name: "资源题注" }), {
      target: { value: "修改后的流程图" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存资源" }));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(handle.getProject().resources[0].caption).toBe("修改后的流程图");
    expect(handle.getProject().sections[2].content.content?.[0].attrs).toMatchObject({
      id: "placement",
      resourceId: resource.id,
    });
  });
  it("keeps newly created drafts out of the project when closing without saving", () => {
    setup();
    newResource("新建图片");
    fireEvent.click(screen.getByRole("button", { name: "完成" }));
    expect(screen.getByText("还有 1 个资源尚未保存。")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "放弃未保存修改" }));
    expect(useThesisStore.getState().dialog).toBeNull();
    expect(handle.getProject().resources).toHaveLength(0);
    expect(save).not.toHaveBeenCalled();
  });
  it("does not persist image bytes from another resource's unsaved draft", async () => {
    setup();
    newResource("新建图片");
    fireEvent.change(screen.getByLabelText("导入资源图片"), {
      target: {
        files: [new File([new Uint8Array([137, 80, 78, 71])], "未保存.png", { type: "image/png" })],
      },
    });
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "资源名称" })).toHaveValue("未保存"),
    );
    newResource("新建表格");
    fireEvent.change(screen.getByRole("textbox", { name: "资源名称" }), {
      target: { value: "已保存表格" },
    });
    fireEvent.change(screen.getByRole("textbox", { name: "资源题注" }), {
      target: { value: "结果" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存资源" }));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    expect(handle.getProject().resources.map((resource) => resource.kind)).toEqual(["table"]);
    expect(handle.getProject().assets).toEqual({});
  });
  it("imports image bytes into the project and discards a draft's duplicated data URL after save", async () => {
    setup();
    newResource("新建图片");
    const file = new File([new Uint8Array([137, 80, 78, 71])], "实验图.png", { type: "image/png" });
    fireEvent.change(screen.getByLabelText("导入资源图片"), { target: { files: [file] } });
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "资源名称" })).toHaveValue("实验图"),
    );
    fireEvent.change(screen.getByRole("textbox", { name: "资源题注" }), {
      target: { value: "实验结果" },
    });
    fireEvent.click(screen.getByRole("button", { name: "保存资源" }));
    await waitFor(() => expect(save).toHaveBeenCalledOnce());
    const project = handle.getProject();
    const path = String(project.resources[0].content.attrs?.path);
    expect(project.assets[path]).toBe("iVBORw==");
    expect(project.resources[0].content.attrs?.src).toBeUndefined();
    expect(screen.getByRole("img", { name: "实验结果" })).toHaveAttribute(
      "src",
      "data:image/png;base64,iVBORw==",
    );
    expect(screen.getByRole("button", { name: "保存资源" })).toBeDisabled();
  });
});
