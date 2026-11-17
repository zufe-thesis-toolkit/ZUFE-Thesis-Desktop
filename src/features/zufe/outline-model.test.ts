import { describe, expect, it } from "vitest";
import {
	createProject,
	createSection,
	normalizeDocument,
	type Section,
} from "@zufe/thesis-editor/model";
import type { Compilation } from "@zufe/thesis-editor";
import {
	buildThesisOutline,
	outlineHeadingDepth,
	outlineSectionActions,
} from "./outline-model";
function chapter(title: string, levels: number[]) {
	const section = createSection("body", title);
	section.content = normalizeDocument({
		type: "doc",
		content: levels.map((level, index) => ({
			type: "heading",
			attrs: { id: `${title}-${index}`, level },
			content: [{ type: "text", text: `${title}${index}` }],
		})),
	});
	return section;
}
function fixture() {
	const project = createProject();
	const first = chapter("first", [1, 2, 3]);
	const second = chapter("second", [1, 2]);
	project.sections = [
		project.sections[0],
		project.sections[1],
		first,
		second,
		project.sections[3],
		project.sections[4],
	];
	return { project, first, second };
}
function numbers(
	section: Section,
	project: ReturnType<typeof createProject>,
	compilation: Compilation | null = null,
) {
	return buildThesisOutline(project, compilation)
		.find((item) => item.section.id === section.id)!
		.headings.map((heading) => heading.number);
}
describe("template-aligned thesis outline", () => {
	it("numbers three heading levels across body sections and updates immediately after reorder or removal", () => {
		const { project, first, second } = fixture();
		expect(numbers(first, project)).toEqual(["1", "1.1", "1.1.1"]);
		expect(numbers(second, project)).toEqual(["2", "2.1"]);
		project.sections.splice(2, 2, second, first);
		project.revision++;
		expect(numbers(second, project)).toEqual(["1", "1.1"]);
		expect(numbers(first, project)).toEqual(["2", "2.1", "2.1.1"]);
		project.sections = project.sections.filter(
			(section) => section.id !== second.id,
		);
		project.revision++;
		expect(numbers(first, project)).toEqual(["1", "1.1", "1.1.1"]);
	});
	it("uses the actual Typst counter behavior for skipped levels", () => {
		const { project, first } = fixture();
		first.content = chapter("skip", [2, 3, 1, 3]).content;
		expect(numbers(first, project)).toEqual(["0.1", "0.1.1", "1", "1.0.1"]);
	});
	it("ignores stale compiler results and never lets a disabled section consume a number", () => {
		const { project, first, second } = fixture();
		const compilation = {
			revision: project.revision,
			references: [{ label: "sec:first-0", number: "7" }],
		} as Compilation;
		expect(numbers(first, project, compilation)[0]).toBe("7");
		project.revision++;
		expect(numbers(first, project, compilation)[0]).toBe("1");
		first.enabled = false;
		expect(numbers(first, project)).toEqual([null, null, null]);
		expect(numbers(second, project)).toEqual(["1", "1.1"]);
	});
	it("derives appendix letters from enabled appendix order while keeping special parts out of body counts", () => {
		const { project, second } = fixture();
		const firstAppendix = createSection("appendix", "问卷");
		const secondAppendix = createSection("appendix", "访谈");
		project.sections.push(firstAppendix, secondAppendix);
		expect(
			buildThesisOutline(project, null)
				.filter((item) => item.section.kind === "appendix")
				.map((item) => item.appendixLetter),
		).toEqual(["A", "B"]);
		firstAppendix.enabled = false;
		expect(
			buildThesisOutline(project, null)
				.filter((item) => item.section.kind === "appendix")
				.map((item) => item.appendixLetter),
		).toEqual([null, "A"]);
		expect(numbers(second, project)).toEqual(["2", "2.1"]);
	});
});

describe("outline template constraints", () => {
	it("locks template labels while keeping renamed body headings and automatic appendix labels", () => {
		const { project, first } = fixture();
		for (const section of project.sections)
			if (section.kind !== "body") section.title = "不适用名称";
		project.sections.push(createSection("appendix", "不显示的手动附录名称"));
		const items = buildThesisOutline(project, null);
		expect(
			items
				.filter((item) => item.section.kind !== "body")
				.map((item) => item.displayTitle),
		).toEqual(["中文摘要", "英文摘要", "结论", "附录 A", "致谢"]);
		expect(
			items.find((item) => item.section.id === first.id)?.displayTitle,
		).toBe("first0");
	});
	it("keeps editing permissions specific to body sections and appendix ordering", () => {
		expect(outlineSectionActions("body")).toEqual({
			rename: true,
			drag: true,
			reorder: true,
			remove: true,
		});
		expect(outlineSectionActions("appendix")).toEqual({
			rename: false,
			drag: false,
			reorder: true,
			remove: true,
		});
		for (const kind of [
			"abstract-cn",
			"abstract-en",
			"conclusion",
			"acknowledgements",
		] as const)
			expect(outlineSectionActions(kind)).toEqual({
				rename: false,
				drag: false,
				reorder: false,
				remove: false,
			});
	});
	it("indents child headings beneath a chapter container even when it has no primary first-level heading", () => {
		const { project, first } = fixture();
		first.content = chapter("nested", [2, 3]).content;
		const item = buildThesisOutline(project, null).find(
			(item) => item.section.id === first.id,
		)!;
		expect(
			item.headings.map((heading) => outlineHeadingDepth(item, heading)),
		).toEqual([3, 4]);
	});
	it("nests headings beneath abstract and appendix folders", () => {
		const { project } = fixture();
		project.sections.push(createSection("appendix", "问卷"));
		for (const section of project.sections) {
			if (["abstract-cn", "abstract-en", "appendix"].includes(section.kind))
				section.content = chapter(section.kind, [1, 2, 3]).content;
		}
		const items = buildThesisOutline(project, null).filter((item) =>
			["abstract-cn", "abstract-en", "appendix"].includes(item.section.kind),
		);
		expect(items).toHaveLength(3);
		for (const item of items)
			expect(
				item.headings.map((heading) => outlineHeadingDepth(item, heading)),
			).toEqual([2, 3, 4]);
	});
	it("allows practice reports to keep the acknowledgements block without outputting it", () => {
		const { project } = fixture();
		project.info.reportStyle = 1;
		const acknowledgement = buildThesisOutline(project, null).find(
			(item) => item.section.kind === "acknowledgements",
		)!;
		expect(acknowledgement.displayTitle).toBe("致谢");
		expect(acknowledgement.included).toBe(false);
		expect(outlineSectionActions(acknowledgement.section.kind).remove).toBe(
			false,
		);
	});
});
