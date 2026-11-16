import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
	createProject,
	generateProject,
	PAPER_TYPES,
} from "@zufe/thesis-editor/model";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
import { useFilesStore } from "@/store/files";
import { adoptThesisSession, type ThesisSession } from "./store";

export function NewThesisDialog({
	open,
	onClose,
	onCreated,
}: Readonly<{ open: boolean; onClose: () => void; onCreated: () => void }>) {
	const [name, setName] = useState("");
	const [paperType, setPaperType] = useState("0");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	async function create() {
		if (busy) return;
		setBusy(true);
		setError(null);
		try {
			const project = createProject();
			const type = PAPER_TYPES[Number(paperType)];
			project.info = {
				...project.info,
				degree: type.degree,
				reportStyle: type.reportStyle,
				title: name.trim(),
			};
			const session = await invoke<ThesisSession>("zufe_project_create", {
				name: name.trim() || "未命名论文",
				project,
				files: generateProject(project, { preview: true }),
			});
			await useFilesStore.getState().openProject(session.projectId);
			if (useFilesStore.getState().projectId !== session.projectId)
				throw new Error(
					"论文已创建，但当前项目未切换。请先保存当前项目，再从项目库打开新论文。",
				);
			adoptThesisSession(session);
			onCreated();
		} catch (cause) {
			setError(String(cause));
		} finally {
			setBusy(false);
		}
	}
	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (!next && !busy) onClose();
			}}
		>
			<DialogContent closeDisabled={busy}>
				<DialogHeader>
					<DialogTitle>新建浙财论文</DialogTitle>
					<DialogDescription>
						选择模板后直接开始写作。论文信息可随时填写。
					</DialogDescription>
				</DialogHeader>
				<form
					className="space-y-4"
					onSubmit={(event) => {
						event.preventDefault();
						void create();
					}}
				>
					<label className="grid gap-2 text-sm">
						论文名称
						<Input
							autoFocus
							value={name}
							onChange={(event) => setName(event.target.value)}
							placeholder="未命名论文"
							disabled={busy}
						/>
					</label>
					<label className="grid gap-2 text-sm">
						论文格式
						<Select
							value={paperType}
							onValueChange={setPaperType}
							disabled={busy}
						>
							<SelectTrigger aria-label="论文格式">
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
					{error && (
						<p role="alert" className="text-sm text-destructive">
							{error}
						</p>
					)}
					<DialogFooter>
						<Button
							type="button"
							variant="outline"
							disabled={busy}
							onClick={onClose}
						>
							取消
						</Button>
						<Button type="submit" disabled={busy}>
							{busy ? "正在创建…" : "开始写作"}
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
