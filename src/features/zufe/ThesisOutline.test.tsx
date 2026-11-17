// @vitest-environment happy-dom
import { fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	createProject,
	createResource,
	createSection,
	normalizeDocument,
} from "@zufe/thesis-editor/model";
import { adoptThesisSession, useThesisStore } from "./store";
import { ThesisOutline } from "./ThesisOutline";
import { useBibliographySelection } from "./bibliography-selection";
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
	it("keeps fixed parts in output order and references in a separate sibling section", () => {
		render(<ThesisOutline />);
		const structure = screen.getByTestId("document-outline");
		const bibliography = screen.getByTestId("document-bibliography");
		expect(structure.parentElement).toBe(bibliography.parentElement);
		expect(within(structure).queryByText("参考文献")).toBeNull();
		for (const label of ["中文摘要", "英文摘要", "正文", "结论", "致谢"])
			expect(
				screen.getByRole("button", { name: label }).querySelector("svg"),
			).not.toBeNull();
		expect(
			screen.getByRole("button", { name: "中文摘要" }).querySelector("svg"),
		).toHaveClass("lucide-text-align-start");
		const labels = within(structure)
			.getAllByRole("button")
			.map((button) => button.textContent);
		expect(labels.indexOf("结论")).toBeLessThan(labels.indexOf("附录 A"));
		expect(labels.indexOf("附录 A")).toBeLessThan(labels.indexOf("致谢"));
	});
	it("folds abstract and appendix folders independently and indents their children", () => {
		const project = useThesisStore.getState().session!.project;
		project.sections.push(createSection("appendix", "访谈"));
		render(<ThesisOutline />);
		const abstracts = screen.getByRole("group", { name: "摘要内容" });
		const appendices = screen.getByRole("group", { name: "附录内容" });
		for (const name of ["中文摘要", "英文摘要"])
			expect(
				within(abstracts).getByRole("button", { name }).parentElement,
			).toHaveStyle({ paddingLeft: "24px" });
		for (const name of ["附录 A", "附录 B"])
			expect(
				within(appendices).getByRole("button", { name }).parentElement,
			).toHaveStyle({ paddingLeft: "24px" });
		fireEvent.click(screen.getByRole("button", { name: "摘要" }));
		expect(screen.queryByRole("group", { name: "摘要内容" })).toBeNull();
		expect(screen.getByRole("button", { name: "附录 A" })).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "展开或收起附录" }));
		expect(screen.queryByRole("group", { name: "附录内容" })).toBeNull();
		expect(screen.getByRole("button", { name: "1 绪论" })).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "展开或收起摘要" }));
		expect(
			screen.getByRole("button", { name: "中文摘要" }),
		).toBeInTheDocument();
	});
	it("navigates the cover from its row and opens full metadata only from its menu", () => {
		const focusCover = vi.fn();
		mockCommands();
		useThesisStore.setState({
			handle: { ...useThesisStore.getState().handle!, focusCover } as never,
		});
		render(<ThesisOutline />);
		fireEvent.click(screen.getByRole("button", { name: "封面" }));
		expect(focusCover).toHaveBeenCalledOnce();
		expect(useThesisStore.getState().dialog).toBeNull();
		openSectionMenu("封面");
		fireEvent.click(screen.getByRole("menuitem", { name: "编辑论文信息" }));
		expect(useThesisStore.getState().dialog).toBe("metadata");
		expect(focusCover).toHaveBeenCalledOnce();
	});
  it("keeps resources parallel to structure and bibliography and opens their library editors", () => {
    const project = useThesisStore.getState().session!.project;
    const resource = { ...createResource("table"), name: "问卷汇总", caption: "问卷结果" };
    project.resources = [resource];
    render(<ThesisOutline />);
    const resources = screen.getByTestId("document-resources");
    expect(resources.parentElement).toBe(screen.getByTestId("document-outline").parentElement);
    expect(resources.parentElement).toBe(screen.getByTestId("document-bibliography").parentElement);
    fireEvent.click(screen.getByRole("button", { name: "论文结构" }));
    fireEvent.click(screen.getByRole("button", { name: "编辑资源：问卷汇总" }));
    expect(useThesisStore.getState().dialog).toBe("resources");
    expect(useThesisStore.getState().resourceSelectionId).toBe(resource.id);
    fireEvent.click(screen.getByRole("button", { name: "资源库" }));
    expect(screen.queryByRole("button", { name: "编辑资源：问卷汇总" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "管理资源库" }));
    expect(useThesisStore.getState().resourceSelectionId).toBeNull();
  });
	it("keeps references available when the outline is collapsed and opens the chosen entry", () => {
		const project = useThesisStore.getState().session!.project;
		project.bibliography = [
			{ id: "first", key: "ref1", type: "book", fields: { title: "研究方法" } },
			{
				id: "second",
				key: "ref2",
				type: "article",
				fields: { title: "计量分析" },
			},
		];
		render(<ThesisOutline />);
		fireEvent.click(screen.getByRole("button", { name: "论文结构" }));
		expect(screen.queryByText("中文摘要")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "编辑文献：计量分析" }));
		expect(useThesisStore.getState().dialog).toBe("bibliography");
		expect(useBibliographySelection.getState()).toEqual({
			projectId: "outline",
			entryId: "second",
		});
		fireEvent.click(screen.getByRole("button", { name: "文献库" }));
		expect(
			screen.queryByRole("button", { name: "编辑文献：计量分析" }),
		).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "管理文献库" }));
		expect(useBibliographySelection.getState().entryId).toBeNull();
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
	useThesisStore.setState({
		handle: {
			dispatch,
			flush: vi.fn(),
			focus: vi.fn(),
			editor: { isDestroyed: false },
		} as never,
	});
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
	it("moves a dragged content block into a chapter, appendix or abstract without moving its fixed container", () => {
		const project = useThesisStore.getState().session!.project;
		const dispatch = mockCommands();
		render(<ThesisOutline />);
		const transfer = new DataTransfer();
		transfer.setData("application/x-zufe-block", "dragged-paragraph");
		for (const [label, kind] of [
			["1 绪论", "body"],
			["附录 A", "appendix"],
			["中文摘要", "abstract-cn"],
		] as const) {
			const target = screen
				.getByRole("button", { name: label })
				.closest("[draggable]")!;
			fireEvent.dragOver(target, { dataTransfer: transfer });
			expect(target).toHaveClass("[&>div]:bg-primary/15");
			fireEvent.drop(target, { dataTransfer: transfer });
			expect(dispatch).toHaveBeenLastCalledWith({
				type: "moveBlockToSection",
				id: "dragged-paragraph",
				sectionId: project.sections.find((section) => section.kind === kind)!
					.id,
			});
			expect(target).not.toHaveClass("[&>div]:bg-primary/15");
		}
		expect(dispatch).toHaveBeenCalledTimes(3);
		const foreignTransfer = new DataTransfer();
		foreignTransfer.setData("text/plain", "外部文本");
		const target = screen
			.getByRole("button", { name: "中文摘要" })
			.closest("[draggable]")!;
		fireEvent.dragOver(target, { dataTransfer: foreignTransfer });
		expect(target).not.toHaveClass("[&>div]:bg-primary/15");
		fireEvent.drop(target, { dataTransfer: foreignTransfer });
		expect(dispatch).toHaveBeenCalledTimes(3);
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
		fireEvent.drop(target, {
			dataTransfer: {
				getData: (type: string) =>
					type === "application/x-zufe-section" ? appendix.id : "",
			},
		});
		expect(dispatch).not.toHaveBeenCalled();
		fireEvent.drop(target, {
			dataTransfer: {
				getData: (type: string) =>
					type === "application/x-zufe-section" ? first.id : "",
			},
		});
		expect(dispatch).toHaveBeenCalledWith({
			type: "moveSection",
			id: first.id,
			before: second.id,
		});
	});
});
