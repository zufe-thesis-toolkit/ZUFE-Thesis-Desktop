// @vitest-environment happy-dom
import { act, fireEvent, render, screen, cleanup } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountThesisEditor, type ThesisEditorHandle } from "@zufe/thesis-editor";
import { createProject, createResource, normalizeDocument } from "@zufe/thesis-editor/model";
import { TypstToolbar } from "@/components/editor/TypstToolbar";
import { ThesisEditorDialog } from "./ThesisEditorDialog";
import { ThesisOutline } from "./ThesisOutline";
import { adoptThesisSession, setThesisEditor, updateThesisProject, useThesisStore } from "./store";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
let handle: ThesisEditorHandle;
beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1500);
  const project = createProject();
  project.sections[2].content = normalizeDocument({ type: "doc", content: [{ type: "paragraph", attrs: { id: "paragraph" }, content: [{ type: "text", text: "论文写作论文" }] }] });
  adoptThesisSession({ projectId: "paper", documentPath: ".thesis/document.json", project });
  const container = document.createElement("div"); document.body.append(container);
  handle = mountThesisEditor(container, {
    project,
    onChange: next => updateThesisProject("paper", next),
    onState: state => useThesisStore.setState({ editorState: state }),
    renderMath: async () => "<svg></svg>",
  });
  setThesisEditor(handle);
  handle.focusBlock("paragraph");
});
afterEach(() => {
  cleanup(); handle.destroy(); setThesisEditor(null); document.body.replaceChildren();
  vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks();
});

function paragraphPosition() {
  let at = 0; handle.editor.state.doc.descendants((node, pos) => { if (node.attrs.id === "paragraph") at = pos; }); return at;
}

