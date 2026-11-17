import {
	buildRegistry,
	plainText,
	sectionAvailable,
	walkDocument,
	type Project,
	type Section,
	type SectionKind,
} from "@zufe/thesis-editor/model";
import type { Compilation } from "@zufe/thesis-editor";

export const THESIS_SECTION_ORDER: SectionKind[] = [
	"abstract-cn",
	"abstract-en",
	"body",
	"conclusion",
	"appendix",
	"acknowledgements",
];
export const THESIS_SECTION_NAMES: Record<SectionKind, string> = {
	"abstract-cn": "中文摘要",
	"abstract-en": "英文摘要",
	body: "正文章节",
	conclusion: "结论",
	appendix: "附录",
	acknowledgements: "致谢",
};
export function outlineSectionActions(kind: SectionKind) {
	return {
		rename: kind === "body",
		drag: kind === "body",
		reorder: kind === "body" || kind === "appendix",
		remove: kind === "body" || kind === "appendix",
	};
}
export interface OutlineHeading {
	id: string;
	title: string;
	level: number;
	number: string | null;
}
export interface OutlineSection {
	section: Section;
	headings: OutlineHeading[];
	included: boolean;
	appendixLetter: string | null;
	displayTitle: string;
}

function alphabeticNumber(value: number): string {
	let label = "";
	for (let next = value; next > 0; next = Math.floor((next - 1) / 26))
		label = String.fromCharCode(65 + ((next - 1) % 26)) + label;
	return label;
}

/** Keep the pending outline in the template's order; resolved compiler numbers win. */
export function buildThesisOutline(
	project: Project,
	compilation: Compilation | null,
): OutlineSection[] {
	const targets = new Map(
		buildRegistry(project).map((target) => [target.id, target]),
	);
	const resolved = new Map(
		compilation?.revision === project.revision
			? compilation.references.map((reference) => [
					reference.label,
					reference.number,
				])
			: [],
	);
	const sections = [...project.sections].sort(
		(a, b) =>
			THESIS_SECTION_ORDER.indexOf(a.kind) -
			THESIS_SECTION_ORDER.indexOf(b.kind),
	);
	const counters: number[] = [];
	let appendix = 0;
	return sections.map((section) => {
		const included = sectionAvailable(project, section.kind, section.enabled);
		const headings: OutlineHeading[] = [];
		const appendixLetter =
			section.kind === "appendix" && included
				? alphabeticNumber(++appendix)
				: null;
		walkDocument(section.content, (node) => {
			if (node.type !== "heading") return;
			const id = String(node.attrs?.id ?? "");
			const level = Math.max(1, Math.min(3, Number(node.attrs?.level ?? 1)));
			let derived: string | null = null;
			// Abstract content shares the template's main heading counter. Its own
			// generated abstract titles are unnumbered and do not consume a number.
			if (
				included &&
				["abstract-cn", "abstract-en", "body"].includes(section.kind)
			) {
				while (counters.length < level) counters.push(0);
				counters[level - 1]++;
				counters.length = level;
				derived = counters.join(".");
			}
			const target = targets.get(id);
			const number = included
				? ((target ? resolved.get(target.label)?.trim() : null) ?? derived)
				: null;
			headings.push({
				id,
				title: plainText(node) || "未命名标题",
				level,
				number,
			});
		});
		const displayTitle =
			section.kind === "body"
				? headings[0]?.level === 1
					? headings[0].title
					: section.title || THESIS_SECTION_NAMES.body
				: section.kind === "appendix"
					? `附录${appendixLetter ? ` ${appendixLetter}` : ""}`
					: THESIS_SECTION_NAMES[section.kind];
		return { section, headings, included, appendixLetter, displayTitle };
	});
}

/** Account for section folders without duplicating the primary body heading. */
export function outlineHeadingDepth(
	item: OutlineSection,
	heading: OutlineHeading,
): number {
	return (
		heading.level +
		((item.section.kind === "body" && item.headings[0]?.level !== 1) ||
		["abstract-cn", "abstract-en", "appendix"].includes(item.section.kind)
			? 1
			: 0)
	);
}
