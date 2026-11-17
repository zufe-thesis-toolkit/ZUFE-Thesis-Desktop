// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/core";
import { mountThesisEditor, type ThesisEditorHandle } from "@zufe/thesis-editor";
import { createProject, plainText, type NodeJSON, type Project } from "@zufe/thesis-editor/model";
const { save } = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("./store", async (original) => ({
  ...(await original<typeof import("./store")>()),
  saveThesisProject: save,
}));
import { ThesisDialogs } from "./ThesisDialogs";
import { adoptThesisSession, setThesisEditor, updateThesisProject, useThesisStore } from "./store";
import { prepareThesisWindowClose } from "./window-close-guard";
let handle: ThesisEditorHandle;
beforeEach(() => { save.mockReset().mockResolvedValue(undefined); });
function open(project = createProject()) {
  adoptThesisSession({ projectId: "abstract", documentPath: ".thesis/document.json", project });
  const container = document.createElement("div");
  document.body.append(container);
  handle = mountThesisEditor(container, {
    project,
    onChange: (next) => updateThesisProject("abstract", next),
    renderMath: async () => "<svg></svg>",
  });
  setThesisEditor(handle);
  useThesisStore.setState({ dialog: "abstract" });
  render(<ThesisDialogs />);
}
afterEach(() => {
  cleanup(); handle?.destroy(); setThesisEditor(null);
  useThesisStore.setState({ session: null, dialog: null });
  document.body.replaceChildren();
});
function tab(name: string) {
  fireEvent.mouseDown(screen.getByRole("tab", { name }), { button: 0, ctrlKey: false });
}
function editor(language = "中文") {
  return (screen.getByRole("textbox", { name: `${language}摘要正文` }) as HTMLElement & { editor: Editor }).editor;
}
function insert(text: string, language = "中文") {
  act(() => { editor(language).commands.insertContent(text); });
}
function richProject(): Project {
  const project = createProject();
  project.sections[0].content.content![0].content = [
    { type: "text", text: "研究目的", marks: [{ type: "bold" }] },
    { type: "reference", attrs: { id: "abstract-ref", target: project.sections[2].id } },
    { type: "text", text: "结果", marks: [{ type: "italic" }] },
    { type: "footnote", attrs: { id: "abstract-footnote", content: "原始脚注" } },
    { type: "text", text: "。" },
  ];
  return project;
}
function openFootnote() {
  fireEvent.mouseDown(editor().view.dom.querySelector(".footnote-marker")!);
  return screen.getByPlaceholderText("填写脚注内容…");
}