describe("retained Oleafly toolbar with the real thesis editor", () => {
  it("formats selected text and undoes the edit through the document history", () => {
    const at = paragraphPosition(); handle.editor.commands.setTextSelection({ from: at + 1, to: at + 3 });
    render(<TypstToolbar />);
    fireEvent.click(screen.getByLabelText("加粗"));
    expect(handle.editor.state.doc.nodeAt(at)?.firstChild?.marks[0]?.type.name).toBe("bold");
    expect(screen.getByLabelText("撤销")).not.toBeDisabled();
    fireEvent.click(screen.getByLabelText("撤销"));
    expect(handle.editor.state.doc.nodeAt(at)?.firstChild?.marks).toHaveLength(0);
    expect(screen.getByLabelText("重做")).not.toBeDisabled();
    expect(screen.getByRole("toolbar")).not.toHaveTextContent(/AI|源码|终端|下载|协作/);
  });

  it("introduces a prepared library resource without exposing object creation in the article", () => {
    const resource = { ...createResource("table"), name: "调查结果", caption: "各项指标" };
    act(() => {
      handle.dispatch({ type: "upsertResource", resource });
    });
    render(
      <>
        <TypstToolbar />
        <ThesisEditorDialog />
      </>,
    );
    expect(screen.queryByLabelText("插入图片")).toBeNull();
    expect(screen.queryByLabelText("插入表格")).toBeNull();
    expect(screen.queryByLabelText("插入公式")).toBeNull();
    fireEvent.click(screen.getByLabelText("引入资源"));
    fireEvent.click(screen.getByRole("button", { name: "引入资源：调查结果" }));
    const placements: string[] = [];
    handle.editor.state.doc.descendants((node) => {
      if (node.type.name === "resourceBlock") placements.push(node.attrs.resourceId);
    });
    expect(placements).toEqual([resource.id]);
    expect(handle.getProject().resources).toHaveLength(1);
    expect(useThesisStore.getState().editorRequest).toBeNull();
  });

  it("keeps library insertion available inside a narrow toolbar overflow", () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(90);
    render(
      <>
        <TypstToolbar />
        <ThesisEditorDialog />
      </>,
    );
    fireEvent.click(screen.getByLabelText("更多编辑工具"));
    fireEvent.click(screen.getByRole("menuitem", { name: "引入资源" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("资源库还是空的");
    fireEvent.click(screen.getByRole("button", { name: "管理资源库" }));
    expect(useThesisStore.getState().dialog).toBe("resources");
    expect(useThesisStore.getState().editorRequest).toBeNull();
  });

  it.each(["body", "appendix"] as const)("keeps keyboard focus in a newly added %s after the Add menu finishes closing", kind => {
    render(<ThesisOutline />);
    const trigger = screen.getByRole("button", { name: "添加论文部分" });
    trigger.focus();
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(screen.getByRole("menuitem", { name: kind === "body" ? "正文章节" : "附录" }));
    act(() => { vi.advanceTimersByTime(50); });
    const section = handle.getProject().sections.filter(item => item.kind === kind).at(-1)!;
    expect(document.activeElement).toBe(document.querySelector(".zufe-page-input"));
    expect(handle.editor.state.selection.$head.node(1).attrs.id).toBe(section.id);
    act(() => { handle.editor.commands.insertContent("新增部分立即输入"); });
    expect(handle.getProject().sections.find(item => item.id === section.id)?.content.content?.[0].content?.some(node => node.text?.includes("新增部分立即输入"))).toBe(true);
    expect(document.activeElement).toBe(document.querySelector(".zufe-page-input"));
  });

  it("returns focus to the Add button when its menu is cancelled", () => {
    render(<ThesisOutline />);
    const trigger = screen.getByRole("button", { name: "添加论文部分" });
    trigger.focus();
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    act(() => { vi.advanceTimersByTime(50); });
    expect(document.activeElement).toBe(trigger);
    expect(handle.getProject().sections.filter(item => item.kind === "body")).toHaveLength(1);
  });

  it("confirms deletion of a populated section and keeps it undoable", () => {
    render(<><ThesisOutline /><TypstToolbar /></>);
    const section = handle.getProject().sections.find(item => item.kind === "body")!;
    fireEvent.pointerDown(screen.getByLabelText("设置绪论"), { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(screen.getByRole("menuitem", { name: "删除此部分" }));
    expect(screen.getByRole("dialog")).toHaveTextContent("删除“绪论”？");
    expect(handle.getProject().sections.some(item => item.id === section.id)).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(handle.getProject().sections.some(item => item.id === section.id)).toBe(true);
    fireEvent.pointerDown(screen.getByLabelText("设置绪论"), { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(screen.getByRole("menuitem", { name: "删除此部分" }));
    fireEvent.click(screen.getByRole("button", { name: "删除此部分" }));
    expect(handle.getProject().sections.some(item => item.id === section.id)).toBe(false);
    fireEvent.click(screen.getByLabelText("撤销"));
    expect(handle.getProject().sections.find(item => item.id === section.id)?.content).toMatchObject(section.content);
  });

  it("renames a chapter heading and its section together in one undo step", () => {
    handle.dispatch({ type: "heading", level: 1 });
    const section = handle.getProject().sections.find(item => item.kind === "body")!;
    render(<><ThesisOutline /><TypstToolbar /></>);
    fireEvent.pointerDown(screen.getByLabelText("设置论文写作论文"), { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(screen.getByRole("menuitem", { name: "重命名" }));
    expect(screen.getByLabelText("名称")).toHaveValue("论文写作论文");
    fireEvent.change(screen.getByLabelText("名称"), { target: { value: "研究方法" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    const updated = handle.getProject().sections.find(item => item.id === section.id)!;
    expect(updated.title).toBe("研究方法");
    expect(updated.content.content![0].content![0].text).toBe("研究方法");
    expect(screen.getByRole("button", { name: "1 研究方法" })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("撤销"));
    const restored = handle.getProject().sections.find(item => item.id === section.id)!;
    expect(restored.title).toBe("绪论"); expect(restored.content.content![0].content![0].text).toBe("论文写作论文");
  });

  it("removes an empty appendix without a confirmation step", () => {
    handle.dispatch({ type: "addSection", kind: "appendix" });
    render(<ThesisOutline />);
    const section = handle.getProject().sections.find(item => item.kind === "appendix")!;
    fireEvent.pointerDown(screen.getByLabelText("设置附录 A"), { button: 0, ctrlKey: false, pointerType: "mouse" });
    fireEvent.click(screen.getByRole("menuitem", { name: "删除此部分" }));
    expect(handle.getProject().sections.some(item => item.id === section.id)).toBe(false);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("finds, moves between and replaces real document matches", () => {
    render(<><TypstToolbar /><ThesisEditorDialog /></>);
    fireEvent.click(screen.getByLabelText("查找与替换"));
    fireEvent.change(screen.getByLabelText("查找内容"), { target: { value: "论文" } });
    expect(screen.getByRole("status")).toHaveTextContent("第 1 处，共 2 处");
    fireEvent.click(screen.getByLabelText("下一个匹配"));
    expect(screen.getByRole("status")).toHaveTextContent("第 2 处，共 2 处");
    fireEvent.change(screen.getByLabelText("替换为"), { target: { value: "研究" } });
    fireEvent.click(screen.getByText("全部替换"));
    expect(handle.editor.state.doc.textContent).toContain("研究写作研究");
  });

  it("opens a separate bibliography picker and inserts stable citation targets", () => {
    act(() => handle.dispatch({ type: "setBibliography", entries: [{ id: "reference-id", key: "author2026", type: "book", fields: { title: "写作指南", author: "作者", year: "2026" } }] }));
    render(<><TypstToolbar /><ThesisEditorDialog /></>);
    fireEvent.click(screen.getByLabelText("引用文献"));
    expect(screen.queryByText("author2026")).toBeNull(); expect(screen.getByText("作者 · 2026")).toBeInTheDocument();
    fireEvent.click(screen.getByText("写作指南"));
    const references: string[] = [];
    handle.editor.state.doc.descendants(node => { if (node.type.name === "reference") references.push(String(node.attrs.target)); });
    expect(references).toContain("reference-id");
    expect(useThesisStore.getState().editorRequest).toBeNull();
  });
});
