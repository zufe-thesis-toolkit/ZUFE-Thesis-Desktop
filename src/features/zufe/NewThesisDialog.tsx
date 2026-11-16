import { useId, useState, type FormEvent } from "react";
import {
	BookOpen,
	Check,
	FileText,
	GraduationCap,
	Loader2,
} from "lucide-react";
import { createProject, PAPER_TYPES } from "@zufe/thesis-editor/model";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { createThesisProject, type ThesisSession } from "./store";

interface FormProps {
	onCreated: (session: ThesisSession) => void | Promise<void>;
	onCancel?: () => void;
	onBusyChange?: (busy: boolean) => void;
}

export function NewThesisForm({
	onCreated,
	onCancel,
	onBusyChange,
}: Readonly<FormProps>) {
	const [name, setName] = useState("");
	const [paperType, setPaperType] = useState(0);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const formId = useId();

	async function create(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (busy) return;
		setBusy(true);
		onBusyChange?.(true);
		setError(null);
		try {
			const project = createProject();
			const type = PAPER_TYPES[paperType];
			project.info.degree = type.degree;
			project.info.reportStyle = type.reportStyle;
			if (name.trim()) project.info.title = name.trim();
			const session = await createThesisProject(
				name.trim() || type.label,
				project,
			);
			await onCreated(session);
		} catch (cause) {
			setError(String(cause));
		} finally {
			setBusy(false);
			onBusyChange?.(false);
		}
	}

	return (
		<form onSubmit={(event) => void create(event)} className="space-y-5">
			<fieldset disabled={busy} className="space-y-2.5">
				<legend className="mb-2 text-sm font-medium">选择文档类型</legend>
				<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
					{PAPER_TYPES.map((type, index) => {
						const Icon =
							type.degree !== "bachelor"
								? GraduationCap
								: type.reportStyle === 0
									? BookOpen
									: FileText;
						return (
							<label
								key={`${type.degree}-${type.reportStyle}`}
								className={cn(
									"relative flex cursor-pointer items-center gap-3 rounded-lg border bg-card px-3.5 py-3 text-sm transition-colors hover:bg-accent/50 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
									index === paperType
										? "border-primary bg-primary/5"
										: "border-border",
									index === 0 && "sm:col-span-2",
								)}
							>
								<input
									type="radio"
									name={`${formId}-paper-type`}
									value={index}
									checked={paperType === index}
									onChange={() => setPaperType(index)}
									className="sr-only"
								/>
								<Icon
									aria-hidden
									className="size-4 shrink-0 text-muted-foreground"
								/>
								<span className="flex-1">{type.label}</span>
								<span
									aria-hidden
									className={cn(
										"flex size-4 items-center justify-center rounded-full border",
										index === paperType
											? "border-primary bg-primary text-primary-foreground"
											: "border-input",
									)}
								>
									{index === paperType && <Check className="size-3" />}
								</span>
							</label>
						);
					})}
				</div>
			</fieldset>
			<label className="grid gap-2 text-sm" htmlFor={`${formId}-name`}>
				<span className="font-medium">
					论文名称{" "}
					<span className="font-normal text-muted-foreground">（选填）</span>
				</span>
				<Input
					id={`${formId}-name`}
					placeholder="可以开始写作后再填写"
					value={name}
					disabled={busy}
					onChange={(event) => setName(event.target.value)}
				/>
			</label>
			{error && (
				<p role="alert" className="text-sm text-destructive">
					{error}
				</p>
			)}
			<div className="flex items-center justify-end gap-2 border-t pt-4">
				{onCancel && (
					<Button
						type="button"
						variant="outline"
						disabled={busy}
						onClick={onCancel}
					>
						取消
					</Button>
				)}
				<Button
					type="submit"
					disabled={busy}
					className={onCancel ? undefined : "w-full"}
				>
					{busy && <Loader2 aria-hidden className="size-4 animate-spin" />}
					{busy ? "正在创建…" : "开始写作"}
				</Button>
			</div>
		</form>
	);
}

export function NewThesisDialog({
	open,
	onClose,
	onCreated,
}: Readonly<{
	open: boolean;
	onClose: () => void;
	onCreated: FormProps["onCreated"];
}>) {
	const [busy, setBusy] = useState(false);
	return (
		<Dialog
			open={open}
			onOpenChange={(value) => {
				if (!value && !busy) onClose();
			}}
		>
			<DialogContent
				closeDisabled={busy}
				className="flex max-h-[90dvh] max-w-xl flex-col gap-0 overflow-hidden p-0"
			>
				<DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
					<DialogTitle className="text-sm">新建论文</DialogTitle>
					<DialogDescription className="text-xs">
						选择文档类型，即可按学校格式开始写作。
					</DialogDescription>
				</DialogHeader>
				<div className="min-h-0 overflow-y-auto px-5 py-4">
					<NewThesisForm
						onCancel={onClose}
						onBusyChange={setBusy}
						onCreated={onCreated}
					/>
				</div>
			</DialogContent>
		</Dialog>
	);
}