describe("dedicated abstract and keyword window", () => {
  it("closes an untouched draft without prompting or retaining editor instances", async () => {
    open(); const cn = editor(); tab("英文摘要"); const en = editor("英文");
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    await waitFor(() => expect(useThesisStore.getState().dialog).toBeNull());
    expect(cn.isDestroyed).toBe(true); expect(en.isDestroyed).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });
  it("keeps both language drafts while switching tabs and saves real Enter paragraphs with keywords", async () => {
    open(); const cn = editor(); const firstId = cn.state.doc.firstChild!.firstChild!.attrs.id;
    insert("研究目的。");
    fireEvent.keyDown(cn.view.dom, { key: "Enter" });
    insert("研究结果。");
    fireEvent.change(screen.getByRole("textbox", { name: "中文关键词" }), { target: { value: "研究；结果" } });
    tab("英文摘要"); insert("Purpose and results.", "英文");
    fireEvent.change(screen.getByRole("textbox", { name: "英文关键词" }), { target: { value: "research; results" } });
    tab("中文摘要");
    expect(editor().state.doc.firstChild!.childCount).toBe(2);
    expect(editor().view.dom).toHaveTextContent("研究目的。研究结果。");
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(useThesisStore.getState().dialog).toBeNull());
    const project = handle.getProject();
    expect(project.sections[0].content.content?.map(plainText)).toEqual(["研究目的。", "研究结果。"]);
    expect(project.sections[0].content.content?.[0].attrs?.id).toBe(firstId);
    expect(plainText(project.sections[1].content)).toBe("Purpose and results.");
    expect(project.info.keywordsEn).toEqual(["research", "results"]);
  });
  it("preserves marked text, reference targets and footnotes when changing a paragraph", async () => {
    const project = richProject(); open(project);
    const initial = structuredClone(editor().getJSON().content![0].content![0]) as NodeJSON;
    act(() => { editor().commands.setTextSelection(2); });
    insert("新增");
    fireEvent.keyDown(editor().view.dom, { key: "s", ctrlKey: true });
    await waitFor(() => expect(useThesisStore.getState().dialog).toBeNull());
    const paragraph = handle.getProject().sections[0].content.content![0];
    expect(paragraph.attrs?.id).toBe(initial.attrs?.id);
    expect(paragraph.content).toContainEqual({ type: "text", text: "新增研究目的", marks: [{ type: "bold" }] });
    expect(paragraph.content).toContainEqual({ type: "text", text: "结果", marks: [{ type: "italic" }] });
    expect(paragraph.content).toContainEqual(initial.content!.find(node => node.type === "reference"));
    expect(paragraph.content).toContainEqual(initial.content!.find(node => node.type === "footnote"));
    expect(handle.getProject().sections.slice(2)).toMatchObject(project.sections.slice(2));
    expect(save).toHaveBeenCalledOnce();
  });
  it("edits existing footnotes within dialog focus and commits pending text on the save shortcut", async () => {
    open(richProject()); const field = openFootnote();
    expect(screen.getByRole("dialog")).toContainElement(field);
    expect(field).toHaveFocus();
    fireEvent.input(field, { target: { value: "修改后的脚注" } });
    fireEvent.keyDown(field, { key: "s", metaKey: true });
    await waitFor(() => expect(useThesisStore.getState().dialog).toBeNull());
    expect(handle.getProject().sections[0].content.content![0].content).toContainEqual(expect.objectContaining({ type: "footnote", attrs: expect.objectContaining({ id: "abstract-footnote", content: "修改后的脚注" }) }));
    expect(document.querySelector(".footnote-pop")).toBeNull();
  });
  it("guards a native quit even when only a focused footnote popup contains pending changes", async () => {
    open(richProject()); const field = openFootnote();
    fireEvent.input(field, { target: { value: "脚注草稿" } });
    let attempt!: Promise<boolean>;
    act(() => { attempt = prepareThesisWindowClose(); });
    fireEvent.click(screen.getByRole("button", { name: "继续编辑" }));
    expect(await attempt).toBe(false);
    expect(field).toHaveValue("脚注草稿");
    expect(handle.getProject().sections[0].content.content![0].content).toContainEqual({ type: "footnote", attrs: { id: "abstract-footnote", content: "原始脚注" } });
    act(() => { attempt = prepareThesisWindowClose(); });
    fireEvent.click(screen.getByRole("button", { name: "放弃未保存修改" }));
    expect(await attempt).toBe(true);
    expect(document.querySelector(".footnote-pop")).toBeNull();
  });
  it("does not save or close while a Chinese input composition is pending", async () => {
    open(); const dom = editor().view.dom;
    fireEvent.compositionStart(dom);
    fireEvent.keyDown(dom, { key: "s", ctrlKey: true, isComposing: true });
    let allowed!: boolean;
    await act(async () => { allowed = await prepareThesisWindowClose(); });
    expect(allowed).toBe(false); expect(save).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("请先确认当前输入法候选文字");
    fireEvent.compositionEnd(dom);
  });
  it("retains the applied draft after disk-save failure and allows a safe retry", async () => {
    open(); insert("未写入磁盘的摘要");
    save.mockRejectedValueOnce(new Error("磁盘不可写"));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await screen.findByRole("alert");
    expect(screen.getByRole("alert")).toHaveTextContent("磁盘不可写");
    expect(editor().view.dom).toHaveTextContent("未写入磁盘的摘要");
    const revision = handle.getProject().revision;
    fireEvent.click(screen.getByRole("button", { name: "重试保存" }));
    await waitFor(() => expect(useThesisStore.getState().dialog).toBeNull());
    expect(handle.getProject().revision).toBe(revision);
  });
});
