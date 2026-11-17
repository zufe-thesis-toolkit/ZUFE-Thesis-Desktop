// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createProject,
	type BibliographyEntry,
} from "@zufe/thesis-editor/model";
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
import { useBibliographySelection } from "./bibliography-selection";

beforeEach(() => {
	useBibliographySelection.setState({ projectId: null, entryId: null });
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

function setup(
	dialog: "bibliography" | "export",
	author = "张三",
	additional: BibliographyEntry[] = [],
) {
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
	project.bibliography.push(...additional);
	const dispatch = vi.fn().mockReturnValue(true);
	useThesisStore.setState({
		projectId: "paper",
		dialog,
		session: {
			projectId: "paper",
			documentPath: ".thesis/document.json",
			project,
		},
		handle: { dispatch, flush: vi.fn(), focus: vi.fn() } as never,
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
        fireEvent.change(screen.getByRole("textbox", { name: "标题" }), { target: { value: "触发保存" } });
		fireEvent.click(screen.getByRole("button", { name: "保存" }));
		expect(await screen.findByRole("alert")).toHaveTextContent(
			"文献库未能应用",
		);
		expect(save).not.toHaveBeenCalled();
		expect(useThesisStore.getState().dialog).toBe("bibliography");
	});
	it("does not close the next project's dialog when an earlier bibliography save finishes", async () => {
        setup("bibliography");
        let finish!: () => void;
        save.mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
        fireEvent.change(screen.getByRole("textbox", { name: "标题" }), { target: { value: "跨项目待保存" } });
        fireEvent.click(screen.getByRole("button", { name: "保存" }));
        expect(save).toHaveBeenCalledWith("paper");
        act(() => {
            useThesisStore.setState({
                projectId: "next-paper",
                generation: useThesisStore.getState().generation + 1,
                session: { projectId: "next-paper", documentPath: ".thesis/document.json", project: createProject() },
                handle: { dispatch: vi.fn(), flush: vi.fn() } as never,
                dialog: "metadata",
            });
        });
        await act(async () => { finish(); });
        expect(useThesisStore.getState().dialog).toBe("metadata");
        expect(compile).not.toHaveBeenCalled();
    });
	it("opens the selected sidebar reference in the table and preserves each row's draft", async () => {
		useBibliographySelection.setState({
			projectId: "paper",
			entryId: "second-reference",
		});
		const { dispatch } = setup("bibliography", "张三", [
			{
				id: "second-reference",
				key: "second2025",
				type: "book",
				fields: {
					title: "第二条文献",
					author: "李四",
					year: "2025",
					publisher: "大学出版社",
					note: "另一条保留字段",
				},
			},
		]);
		const table = screen.getByRole("table", { name: "文献列表" });
		expect(
			within(table)
				.getAllByRole("columnheader")
				.map((cell) => cell.textContent),
		).toEqual(["标题", "作者", "年份", "文献类型"]);
		expect(within(table).getAllByRole("row")).toHaveLength(3);
		expect(screen.getByRole("textbox", { name: "标题" })).toHaveValue(
			"第二条文献",
		);
		expect(screen.getByRole("textbox", { name: "出版社" })).toHaveValue(
			"大学出版社",
		);
		fireEvent.change(screen.getByRole("textbox", { name: "标题" }), {
			target: { value: "已修改的第二条" },
		});
		fireEvent.click(
			within(table).getByRole("button", { name: "编辑文献：原文献标题" }),
		);
		fireEvent.change(screen.getByRole("textbox", { name: "作者" }), {
			target: { value: "张三；王五" },
		});
		fireEvent.click(
			within(table).getByRole("button", { name: "编辑文献：已修改的第二条" }),
		);
		expect(screen.getByRole("textbox", { name: "标题" })).toHaveValue(
			"已修改的第二条",
		);
		fireEvent.click(screen.getByRole("button", { name: "保存" }));
		await waitFor(() => expect(save).toHaveBeenCalledWith("paper"));
		expect(dispatch).toHaveBeenCalledWith({
			type: "setBibliography",
			entries: [
				expect.objectContaining({
					id: "stable-reference",
					key: "original2026",
					fields: expect.objectContaining({
						author: "张三 and 王五",
						note: "保留导入字段",
					}),
				}),
				expect.objectContaining({
					id: "second-reference",
					key: "second2025",
					fields: expect.objectContaining({
						title: "已修改的第二条",
						note: "另一条保留字段",
					}),
				}),
			],
		});
	});
	it("filters references without discarding hidden entries or the selected draft", async () => {
		const { dispatch } = setup("bibliography", "张三", [
			{
				id: "second-reference",
				key: "second2025",
				type: "book",
				fields: { title: "第二条文献", author: "李四", year: "2025" },
			},
		]);
		fireEvent.change(screen.getByRole("textbox", { name: "标题" }), {
			target: { value: "第一条草稿" },
		});
		fireEvent.change(screen.getByRole("textbox", { name: "查找文献" }), {
			target: { value: "李四" },
		});
		const table = screen.getByRole("table", { name: "文献列表" });
		expect(within(table).getAllByRole("row")).toHaveLength(2);
		expect(
			within(table).queryByRole("button", { name: "编辑文献：第一条草稿" }),
		).toBeNull();
		expect(screen.getByRole("textbox", { name: "标题" })).toHaveValue(
			"第一条草稿",
		);
		fireEvent.click(
			within(table).getByRole("button", { name: "编辑文献：第二条文献" }),
		);
		expect(screen.getByRole("textbox", { name: "标题" })).toHaveValue(
			"第二条文献",
		);
		fireEvent.click(screen.getByRole("button", { name: "保存" }));
		await waitFor(() => expect(save).toHaveBeenCalledWith("paper"));
		const entries = dispatch.mock.calls[0][0].entries;
		expect(entries).toHaveLength(2);
		expect(entries[0].fields.title).toBe("第一条草稿");
	});
  it("previews bibliographic imports and skips duplicate keys without overwriting them", async () => {
    const { dispatch } = setup("bibliography");
    const file = {
      name: "references.bib",
      text: async () =>
        "@book{new2024, title={导入的书籍}, author={Doe, Jane and 张三}, year={2024}, publisher={出版社}, note={完整保留}}",
    };
    fireEvent.change(screen.getByLabelText("导入文献库"), {
      target: { files: [file] },
    });
    expect(await screen.findByRole("region", { name: "文献导入预览" })).toHaveTextContent(
      "将导入 1 篇文献",
    );
    expect(screen.getByRole("textbox", { name: "标题" })).toHaveValue("原文献标题");
    fireEvent.click(screen.getByRole("button", { name: "导入 1 篇文献" }));
    expect(screen.getByRole("textbox", { name: "标题" })).toHaveValue("导入的书籍");
    expect(screen.getByRole("textbox", { name: "作者" })).toHaveValue("Doe, Jane；张三");
    expect(
      within(screen.getByRole("table", { name: "文献列表" })).getAllByRole("row"),
    ).toHaveLength(3);
    fireEvent.change(screen.getByLabelText("导入文献库"), {
      target: { files: [file] },
    });
    expect(await screen.findByRole("region", { name: "文献导入预览" })).toHaveTextContent(
      "跳过 1 篇已存在的文献",
    );
    expect(screen.getByRole("button", { name: "导入 0 篇文献" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("paper"));
    expect(dispatch.mock.calls[0][0].entries).toHaveLength(2);
    expect(dispatch.mock.calls[0][0].entries[1]).toEqual(
      expect.objectContaining({
        key: "new2024",
        fields: expect.objectContaining({ note: "完整保留" }),
      }),
    );
  });
  it("imports only new keys from a mixed library and rejects malformed files without changing the draft", async () => {
    const { dispatch } = setup("bibliography");
    fireEvent.change(screen.getByLabelText("导入文献库"), {
      target: {
        files: [
          {
            name: "mixed.bib",
            text: async () =>
              "@article{original2026,title={不覆盖旧记录}}\n@book{next,title={第二本书},author={张三},year={2025}}",
          },
        ],
      },
    });
    expect(await screen.findByRole("region", { name: "文献导入预览" })).toHaveTextContent(
      "将导入 1 篇文献，跳过 1 篇已存在的文献",
    );
    fireEvent.click(screen.getByRole("button", { name: "导入 1 篇文献" }));
    fireEvent.change(screen.getByLabelText("导入文献库"), {
      target: {
        files: [{ name: "broken.bib", text: async () => "@article{broken,title={缺少结尾" }],
      },
    });
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(save).toHaveBeenCalledWith("paper"));
    expect(dispatch.mock.calls[0][0].entries).toHaveLength(2);
    expect(dispatch.mock.calls[0][0].entries[0].fields.title).toBe("原文献标题");
  });

	it("cancels table deletions without changing the saved thesis", () => {
		const { project, dispatch } = setup("bibliography");
		fireEvent.click(screen.getByRole("button", { name: "删除文献" }));
		expect(screen.queryByRole("textbox", { name: "标题" })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "完成" }));
        fireEvent.click(screen.getByRole("button", { name: "放弃未保存修改" }));
		expect(project.bibliography).toHaveLength(1);
		expect(project.bibliography[0].id).toBe("stable-reference");
		expect(dispatch).not.toHaveBeenCalled();
		expect(save).not.toHaveBeenCalled();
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
