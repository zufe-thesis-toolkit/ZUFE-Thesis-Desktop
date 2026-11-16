// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	createProject,
	createSection,
	normalizeDocument,
} from "@zufe/thesis-editor/model";
import { adoptThesisSession, useThesisStore } from "./store";
import { ThesisOutline } from "./ThesisOutline";
beforeEach(() => {
	const project = createProject();
	project.sections[2].content = normalizeDocument({
		type: "doc",
		content: [
			{
				type: "heading",
				attrs: { level: 1 },
				content: [{ type: "text", text: "绪论" }],
			},
			{
				type: "heading",
				attrs: { level: 2 },
				content: [{ type: "text", text: "研究背景" }],
			},
			{
				type: "heading",
				attrs: { level: 3 },
				content: [{ type: "text", text: "研究问题" }],
			},
		],
	});
	project.sections.push(createSection("appendix", "问卷"));
	adoptThesisSession({
		projectId: "outline",
		documentPath: ".thesis/document.json",
		project,
	});
});
describe("thesis navigation hierarchy", () => {
	it("shows a single chapter title with progressively indented numbered headings", () => {
		render(<ThesisOutline />);
		expect(screen.getAllByText("绪论")).toHaveLength(1);
		const chapter = screen.getByRole("button", { name: "1 绪论" });
		const subsection = screen.getByRole("button", { name: "1.1 研究背景" });
		const detail = screen.getByRole("button", { name: "1.1.1 研究问题" });
		expect(chapter.parentElement).toHaveStyle({ paddingLeft: "24px" });
		expect(subsection.parentElement).toHaveStyle({ paddingLeft: "36px" });
		expect(detail.parentElement).toHaveStyle({ paddingLeft: "48px" });
		fireEvent.click(screen.getByLabelText("展开或收起正文"));
		expect(screen.queryByText("绪论")).toBeNull();
		expect(screen.getByText("中文摘要")).toBeInTheDocument();
	});
	it("keeps special-part icons and bibliography in the template's output order", () => {
		render(<ThesisOutline />);
		for (const label of ["中文摘要", "英文摘要", "正文", "结论", "致谢"])
			expect(
				screen.getByRole("button", { name: label }).querySelector("svg"),
			).not.toBeNull();
		const labels = Array.from(document.querySelectorAll("button")).map(
			(button) => button.textContent,
		);
		expect(labels.indexOf("结论")).toBeLessThan(labels.indexOf("参考文献"));
		expect(labels.indexOf("参考文献")).toBeLessThan(labels.indexOf("附录 A"));
		expect(labels.indexOf("附录 A")).toBeLessThan(labels.indexOf("致谢"));
	});
});

function openSectionMenu(name: string) {
	fireEvent.pointerDown(screen.getByRole("button", { name: `设置${name}` }), {
		button: 0,
		ctrlKey: false,
		pointerType: "mouse",
	});
}
function mockCommands() {
	const dispatch = vi.fn().mockReturnValue(true);
	useThesisStore.setState({ handle: { dispatch, flush: vi.fn(), editor: { isDestroyed: false, view: { focus: vi.fn() } } } as never });
	return dispatch;
}

describe("fixed template sections", () => {
	it("uses fixed labels and offers only the output toggle for abstracts, conclusion and acknowledgements", () => {
		const project = useThesisStore.getState().session!.project;
		for (const section of project.sections)
			if (
				[
					"abstract-cn",
					"abstract-en",
					"conclusion",
					"acknowledgements",
				].includes(section.kind)
			)
				section.title = "不应成为模板名称";
		const dispatch = mockCommands();
		render(<ThesisOutline />);
		expect(screen.queryByText("不应成为模板名称")).toBeNull();
		for (const title of ["中文摘要", "英文摘要", "结论", "致谢"]) {
			const row = screen.getByRole("button", { name: title });
			expect(row.closest("[draggable]")).toHaveAttribute("draggable", "false");
			openSectionMenu(title);
			expect(screen.getAllByRole("menuitem")).toHaveLength(1);
			const toggle = screen.getByRole("menuitem", { name: "暂不输出此部分" });
			fireEvent.click(toggle);
			expect(dispatch).toHaveBeenLastCalledWith(
				expect.objectContaining({
					type: "updateSection",
					patch: { enabled: false },
				}),
			);
		}
	});
	it("adds only chapters and appendices, each with its own icon", () => {
		const dispatch = mockCommands();
		render(<ThesisOutline />);
		fireEvent.pointerDown(
			screen.getByRole("button", { name: "添加论文部分" }),
			{ button: 0, ctrlKey: false, pointerType: "mouse" },
		);
		const items = screen.getAllByRole("menuitem");
		expect(items.map((item) => item.textContent)).toEqual(["正文章节", "附录"]);
		for (const item of items) expect(item.querySelector("svg")).not.toBeNull();
		fireEvent.click(screen.getByRole("menuitem", { name: "附录" }));
		expect(dispatch).toHaveBeenCalledWith({
			type: "addSection",
			kind: "appendix",
		});
	});
	it("keeps appendix order controls inside the fixed appendix region without rename or drag", () => {
		const project = useThesisStore.getState().session!.project;
		const first = project.sections.find(
			(section) => section.kind === "appendix",
		)!;
		const second = createSection("appendix", "内部旧名称");
		project.sections.push(second);
		const dispatch = mockCommands();
		render(<ThesisOutline />);
		expect(
			screen.getByRole("button", { name: "附录 A" }).closest("[draggable]"),
		).toHaveAttribute("draggable", "false");
		expect(screen.getByRole("button", { name: "附录 B" })).toBeInTheDocument();
		expect(screen.queryByText("问卷")).toBeNull();
		openSectionMenu("附录 A");
		expect(screen.queryByRole("menuitem", { name: "重命名" })).toBeNull();
		fireEvent.click(screen.getByRole("menuitem", { name: "下移" }));
		expect(dispatch).toHaveBeenCalledWith({
			type: "moveSection",
			id: second.id,
			before: first.id,
		});
	});
	it("accepts chapter drag order only between body sections", () => {
		const project = useThesisStore.getState().session!.project;
		const first = project.sections.find((section) => section.kind === "body")!;
		const second = createSection("body", "第二章");
		project.sections.push(second);
		const appendix = project.sections.find(
			(section) => section.kind === "appendix",
		)!;
		const dispatch = mockCommands();
		render(<ThesisOutline />);
		const target = screen
			.getByRole("button", { name: "第二章" })
			.closest("[draggable]")!;
		expect(target).toHaveAttribute("draggable", "true");
		fireEvent.drop(target, { dataTransfer: { getData: () => appendix.id } });
		expect(dispatch).not.toHaveBeenCalled();
		fireEvent.drop(target, { dataTransfer: { getData: () => first.id } });
		expect(dispatch).toHaveBeenCalledWith({
			type: "moveSection",
			id: first.id,
			before: second.id,
		});
	});
});
