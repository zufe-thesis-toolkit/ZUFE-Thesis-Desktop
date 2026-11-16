import { useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Plus, Trash2, Upload } from "lucide-react";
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
import { pickSavePath } from "./native-dialog";
import { ThesisFontSettings } from "./ThesisSettings";
import { toast } from "sonner";
import {
	useThesisStore,
	closeThesisDialog,
	saveThesisProject,
	compileThesisProject,
} from "./store";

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
	const importInput = useRef<HTMLInputElement>(null);
	const [anonymous, setAnonymous] = useState(false);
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
			const value = entries;
			serializeBibTeX(value);
			if (!state.handle.dispatch({ type: "setBibliography", entries: value }))
				throw new Error("文献库未能应用，请检查文献信息。");
		}
		await saveThesisProject(session.projectId);
		closeThesisDialog();
		void compileThesisProject(session.projectId).catch(() => {});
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
	return (
		<Dialog
			open
			onOpenChange={(open) => {
				if (!open && !busy) closeThesisDialog();
			}}
		>
			<DialogContent
				closeDisabled={busy}
				onKeyDown={(event) => {
					if (
						(event.metaKey || event.ctrlKey) &&
						event.key.toLowerCase() === "s" &&
						(kind === "metadata" || kind === "bibliography")
					) {
						event.preventDefault();
						event.stopPropagation();
						void run(apply);
					}
				}}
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
					<fieldset disabled={busy} className="min-w-0">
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
										onCheckedChange={(value) =>
											patch({ subtitleEnabled: value })
										}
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
							<div>
								<div className="mb-4 flex items-center justify-between gap-2">
									<span className="text-xs text-muted-foreground">
										共 {entries.length} 篇文献
									</span>
									<input
										ref={importInput}
										type="file"
										accept=".bib"
										className="hidden"
										aria-label="导入文献库"
										onChange={(event) => {
											const file = event.target.files?.[0];
											event.target.value = "";
											if (file)
												void run(async () => {
													const additions = parseBibTeX(await file.text());
													if (
														additions.some((item) =>
															entries.some((old) => old.key === item.key),
														)
													)
														throw new Error(
															"这份文献库包含已经导入的文献，请勿重复导入。",
														);
													const next = [...entries, ...additions];
													serializeBibTeX(next);
													setEntries(next);
													setSelected(additions[0]?.id ?? selected);
												});
										}}
									/>
									<Button
										size="sm"
										variant="outline"
										disabled={busy}
										onClick={() => importInput.current?.click()}
									>
										<Upload aria-hidden className="size-3.5" />
										导入文献库 (.bib)
									</Button>
								</div>

								<div className="flex min-h-72 gap-4">
									<div className="w-44 shrink-0 space-y-1 border-r pr-3">
										<Button
											size="sm"
											variant="outline"
											className="mb-2 w-full"
											onClick={() => {
												const item = {
													id: newId(),
													key: `ref${newId().replaceAll("-", "")}`,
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
												{item.fields.title || "未命名文献"}
											</button>
										))}
									</div>
									<div className="min-w-0 flex-1 space-y-3">
										{entry ? (
											<>
												<div className="flex items-center justify-between gap-2">
													<span className="text-sm font-medium">文献信息</span>
													<Button
														size="sm"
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
														<Trash2 aria-hidden className="size-3.5" />
														删除
													</Button>
												</div>
												<label className="grid gap-1 text-xs">
													文献类型
													<Select
														value={entry.type}
														onValueChange={(value) =>
															patchEntry({ type: value })
														}
													>
														<SelectTrigger aria-label="文献类型">
															<SelectValue />
														</SelectTrigger>
														<SelectContent>
															{!ENTRY_TYPES.some(
																([type]) => type === entry.type,
															) && (
																<SelectItem value={entry.type}>
																	导入的文献类型
																</SelectItem>
															)}
															{ENTRY_TYPES.map(([type, label]) => (
																<SelectItem key={type} value={type}>
																	{label}
																</SelectItem>
															))}
														</SelectContent>
													</Select>
												</label>
												{[
													"title",
													"author",
													"year",
													...(TYPE_FIELDS[entry.type] ?? []),
													"doi",
													"url",
												].map((field) => (
													<label key={field} className="grid gap-1 text-xs">
														{FIELD_LABELS[field] ?? field}
														{field === "author" ? (
															<AuthorInput
																key={entry.id}
																value={entry.fields.author ?? ""}
																onChange={(author) =>
																	patchEntry({
																		fields: { ...entry.fields, author },
																	})
																}
															/>
														) : (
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
														)}
													</label>
												))}
											</>
										) : (
											<p className="py-12 text-center text-sm text-muted-foreground">
												添加文献，或导入已有的 .bib 文献库。
											</p>
										)}
									</div>
								</div>
								<p className="mt-4 text-xs text-muted-foreground">
									多位作者用分号分隔，例如：张三；李四（中英文分号均可）。文献编号按正文引用顺序自动更新。
								</p>
							</div>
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
							<ThesisFontSettings projectId={session.projectId} />
						)}
					</fieldset>
				</div>
				<DialogFooter className="shrink-0 items-center border-t px-5 py-3">
					<div className="min-w-0 flex-1">
						{error && (
							<p role="alert" className="break-words text-xs text-destructive">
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

const ENTRY_TYPES = [
	["article", "期刊论文"],
	["book", "图书"],
	["inproceedings", "会议论文"],
	["mastersthesis", "硕士学位论文"],
	["phdthesis", "博士学位论文"],
	["techreport", "报告"],
	["misc", "其他资料"],
] as const;
const TYPE_FIELDS: Record<string, string[]> = {
	article: ["journal", "volume", "number", "pages"],
	book: ["publisher"],
	inproceedings: ["booktitle", "pages"],
	mastersthesis: ["school"],
	phdthesis: ["school"],
	techreport: ["institution"],
};
const FIELD_LABELS: Record<string, string> = {
	title: "标题",
	author: "作者",
	year: "年份",
	journal: "期刊",
	booktitle: "会议或论文集名称",
	publisher: "出版社",
	school: "学校",
	institution: "机构",
	volume: "卷",
	number: "期",
	pages: "页码",
	doi: "DOI",
	url: "链接",
};

/** BibTeX names keep comma surname notation and braced organization names intact. */
function splitAuthors(source: string, acceptSemicolons: boolean): string[] {
	const authors: string[] = [];
	let depth = 0;
	let start = 0;
	for (let index = 0; index < source.length; index++) {
		const char = source[index];
		if (char === "\\") {
			index++;
			continue;
		}
		if (char === "{") {
			depth++;
			continue;
		}
		if (char === "}") {
			depth = Math.max(0, depth - 1);
			continue;
		}
		if (depth !== 0) continue;
		const semicolon = acceptSemicolons && (char === ";" || char === "；");
		const and =
			source.slice(index, index + 3).toLowerCase() === "and" &&
			index > 0 &&
			/\s/.test(source[index - 1]) &&
			/\s/.test(source[index + 3] ?? "");
		if (!semicolon && !and) continue;
		authors.push(source.slice(start, index).trim());
		index += and ? 2 : 0;
		start = index + 1;
	}
	authors.push(source.slice(start).trim());
	return authors.filter(Boolean);
}

function AuthorInput({
	value,
	onChange,
}: Readonly<{ value: string; onChange: (value: string) => void }>) {
	// Keep the typed separator and unfinished name in the field while editing.
	const [draft, setDraft] = useState(() =>
		splitAuthors(value, false).join("；"),
	);
	return (
		<Input
			value={draft}
			placeholder="例如：张三；李四"
			onChange={(event) => {
				const text = event.target.value;
				setDraft(text);
				onChange(splitAuthors(text, true).join(" and "));
			}}
			onBlur={() => setDraft(splitAuthors(value, false).join("；"))}
		/>
	);
}
