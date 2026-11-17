import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
	PAPER_TYPES,
	serializeBibTeX,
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
import { ThesisDateField } from "./ThesisDateField";
import { BibliographyManager } from "./BibliographyManager";
import { ThesisResources } from "./ThesisResources";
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
	if (dialog === "resources") return <ThesisResources key={session.projectId} />;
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
	const [anonymous, setAnonymous] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const titles = {
		metadata: "论文信息",
		bibliography: "文献库",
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
		const current = useThesisStore.getState();
		if (current.projectId !== session.projectId || current.handle !== state.handle || current.generation !== state.generation) return;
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
				className={`flex max-h-[min(46rem,90dvh)] flex-col gap-0 overflow-hidden p-0 ${kind === "bibliography" ? "max-w-4xl" : "max-w-2xl"}`}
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
								<ThesisDateField value={info} onChange={patch} />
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
							<BibliographyManager
								projectId={session.projectId}
								entries={entries}
								onChange={setEntries}
								busy={busy}
								run={run}
							/>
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
