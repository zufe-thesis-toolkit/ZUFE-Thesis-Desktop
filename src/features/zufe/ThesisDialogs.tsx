import { refreshThesisFonts } from "./fonts";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Plus, Trash2, Upload, FolderOpen, Check } from "lucide-react";
import {
	PAPER_TYPES,
	parseBibTeX,
	serializeBibTeX,
	newId,
	generateProject,
	findBrokenReferences,
	type ThesisInfo,
	type BibliographyEntry,
} from "@zufe/thesis-editor/model";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	Dialog,
	DialogContent,
	DialogHeader,
	DialogTitle,
	DialogDescription,
	DialogFooter,
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { pickOpenPath, pickSavePath } from "@/lib/native-file-dialog";
import { toast } from "@/lib/toast";
import { useCompileStore } from "@/store/compile";
import { useThesisStore, closeThesisDialog, saveThesisProject } from "./store";

export function ThesisDialogs() {
	const dialog = useThesisStore((s) => s.dialog);
	const session = useThesisStore((s) => s.session);
	if (!dialog || !session) return null;
	return (
		<ThesisDialogContent key={`${session.projectId}:${dialog}`} kind={dialog} />
	);
}

const INFO_FIELDS = [
	["title", "中文题目"],
	["titleEn", "英文题目"],
	["author", "姓名"],
	["studentId", "学号"],
	["department", "学院"],
	["major", "专业"],
	["supervisor", "指导教师"],
	["class", "班级"],
	["date", "提交日期"],
	["dateCn", "封面中文日期"],
	["dateEn", "封面英文日期"],
] as const;
interface FontStatus {
	directory: string | null;
	missing: string[];
}
function ThesisDialogContent({
	kind,
}: Readonly<{ kind: "metadata" | "bibliography" | "export" | "fonts" }>) {
	const session = useThesisStore.getState().session!;
	const [info, setInfo] = useState<ThesisInfo>(() =>
		structuredClone(session.project.info),
	);
	const [entries, setEntries] = useState<BibliographyEntry[]>(() =>
		structuredClone(session.project.bibliography),
	);
	const [selected, setSelected] = useState(entries[0]?.id ?? "");
	const [bibSource, setBibSource] = useState(() => serializeBibTeX(entries));
	const [bibMode, setBibMode] = useState("entries");
	const [anonymous, setAnonymous] = useState(false);
	const [fonts, setFonts] = useState<FontStatus | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const entry = entries.find((item) => item.id === selected);
	const titles = {
		metadata: "论文信息",
		bibliography: "参考文献",
		export: "导出论文",
		fonts: "论文字体",
	};
	const descriptions = {
		metadata: "填写封面与摘要信息，排版由论文模板统一处理。",
		bibliography: "管理文献后，可在正文输入 @ 或使用工具栏插入引用。",
		export: "导出当前论文的 PDF。匿名模式仅影响本次导出的文件。",
		fonts: "检查学校模板需要的字体，也可以指定本机字体文件夹。",
	};
	const patch = (value: Partial<ThesisInfo>) =>
		setInfo((current) => ({ ...current, ...value }));
	function patchEntry(value: Partial<BibliographyEntry>) {
		setEntries((current) =>
			current.map((item) =>
				item.id === selected ? { ...item, ...value } : item,
			),
		);
	}
	useEffect(() => {
		if (kind !== "fonts") return;
		let live = true;
		void invoke<FontStatus>("zufe_font_status", {
			projectId: session.projectId,
		})
			.then((value) => {
				if (live) setFonts(value);
			})
			.catch((cause) => {
				if (live) setError(String(cause));
			});
		return () => {
			live = false;
		};
	}, [kind, session.projectId]);
	async function run(action: () => Promise<void>) {
		if (busy) return;
		setBusy(true);
		setError(null);
		try {
			await action();
		} catch (cause) {
			setError(String(cause));
		} finally {
			setBusy(false);
		}
	}
	function parseEntries(source: string) {
		return parseBibTeX(source).map((item) => ({
			...item,
			id: entries.find((old) => old.key === item.key)?.id ?? item.id,
		}));
	}
	async function apply() {
		const state = useThesisStore.getState();
		if (state.projectId !== session.projectId || !state.handle)
			throw new Error("请先返回论文编辑页面。");
		if (
			kind === "metadata" &&
			!state.handle.dispatch({ type: "updateInfo", patch: info })
		)
			throw new Error("论文信息未能应用，请检查填写内容。");
		if (kind === "bibliography") {
			const value = bibMode === "source" ? parseEntries(bibSource) : entries;
			serializeBibTeX(value);
			if (!state.handle.dispatch({ type: "setBibliography", entries: value }))
				throw new Error("文献库未能应用，请检查引用键与字段。");
		}
		await saveThesisProject(session.projectId);
		closeThesisDialog();
		void useCompileStore.getState().recompile();
	}
	async function exportPdf() {
		const state = useThesisStore.getState();
		if (state.projectId !== session.projectId || !state.session)
			throw new Error("论文项目已切换。");
		state.handle?.flush();
		await saveThesisProject(session.projectId);
		const latest = useThesisStore.getState();
		if (latest.projectId !== session.projectId || !latest.session)
			throw new Error("论文项目已切换。");
		const snapshot = structuredClone(latest.session.project);
		const broken = findBrokenReferences(snapshot, anonymous);
		if (broken.length)
			throw new Error(`论文中有 ${broken.length} 处失效引用，请修复后导出。`);
		const name = (snapshot.info.title || "论文").replace(/[\\/:*?"<>|]/g, "_");
		const output = await pickSavePath({
			defaultPath: `${name}${anonymous ? "-匿名" : ""}.pdf`,
			filters: [{ name: "PDF", extensions: ["pdf"] }],
		});
		if (!output) return;
		await invoke("zufe_export_project", {
			projectId: session.projectId,
			files: generateProject(snapshot, { preview: false, anonymous }),
			assets: snapshot.assets,
			anonymous,
			output,
		});
		toast.success("论文 PDF 已导出");
		closeThesisDialog();
	}
	async function chooseFonts() {
		const directory = await pickOpenPath({
			directory: true,
			title: "选择论文字体文件夹",
		});
		if (!directory) return;
		await invoke("zufe_project_set_fonts", {
			projectId: session.projectId,
			directory,
		});
		setFonts(
			await invoke<FontStatus>("zufe_font_status", {
				projectId: session.projectId,
			}),
		);
		await refreshThesisFonts(session.projectId);
		void useCompileStore.getState().recompile();
	}
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open && !busy) closeThesisDialog();
			}}
		>
			<DialogContent
				closeDisabled={busy}
				className="flex max-h-[min(46rem,90dvh)] max-w-2xl flex-col gap-0 overflow-hidden p-0"
			>
				<DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
					<DialogTitle className="text-sm leading-tight">
						{titles[kind]}
					</DialogTitle>
					<DialogDescription className="text-xs">
						{descriptions[kind]}
					</DialogDescription>
				</DialogHeader>
				<div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
					{kind === "metadata" && (
						<div className="grid grid-cols-2 gap-4">
							<label className="col-span-2 grid gap-2 text-sm">
								论文格式
								<Select
									value={String(
										PAPER_TYPES.findIndex(
											(type) =>
												type.degree === info.degree &&
												type.reportStyle === info.reportStyle,
										),
									)}
									onValueChange={(value) => {
										const type = PAPER_TYPES[Number(value)];
										patch({
											degree: type.degree,
											reportStyle: type.reportStyle,
										});
									}}
								>
									<SelectTrigger>
										<SelectValue />
									</SelectTrigger>
									<SelectContent>
										{PAPER_TYPES.map((type, index) => (
											<SelectItem key={index} value={String(index)}>
												{type.label}
											</SelectItem>
										))}
									</SelectContent>
								</Select>
							</label>
							{INFO_FIELDS.map(([key, label]) => (
								<label
									key={key}
									className={`grid gap-2 text-sm ${key === "title" || key === "titleEn" ? "col-span-2" : ""}`}
								>
									{label}
									<Input
										value={info[key]}
										onChange={(event) => patch({ [key]: event.target.value })}
									/>
								</label>
							))}
							<label className="col-span-2 flex items-center justify-between text-sm">
								使用副标题
								<Switch
									checked={info.subtitleEnabled}
									onCheckedChange={(value) => patch({ subtitleEnabled: value })}
								/>
							</label>
							{info.subtitleEnabled && (
								<>
									<label className="grid gap-2 text-sm">
										中文副标题
										<Input
											value={info.subtitle}
											onChange={(event) =>
												patch({ subtitle: event.target.value })
											}
										/>
									</label>
									<label className="grid gap-2 text-sm">
										英文副标题
										<Input
											value={info.subtitleEn}
											onChange={(event) =>
												patch({ subtitleEn: event.target.value })
											}
										/>
									</label>
								</>
							)}
							<label className="col-span-2 grid gap-2 text-sm">
								中文关键词（用分号分隔）
								<Input
									value={info.keywordsCn.join("；")}
									onChange={(event) =>
										patch({ keywordsCn: event.target.value.split(/[;；]/) })
									}
								/>
							</label>
							<label className="col-span-2 grid gap-2 text-sm">
								英文关键词（用分号分隔）
								<Input
									value={info.keywordsEn.join("; ")}
									onChange={(event) =>
										patch({
											keywordsEn: event.target.value
												.split(/[;；]/)
												.map((value) => value.trimStart()),
										})
									}
								/>
							</label>
						</div>
					)}
					{kind === "bibliography" && (
						<Tabs
							value={bibMode}
							onValueChange={(value) => {
								try {
									if (value === "source")
										setBibSource(serializeBibTeX(entries));
									else setEntries(parseEntries(bibSource));
									setBibMode(value);
									setError(null);
								} catch (cause) {
									setError(String(cause));
								}
							}}
						>
							<div className="mb-4 flex items-center justify-between gap-2">
								<TabsList>
									<TabsTrigger value="entries">文献条目</TabsTrigger>
									<TabsTrigger value="source">BibTeX</TabsTrigger>
								</TabsList>
								<label>
									<Input
										type="file"
										accept=".bib"
										className="sr-only"
										onChange={(event) => {
											const file = event.target.files?.[0];
											if (file)
												void run(async () => {
													const additions = parseBibTeX(await file.text());
													const source =
														bibMode === "source"
															? parseEntries(bibSource)
															: entries;
													if (
														additions.some((item) =>
															source.some((old) => old.key === item.key),
														)
													)
														throw new Error(
															"导入文件包含已有引用键，请先修改重复的引用键。",
														);
													const next = [...source, ...additions];
													setEntries(next);
													setBibSource(serializeBibTeX(next));
													setSelected(additions[0]?.id ?? selected);
												});
										}}
									/>
									<span className="inline-flex cursor-pointer items-center gap-1 rounded-md border px-3 py-1.5 text-xs hover:bg-accent">
										<Upload className="size-3.5" />
										导入 .bib
									</span>
								</label>
							</div>
							<TabsContent value="entries">
								<div className="flex min-h-72 gap-4">
									<div className="w-44 shrink-0 space-y-1 border-r pr-3">
										<Button
											size="sm"
											variant="outline"
											className="mb-2 w-full"
											onClick={() => {
												const item = {
													id: newId(),
													key: `ref${Date.now()}`,
													type: "article",
													fields: { title: "", author: "", year: "" },
												};
												setEntries([...entries, item]);
												setSelected(item.id);
											}}
										>
											<Plus className="size-3.5" />
											添加文献
										</Button>
										{entries.map((item) => (
											<button
												key={item.id}
												className={`w-full truncate rounded-md px-2 py-2 text-left text-xs transition-colors ${selected === item.id ? "bg-accent text-accent-foreground" : "hover:bg-accent/50"}`}
												onClick={() => setSelected(item.id)}
											>
												{item.fields.title || item.key}
											</button>
										))}
									</div>
									<div className="min-w-0 flex-1 space-y-3">
										{entry ? (
											<>
												<div className="flex items-center gap-2">
													<Input
														aria-label="引用键"
														value={entry.key}
														onChange={(event) =>
															patchEntry({ key: event.target.value })
														}
													/>
													<Button
														size="icon"
														variant="ghost"
														aria-label="删除文献"
														onClick={() => {
															setEntries(
																entries.filter((item) => item.id !== entry.id),
															);
															setSelected(
																entries.find((item) => item.id !== entry.id)
																	?.id ?? "",
															);
														}}
													>
														<Trash2 className="size-4" />
													</Button>
												</div>
												<label className="grid gap-1 text-xs">
													类型
													<Input
														value={entry.type}
														onChange={(event) =>
															patchEntry({ type: event.target.value })
														}
													/>
												</label>
												{[
													...new Set([
														"title",
														"author",
														"year",
														"journal",
														"doi",
														"url",
														...Object.keys(entry.fields),
													]),
												].map((field) => (
													<label key={field} className="grid gap-1 text-xs">
														{{
															title: "标题",
															author: "作者",
															year: "年份",
															journal: "期刊",
															doi: "DOI",
															url: "链接",
														}[field] ?? field}
														<Input
															value={entry.fields[field] ?? ""}
															onChange={(event) =>
																patchEntry({
																	fields: {
																		...entry.fields,
																		[field]: event.target.value,
																	},
																})
															}
														/>
													</label>
												))}
											</>
										) : (
											<p className="py-12 text-center text-sm text-muted-foreground">
												添加文献，或导入已有的 BibTeX 文献库。
											</p>
										)}
									</div>
								</div>
							</TabsContent>
							<TabsContent value="source">
								<p className="mb-2 text-xs text-muted-foreground">
									如需修改已有文献的引用键，请在「文献条目」中重命名，以保留正文引用。在
									BibTeX 中更换引用键会创建新条目，原有引用将标记失效。
								</p>
								<Textarea
									aria-label="BibTeX 文献库"
									className="min-h-80 font-mono text-xs"
									value={bibSource}
									onChange={(event) => setBibSource(event.target.value)}
								/>
							</TabsContent>
						</Tabs>
					)}
					{kind === "export" && (
						<div className="space-y-4">
							<div className="flex items-center justify-between rounded-lg border p-4">
								<div>
									<p className="text-sm">导出匿名稿</p>
									<p className="mt-1 text-xs text-muted-foreground">
										按模板隐藏身份信息，编辑中的实名稿保持完整。
									</p>
								</div>
								<Switch
									aria-label="导出匿名稿"
									checked={anonymous}
									onCheckedChange={setAnonymous}
								/>
							</div>
							<p className="text-xs text-muted-foreground">
								格式、图表编号和参考文献将按当前论文内容重新排版。
							</p>
						</div>
					)}
					{kind === "fonts" && (
						<div className="space-y-4">
							<div className="rounded-lg border p-4">
								<p className="text-sm">
									{fonts
										? fonts.missing.length
											? `缺少 ${fonts.missing.length} 种模板字体`
											: "模板字体已就绪"
										: "正在检查字体…"}
								</p>
								{fonts?.missing.length ? (
									<p className="mt-2 text-xs leading-relaxed text-muted-foreground">
										{fonts.missing.join("、")}
									</p>
								) : (
									fonts && <Check className="mt-2 size-4 text-emerald-600" />
								)}
								<p className="mt-2 break-all text-xs text-muted-foreground">
									{fonts?.directory || "使用系统及项目字体"}
								</p>
							</div>
							<Button
								variant="outline"
								disabled={busy}
								onClick={() => void run(chooseFonts)}
							>
								<FolderOpen className="size-4" />
								选择字体文件夹
							</Button>
						</div>
					)}
				</div>
				<DialogFooter className="shrink-0 items-center border-t px-5 py-3">
					<div className="min-w-0 flex-1">
						{error && (
							<p role="alert" className="text-xs text-destructive">
								{error}
							</p>
						)}
					</div>
					<Button
						variant="outline"
						size="sm"
						disabled={busy}
						onClick={closeThesisDialog}
					>
						{kind === "fonts" ? "完成" : "取消"}
					</Button>
					{kind !== "fonts" && (
						<Button
							size="sm"
							disabled={busy}
							onClick={() => void run(kind === "export" ? exportPdf : apply)}
						>
							{busy ? "正在处理…" : kind === "export" ? "导出 PDF" : "保存"}
						</Button>
					)}
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
