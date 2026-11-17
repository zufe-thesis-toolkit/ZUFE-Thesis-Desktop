import { memo, Fragment, useMemo, useRef, useState } from "react";
import {
	AlignLeft,
	ArrowDown,
	ArrowUp,
	BookOpen,
	BookOpenText,
	CircleCheck,
	FileText,
	Folder,
	FolderOpen,
	Heart,
	Languages,
	Library,
	Image as ImageIcon,
	Sigma,
	Table as TableIcon,
	List,
	MoreHorizontal,
	Paperclip,
	Plus,
	SquarePen,
	type LucideIcon,
} from "lucide-react";
import {
	plainText,
	walkDocument,
	type Section,
	type SectionKind,
} from "@zufe/thesis-editor/model";
import { SidebarSection } from "@/components/layout/SidebarSection";
import { TreeRow } from "@/components/ui/tree-row";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Dialog,
	DialogContent,
	DialogTitle,
	DialogDescription,
	DialogFooter,
} from "@/components/ui/dialog";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
	DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { useOverlayScrollbar } from "@/hooks/use-overlay-scrollbar";
import {
	buildThesisOutline,
	THESIS_SECTION_NAMES,
	outlineHeadingDepth,
	outlineSectionActions,
	type OutlineHeading,
	type OutlineSection,
} from "./outline-model";
import { requestThesisDialog, requestThesisResource, useThesisStore } from "./store";
import { openBibliographyDialog } from "./bibliography-selection";

const sectionIcons: Record<SectionKind, LucideIcon> = {
	"abstract-cn": AlignLeft,
	"abstract-en": Languages,
	body: FileText,
	conclusion: CircleCheck,
	appendix: Paperclip,
	acknowledgements: Heart,
};
const iconClass =
	"mr-1.5 inline size-3.5 shrink-0 align-[-2px] text-muted-foreground";
function revealThesisBlock(id: string): void {
	useThesisStore.getState().handle?.focusBlock(id);
}
function headingLabel(heading: OutlineHeading) {
	return (
		<>
			{heading.number && (
				<span className="mr-1.5 tabular-nums text-muted-foreground">
					{heading.number}
				</span>
			)}
			{heading.title}
		</>
	);
}

