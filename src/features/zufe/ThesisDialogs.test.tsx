// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProject } from "@zufe/thesis-editor/model";
const { invoke, save, compile } = vi.hoisted(() => ({
	invoke: vi.fn(),
	save: vi.fn(),
	compile: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./store", async (importOriginal) => ({
	...(await importOriginal<typeof import("./store")>()),
	saveThesisProject: save,
	compileThesisProject: compile,
}));
import { ThesisDialogs } from "./ThesisDialogs";
import { useThesisStore } from "./store";

beforeEach(() => {
	invoke.mockReset();
	save.mockReset().mockResolvedValue(undefined);
	compile.mockReset().mockResolvedValue(undefined);
});
afterEach(() => {
	cleanup();
	useThesisStore.setState({
		session: null,
		projectId: null,
		dialog: null,
		handle: null,
	});
});

function setup(dialog: "bibliography" | "export", author = "张三") {
	const project = createProject();
	project.info.title = "一篇论文";
	project.info.author = "实名作者";
	project.bibliography = [
		{
			id: "stable-reference",
			key: "original2026",
			type: "article",
			fields: {
				title: "原文献标题",
				author,
				year: "2026",
				note: "保留导入字段",
			},
		},
	];
	const dispatch = vi.fn().mockReturnValue(true);
	useThesisStore.setState({
		projectId: "paper",
		dialog,
		session: {
			projectId: "paper",
			documentPath: ".thesis/document.json",
			project,
		},
		handle: { dispatch, flush: vi.fn() } as never,
	});
	render(<ThesisDialogs />);
	return { project, dispatch };
}

describe("thesis dialogs", () => {
	it("keeps citation identity and imported fields when a beginner edits a reference title", async () => {
		const { dispatch } = setup("bibliography");
		fireEvent.change(screen.getByRole("textbox", { name: "标题" }), {
			target: { value: "修改后的文献标题" },
		});
		fireEvent.click(screen.getByRole("button", { name: "保存" }));
		await waitFor(() => expect(save).toHaveBeenCalledWith("paper"));
		expect(dispatch).toHaveBeenCalledWith({
			type: "setBibliography",
			entries: [
				expect.objectContaining({
					id: "stable-reference",
					key: "original2026",
					fields: expect.objectContaining({
						title: "修改后的文献标题",
						note: "保留导入字段",
					}),
				}),
			],
		});
		expect(screen.queryByRole("textbox", { name: "引用键" })).toBeNull();
	});
	it("stores author names entered with either semicolon as standard BibTeX names", async () => {
		const { dispatch } = setup("bibliography");
		const author = screen.getByRole("textbox", { name: "作者" });
		fireEvent.change(author, { target: { value: "张三；李四; Doe, Jane" } });
		expect(author).toHaveValue("张三；李四; Doe, Jane");
		fireEvent.click(screen.getByRole("button", { name: "保存" }));
		await waitFor(() => expect(save).toHaveBeenCalledWith("paper"));
		expect(dispatch).toHaveBeenCalledWith(
			expect.objectContaining({
				entries: [
					expect.objectContaining({
						id: "stable-reference",
						key: "original2026",
						fields: expect.objectContaining({
							author: "张三 and 李四 and Doe, Jane",
							note: "保留导入字段",
						}),
					}),
				],
			}),
		);
	});
	it("shows imported authors readably and preserves braced institutions and comma surnames when edited", async () => {
		const original =
			"{Research and Development; Foundation} and Doe, Jane and {ACME {Science and Arts} Institute}";
		const { dispatch } = setup("bibliography", original);
		const author = screen.getByRole("textbox", { name: "作者" });
		expect(author).toHaveValue(
			"{Research and Development; Foundation}；Doe, Jane；{ACME {Science and Arts} Institute}",
		);
		fireEvent.change(author, {
			target: { value: `${(author as HTMLInputElement).value}；李四` },
		});
		fireEvent.click(screen.getByRole("button", { name: "保存" }));
		await waitFor(() => expect(save).toHaveBeenCalledWith("paper"));
		expect(dispatch).toHaveBeenCalledWith(
			expect.objectContaining({
				entries: [
					expect.objectContaining({
						fields: expect.objectContaining({
							author: `${original} and 李四`,
							note: "保留导入字段",
						}),
					}),
				],
			}),
		);
	});
	it("retains a trailing separator while typing and does not save an empty author", async () => {
		const { dispatch } = setup("bibliography");
		const author = screen.getByRole("textbox", { name: "作者" });
		fireEvent.change(author, { target: { value: "张三；" } });
		expect(author).toHaveValue("张三；");
		fireEvent.change(author, { target: { value: "张三；李四；" } });
		fireEvent.click(screen.getByRole("button", { name: "保存" }));
		await waitFor(() => expect(save).toHaveBeenCalledWith("paper"));
		expect(dispatch).toHaveBeenCalledWith(
			expect.objectContaining({
				entries: [
					expect.objectContaining({
						fields: expect.objectContaining({ author: "张三 and 李四" }),
					}),
				],
			}),
		);
	});

	it("saves the open bibliography draft on the Office save shortcut", async () => {
		const { dispatch } = setup("bibliography");
		const title = screen.getByRole("textbox", { name: "标题" });
		fireEvent.change(title, { target: { value: "快捷键保存的标题" } });
		fireEvent.keyDown(title, { key: "s", ctrlKey: true });
		await waitFor(() => expect(save).toHaveBeenCalledWith("paper"));
		expect(dispatch).toHaveBeenCalledWith(
			expect.objectContaining({
				entries: [
					expect.objectContaining({
						fields: expect.objectContaining({ title: "快捷键保存的标题" }),
					}),
				],
			}),
		);
	});

	it("does not report a failed bibliography edit as saved", async () => {
		const { dispatch } = setup("bibliography");
		dispatch.mockReturnValue(false);
		fireEvent.click(screen.getByRole("button", { name: "保存" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"文献库未能应用",
		);
		expect(save).not.toHaveBeenCalled();
		expect(useThesisStore.getState().dialog).toBe("bibliography");
	});
	it("exports anonymous PDF through the native save picker without changing the identified document", async () => {
		invoke.mockImplementation(async (command) =>
			command === "pick_save_path" ? "/Export/匿名.pdf" : undefined,
		);
		const { project } = setup("export");
		fireEvent.click(screen.getByRole("switch", { name: "导出匿名稿" }));
		fireEvent.click(screen.getByRole("button", { name: "导出 PDF" }));
		await waitFor(() =>
			expect(invoke).toHaveBeenCalledWith(
				"zufe_export_project",
				expect.objectContaining({
					projectId: "paper",
					anonymous: true,
					output: "/Export/匿名.pdf",
				}),
			),
		);
		expect(invoke).toHaveBeenCalledWith("pick_save_path", {
			options: {
				defaultPath: "一篇论文-匿名.pdf",
				filters: [{ name: "PDF", extensions: ["pdf"] }],
			},
		});
		expect(project.info.author).toBe("实名作者");
		expect(save).toHaveBeenCalledWith("paper");
	});
	it("cancelling the save picker leaves the export dialog usable and writes no file", async () => {
		invoke.mockResolvedValue(null);
		setup("export");
		fireEvent.click(screen.getByRole("button", { name: "导出 PDF" }));
		await waitFor(() => expect(invoke).toHaveBeenCalledOnce());
		await waitFor(() =>
			expect(screen.getByRole("button", { name: "导出 PDF" })).toBeEnabled(),
		);
		expect(invoke.mock.calls[0][0]).toBe("pick_save_path");
		expect(useThesisStore.getState().dialog).toBe("export");
	});
});