/** Oleafly's tree chrome, with the same structure and numbering as the thesis. */
export const ThesisOutline = memo(function ThesisOutline({
	collapsed: controlled,
	onCollapsedChange,
}: Readonly<{
	collapsed?: boolean;
	onCollapsedChange?: (next: boolean) => void;
}>) {
	const session = useThesisStore((state) => state.session);
	const compilation = useThesisStore((state) => state.compilation);
	const selected = useThesisStore(
		(state) => state.editorState?.selectedBlockId,
	);
	const handle = useThesisStore((state) => state.handle);
	const [collapsed, setCollapsed] = useState(false);
	const [referencesOpen, setReferencesOpen] = useState(true);
	const [resourcesOpen, setResourcesOpen] = useState(true);
	const [dropSection, setDropSection] = useState<string | null>(null);
	const [folded, setFolded] = useState<Set<string>>(() => new Set());
	const [renaming, setRenaming] = useState<Section | null>(null);
	const [deleting, setDeleting] = useState<Section | null>(null);
	const [name, setName] = useState("");
	const list = useRef<HTMLDivElement>(null);
	const referencesList = useRef<HTMLDivElement>(null);
	const resourcesList = useRef<HTMLDivElement>(null);
	const editorToFocusAfterAdd = useRef<typeof handle>(null);
	useOverlayScrollbar(list);
	useOverlayScrollbar(referencesList);
	useOverlayScrollbar(resourcesList);
	const outline = useMemo(
		() => (session ? buildThesisOutline(session.project, compilation) : []),
		[session, compilation],
	);
	if (!session) return null;
	const project = session.project;
	const closed = controlled ?? collapsed;
	const bodySections = outline.filter((item) => item.section.kind === "body");
	const abstractSections = outline.filter(
		(item) =>
			item.section.kind === "abstract-cn" ||
			item.section.kind === "abstract-en",
	);
	const appendices = outline.filter((item) => item.section.kind === "appendix");
	const toggle = (id: string) =>
		setFolded((current) => {
			const next = new Set(current);
			next.has(id) ? next.delete(id) : next.add(id);
			return next;
		});
	const remove = (section: Section) => {
		if (!outlineSectionActions(section.kind).remove) return;
		handle?.flush();
		const current = useThesisStore
			.getState()
			.session?.project.sections.find((item) => item.id === section.id);
		if (!current) return;
		let hasContent = !!plainText(current.content).trim();
		walkDocument(current.content, (node) => {
			if (
				[
					"resourceBlock",
					"codeListing",
					"reference",
					"footnote",
				].includes(node.type)
			)
				hasContent = true;
		});
		if (hasContent) setDeleting(current);
		else handle?.dispatch({ type: "deleteSection", id: current.id });
	};
	const rename = () => {
		if (!renaming || !handle || !outlineSectionActions(renaming.kind).rename)
			return;
		handle.flush();
		const entry = outline.find((item) => item.section.id === renaming.id);
		const heading =
			renaming.kind === "body" && entry?.headings[0]?.level === 1
				? entry.headings[0]
				: null;
		if (!heading)
			handle.dispatch({
				type: "updateSection",
				id: renaming.id,
				patch: { title: name },
			});
		else {
			// The visible chapter row is its first heading; rename both in one undo step.
			let sectionPosition = -1,
				headingPosition = -1;
			handle.editor.state.doc.descendants((node, position) => {
				if (node.attrs.id === renaming.id) sectionPosition = position;
				if (node.attrs.id === heading.id) headingPosition = position;
			});
			if (sectionPosition < 0 || headingPosition < 0) return;
			const sectionNode = handle.editor.state.doc.nodeAt(sectionPosition)!;
			const headingNode = handle.editor.state.doc.nodeAt(headingPosition)!;
			const transaction = handle.editor.state.tr.setNodeMarkup(
				sectionPosition,
				undefined,
				{ ...sectionNode.attrs, title: name },
			);
			transaction.replaceWith(
				headingPosition + 1,
				headingPosition + headingNode.nodeSize - 1,
				name ? handle.editor.schema.text(name) : [],
			);
			handle.editor.view.dispatch(transaction);
		}
		setRenaming(null);
	};
	const menu = (item: OutlineSection) => {
		const { section, displayTitle } = item;
		const actions = outlineSectionActions(section.kind);
		const peers = outline
			.filter((item) => item.section.kind === section.kind)
			.map((item) => item.section);
		const position = peers.findIndex((item) => item.id === section.id);
		return (
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<Button
						variant="ghost"
						size="icon"
						className="size-6"
						aria-label={`设置${displayTitle}`}
					>
						<MoreHorizontal className="size-3.5" />
					</Button>
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end">
					{actions.rename && (
						<DropdownMenuItem
							onSelect={() => {
								setRenaming(section);
								setName(displayTitle);
							}}
						>
							重命名
						</DropdownMenuItem>
					)}
					<DropdownMenuItem
						onSelect={() =>
							handle?.dispatch({
								type: "updateSection",
								id: section.id,
								patch: { enabled: !section.enabled },
							})
						}
					>
						{section.enabled ? "暂不输出此部分" : "恢复输出"}
					</DropdownMenuItem>
					{actions.reorder && (
						<>
							<DropdownMenuSeparator />
							<DropdownMenuItem
								disabled={position === 0}
								onSelect={() =>
									handle?.dispatch({
										type: "moveSection",
										id: section.id,
										before: peers[position - 1].id,
									})
								}
							>
								<ArrowUp className="size-3.5" />
								上移
							</DropdownMenuItem>
							<DropdownMenuItem
								disabled={position === peers.length - 1}
								onSelect={() =>
									handle?.dispatch({
										type: "moveSection",
										id: peers[position + 1].id,
										before: section.id,
									})
								}
							>
								<ArrowDown className="size-3.5" />
								下移
							</DropdownMenuItem>
						</>
					)}
					{actions.remove && (
						<>
							<DropdownMenuSeparator />
							<DropdownMenuItem
								disabled={project.sections.length === 1}
								onSelect={() => remove(section)}
							>
								删除此部分
							</DropdownMenuItem>
						</>
					)}
				</DropdownMenuContent>
			</DropdownMenu>
		);
	};
	const renderSection = (item: OutlineSection) => {
		const { section, headings, included, displayTitle } = item;
		const body = section.kind === "body";
		const primary = body && headings[0]?.level === 1 ? headings[0] : null;
		const children = primary ? headings.slice(1) : headings;
		const Icon = sectionIcons[section.kind];
		const title = displayTitle;
		const draggable = outlineSectionActions(section.kind).drag;
		return (
			<Fragment key={section.id}>
				<div
					data-zufe-section-drop={section.id}
					draggable={draggable}
					className={
						dropSection === section.id ? "[&>div]:bg-primary/15" : undefined
					}
					onDragStart={(event) => {
						if (!draggable) {
							event.preventDefault();
							return;
						}
						event.dataTransfer.setData(
							"application/x-zufe-section",
							section.id,
						);
					}}
					onDragOver={(event) => {
						const types = Array.from(event.dataTransfer.types);
						if (
							types.includes("application/x-zufe-block") ||
							(draggable && types.includes("application/x-zufe-section"))
						) {
							event.preventDefault();
							event.dataTransfer.dropEffect = "move";
							setDropSection(section.id);
						}
					}}
					onDragLeave={(event) => {
						if (
							!event.currentTarget.contains(event.relatedTarget as Node | null)
						)
							setDropSection(null);
					}}
					onDragEnd={() => setDropSection(null)}
					onDrop={(event) => {
						setDropSection(null);
						const blockId = event.dataTransfer.getData(
							"application/x-zufe-block",
						);
						if (blockId) {
							event.preventDefault();
							event.stopPropagation();
							handle?.dispatch({
								type: "moveBlockToSection",
								id: blockId,
								sectionId: section.id,
							});
							return;
						}
						if (!draggable) return;
						event.preventDefault();
						const id = event.dataTransfer.getData("application/x-zufe-section");
						if (
							id &&
							id !== section.id &&
							outline.some(
								(peer) =>
									peer.section.id === id && peer.section.kind === "body",
							)
						)
							handle?.dispatch({ type: "moveSection", id, before: section.id });
					}}
				>
					<TreeRow
						depth={
							["body", "abstract-cn", "abstract-en", "appendix"].includes(
								section.kind,
							)
								? 1
								: 0
						}
						active={
							selected === section.id || (!!primary && selected === primary.id)
						}
						expanded={
							!body && children.length ? !folded.has(section.id) : undefined
						}
						onToggle={() => toggle(section.id)}
						toggleLabel={`展开或收起${title}`}
						onSelect={() => revealThesisBlock(primary?.id ?? section.id)}
						labelClassName={included ? undefined : "opacity-50"}
						label={
							<>
								<Icon aria-hidden className={iconClass} />
								{primary ? headingLabel(primary) : title}
								{!included && <span className="ml-1 text-xs">（不输出）</span>}
							</>
						}
						trailing={menu(item)}
					/>
				</div>
				{(body || !folded.has(section.id)) &&
					children.map((heading) => (
						<TreeRow
							key={heading.id}
							depth={outlineHeadingDepth(item, heading)}
							active={selected === heading.id}
							onSelect={() => revealThesisBlock(heading.id)}
							labelClassName={included ? undefined : "opacity-50"}
							label={headingLabel(heading)}
						/>
					))}
			</Fragment>
		);
	};
	return (
		<div className="flex h-full min-h-0 flex-col">
			<SidebarSection
				id="document-outline"
				title="论文结构"
				icon={<List aria-hidden className="size-3.5" />}
				ariaLabel="论文结构"
				count={outline.length}
				open={!closed}
				onOpenChange={(open) => {
					setCollapsed(!open);
					onCollapsedChange?.(!open);
				}}
				className={closed ? "shrink-0" : "flex-1"}
				contentClassName="flex min-h-0 flex-1 flex-col pb-0"
				actions={
					<DropdownMenu>
						<DropdownMenuTrigger asChild>
							<Button
								variant="ghost"
								size="icon"
								className="size-6"
								aria-label="添加论文部分"
							>
								<Plus className="size-3.5" />
							</Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent
							align="end"
							onCloseAutoFocus={(event) => {
								const editor = editorToFocusAfterAdd.current;
								editorToFocusAfterAdd.current = null;
								if (!editor || editor.editor.isDestroyed) return;
								// The new section already owns the document selection. Do not
								// let Radix move keyboard input back to the Add button.
								event.preventDefault();
								editor.focus();
							}}
						>
							{(["body", "appendix"] as const).map((kind) => {
								const Icon = kind === "body" ? BookOpen : sectionIcons[kind];
								return (
									<DropdownMenuItem
										key={kind}
										onSelect={() => {
											editorToFocusAfterAdd.current = handle?.dispatch({
												type: "addSection",
												kind,
											})
												? handle
												: null;
										}}
									>
										<Icon aria-hidden className="size-3.5" />
										{THESIS_SECTION_NAMES[kind]}
									</DropdownMenuItem>
								);
							})}
						</DropdownMenuContent>
					</DropdownMenu>
				}
			>
				<div ref={list} className="min-h-0 flex-1 overflow-y-auto pb-2">
					<TreeRow
						depth={0}
						onSelect={() => {
							const editor = useThesisStore.getState().handle;
							(
								editor as typeof editor & { focusCover?: () => void }
							)?.focusCover?.();
						}}
						label={
							<>
								<FileText aria-hidden className={iconClass} />
								封面
							</>
						}
						trailing={
							<DropdownMenu>
								<DropdownMenuTrigger asChild>
									<Button
										variant="ghost"
										size="icon"
										className="size-6"
										aria-label="设置封面"
									>
										<MoreHorizontal className="size-3.5" />
									</Button>
								</DropdownMenuTrigger>
								<DropdownMenuContent align="end">
									<DropdownMenuItem
										onSelect={() => requestThesisDialog("metadata")}
									>
										编辑论文信息
									</DropdownMenuItem>
								</DropdownMenuContent>
							</DropdownMenu>
						}
					/>
					<TreeRow
						depth={0}
						expanded={!folded.has("abstract-group")}
						onToggle={() => toggle("abstract-group")}
						toggleLabel="展开或收起摘要"
						onSelect={() => toggle("abstract-group")}
						label={
							<>
								{folded.has("abstract-group") ? (
									<Folder aria-hidden className={iconClass} />
								) : (
									<FolderOpen aria-hidden className={iconClass} />
								)}
								摘要
							</>
						}
						trailing={
							<span className="text-xs tabular-nums text-muted-foreground">
								{abstractSections.length}
							</span>
						}
					/>
					{!folded.has("abstract-group") && (
						<div role="group" aria-label="摘要内容">
							{abstractSections.map(renderSection)}
						</div>
					)}
					<TreeRow
						depth={0}
						expanded={!folded.has("body-group")}
						onToggle={() => toggle("body-group")}
						toggleLabel="展开或收起正文"
						onSelect={() => toggle("body-group")}
						label={
							<>
								<BookOpen aria-hidden className={iconClass} />
								正文
							</>
						}
						trailing={
							<span className="text-xs tabular-nums text-muted-foreground">
								{bodySections.length}
							</span>
						}
					/>
					{!folded.has("body-group") && bodySections.map(renderSection)}
					{outline
						.filter((item) => item.section.kind === "conclusion")
						.map(renderSection)}
					<TreeRow
						depth={0}
						expanded={!folded.has("appendix-group")}
						onToggle={() => toggle("appendix-group")}
						toggleLabel="展开或收起附录"
						onSelect={() => toggle("appendix-group")}
						label={
							<>
								{folded.has("appendix-group") ? (
									<Folder aria-hidden className={iconClass} />
								) : (
									<FolderOpen aria-hidden className={iconClass} />
								)}
								附录
							</>
						}
						trailing={
							<span className="text-xs tabular-nums text-muted-foreground">
								{appendices.length}
							</span>
						}
					/>
					{!folded.has("appendix-group") && (
						<div role="group" aria-label="附录内容">
							{appendices.map(renderSection)}
							{!appendices.length && (
								<p className="px-6 py-2 text-xs text-muted-foreground">
									可从上方 + 添加附录
								</p>
							)}
						</div>
					)}
					{outline
						.filter((item) => item.section.kind === "acknowledgements")
						.map(renderSection)}
				</div>
			</SidebarSection>
      <SidebarSection
        id="document-resources"
        title="资源库"
        icon={<Library aria-hidden className="size-3.5" />}
        count={project.resources.length}
        open={resourcesOpen}
        onOpenChange={setResourcesOpen}
        className={resourcesOpen ? "max-h-[25%] shrink-0" : "shrink-0"}
        contentClassName="flex min-h-0 flex-col pb-0"
        actions={
          <Button
            variant="ghost"
            size="icon"
            className="size-6"
            aria-label="管理资源库"
            onClick={() => requestThesisResource()}
          >
            <SquarePen aria-hidden className="size-3.5" />
          </Button>
        }
      >
        <div ref={resourcesList} className="min-h-0 overflow-y-auto pb-2">
          {project.resources.map((resource) => {
            const Icon = { image: ImageIcon, table: TableIcon, equation: Sigma }[resource.kind];
            return (
              <TreeRow
                key={resource.id}
                depth={0}
                onSelect={() => requestThesisResource(resource.id)}
                ariaLabel={`编辑资源：${resource.name}`}
                label={
                  <>
                    <Icon aria-hidden className={iconClass} />
                    {resource.name}
                  </>
                }
              />
            );
          })}
          {!project.resources.length && (
            <div className="space-y-2 px-3 py-3">
              <p className="text-xs text-muted-foreground">在这里准备图片、表格和公式</p>
              <Button
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => requestThesisResource()}
              >
                <Plus aria-hidden className="size-3.5" />
                新建资源
              </Button>
            </div>
          )}
        </div>
      </SidebarSection>
			<SidebarSection
				id="document-bibliography"
				title="文献库"
				icon={<BookOpenText aria-hidden className="size-3.5" />}
				count={project.bibliography.length}
				open={referencesOpen}
				onOpenChange={setReferencesOpen}
				className={referencesOpen ? "max-h-[25%] shrink-0" : "shrink-0"}
				contentClassName="flex min-h-0 flex-col pb-0"
				actions={
					<Button
						variant="ghost"
						size="icon"
						className="size-6"
						aria-label="管理文献库"
						onClick={() => openBibliographyDialog()}
					>
						<SquarePen aria-hidden className="size-3.5" />
					</Button>
				}
			>
				<div ref={referencesList} className="min-h-0 overflow-y-auto pb-2">
					{project.bibliography.map((entry) => (
						<TreeRow
							key={entry.id}
							depth={0}
							onSelect={() => openBibliographyDialog(entry.id)}
							ariaLabel={`编辑文献：${entry.fields.title || "未命名文献"}`}
							label={
								<>
									<BookOpenText aria-hidden className={iconClass} />
									{entry.fields.title || "未命名文献"}
								</>
							}
						/>
					))}
					{!project.bibliography.length && (
						<div className="space-y-2 px-3 py-3">
							<p className="text-xs text-muted-foreground">还没有文献</p>
							<Button
								variant="outline"
								size="sm"
								className="w-full"
								onClick={() => openBibliographyDialog()}
							>
								<Plus aria-hidden className="size-3.5" />
								添加文献
							</Button>
						</div>
					)}
				</div>
			</SidebarSection>

			<Dialog
				open={!!deleting}
				onOpenChange={(open) => {
					if (!open) setDeleting(null);
				}}
			>
				<DialogContent>
					<DialogTitle>
						删除“
						{
							outline.find((item) => item.section.id === deleting?.id)
								?.displayTitle
						}
						”？
					</DialogTitle>
					<DialogDescription>
						其中的内容也会删除。删除后可用工具栏的“撤销”恢复。
					</DialogDescription>
					<DialogFooter>
						<Button variant="outline" onClick={() => setDeleting(null)}>
							取消
						</Button>
						<Button
							variant="destructive"
							onClick={() => {
								if (deleting)
									handle?.dispatch({ type: "deleteSection", id: deleting.id });
								setDeleting(null);
							}}
						>
							删除此部分
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
			<Dialog
				open={!!renaming}
				onOpenChange={(open) => {
					if (!open) setRenaming(null);
				}}
			>
				<DialogContent>
					<DialogTitle>重命名论文部分</DialogTitle>
					<Input
						value={name}
						onChange={(event) => setName(event.target.value)}
						aria-label="名称"
					/>
					<DialogFooter>
						<Button
							onClick={() => {
								rename();
							}}
						>
							保存
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</div>
	);
});
