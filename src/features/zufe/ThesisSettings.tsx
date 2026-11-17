import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
	Check,
	FolderOpen,
	Info,
	Loader2,
	Monitor,
	Moon,
	Palette,
	Sun,
	X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ModalShell } from "@/components/ui/modal-shell";
import { NavItem } from "@/components/ui/nav-item";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import { SettingsRow } from "@/components/settings/SettingsRow";
import { SettingsNote } from "@/components/settings/SettingsNote";
import { SettingsOptionCards } from "@/components/settings/SettingsOptionCards";
import { refreshThesisFonts } from "./fonts";
import { pickOpenPath } from "./native-dialog";
import {
	compileThesisProject,
	invalidateThesisCompilation,
	useThesisStore,
} from "./store";
import {
	setSettingsSection,
	setTheme,
	setUiFontSize,
	usePreferencesStore,
	type SettingsSection,
	type UiFontSize,
} from "./preferences";

interface FontStatus {
	directory: string | null;
	missing: string[];
}
const navigation = [
	{ id: "appearance", label: "外观", icon: Palette },
	{ id: "files", label: "保存与字体", icon: FolderOpen },
	{ id: "about", label: "关于", icon: Info },
] as const;

/** Oleafly SettingsModal's navigation, header, surface and transition, with only thesis settings. */
export function ThesisSettings({
	open,
	onClose,
}: Readonly<{ open: boolean; onClose: () => void }>) {
	const section = usePreferencesStore((state) => state.settingsSection);
	return (
		<ModalShell
			open={open}
			onClose={onClose}
			closeLabel="关闭设置"
			label="设置"
			animated
			portal
			className="flex h-[min(640px,88vh)] min-h-[min(440px,88vh)] w-[min(880px,94vw)] overflow-hidden"
		>
			<nav
				aria-label="设置分类"
				className="flex min-h-0 w-44 shrink-0 flex-col gap-0.5 border-r bg-muted/30 p-3"
			>
				<div className="mb-3 shrink-0 px-2 text-sm font-semibold">设置</div>
				{navigation.map(({ id, label, icon }) => (
					<NavItem
						key={id}
						icon={icon}
						label={label}
						active={section === id}
						onClick={() => setSettingsSection(id)}
					/>
				))}
				<div className="mt-auto flex items-center gap-2 border-t px-2 pt-3 text-xs text-muted-foreground">
					<img
						src="/brand/app-icon.png"
						alt=""
						className="size-6 rounded-md"
						draggable={false}
					/>
					<span>浙财论文</span>
				</div>
			</nav>
			<div className="flex min-w-0 flex-1 flex-col bg-muted/30">
				<div className="flex h-12 shrink-0 items-center justify-between border-b px-5">
					<h2 className="text-sm font-semibold">
						{navigation.find((item) => item.id === section)?.label}
					</h2>
					<Button
						variant="ghost"
						size="icon"
						className="size-7"
						aria-label="关闭设置"
						onClick={onClose}
					>
						<X aria-hidden className="size-4" />
					</Button>
				</div>
				<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">
					<SettingsPage section={section} />
				</div>
			</div>
		</ModalShell>
	);
}

function SettingsPage({ section }: Readonly<{ section: SettingsSection }>) {
	if (section === "appearance") return <AppearanceSettings />;
	if (section === "files") return <FileSettings />;
	return <AboutSettings />;
}

function AppearanceSettings() {
	const theme = usePreferencesStore((state) => state.theme);
	const uiFontSize = usePreferencesStore((state) => state.uiFontSize);
	return (
		<div className="space-y-3">
			<SettingsOptionCards
				label="界面主题"
				description="选择舒适的写作界面。"
				value={theme}
				onChange={setTheme}
				options={[
					{
						id: "light",
						label: "浅色",
						preview: <Sun aria-hidden className="my-2 size-6" />,
					},
					{
						id: "dark",
						label: "深色",
						preview: <Moon aria-hidden className="my-2 size-6" />,
					},
					{
						id: "system",
						label: "跟随系统",
						preview: <Monitor aria-hidden className="my-2 size-6" />,
					},
				]}
			/>
			<SettingsRow
				label="界面文字"
				description="调整按钮与菜单的大小，论文格式保持不变。"
				control={
					<Select
						value={uiFontSize}
						onValueChange={(value) => setUiFontSize(value as UiFontSize)}
					>
						<SelectTrigger aria-label="界面文字大小" className="w-24">
							<SelectValue />
						</SelectTrigger>
						<SelectContent className="z-[100]">
							<SelectItem value="normal">常规</SelectItem>
							<SelectItem value="large">较大</SelectItem>
						</SelectContent>
					</Select>
				}
			/>
			<SettingsNote>
				正文的字体、字号与页边距由学校论文格式统一设置，无需逐项调整。
			</SettingsNote>
		</div>
	);
}

function FileSettings() {
	const projectId = useThesisStore((state) => state.projectId);
	const [directory, setDirectory] = useState("");
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		let live = true;
		void invoke<{ directory: string }>("zufe_library_info")
			.then((result) => {
				if (live) setDirectory(result.directory);
			})
			.catch((cause) => {
				if (live) setError(String(cause));
			});
		return () => {
			live = false;
		};
	}, []);
	return (
		<div className="space-y-3">
			<SettingsRow
				label="自动保存"
				description="修改会自动保存在这台电脑上，切换论文或退出时也会保存。"
				control={
					<span className="inline-flex shrink-0 items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
						<Check aria-hidden className="size-3.5" />
						已开启
					</span>
				}
			/>
			<SettingsRow
				label="论文保存位置"
				description={
					directory ? (
						<span className="break-all">{directory}</span>
					) : (
						"正在读取保存位置…"
					)
				}
			/>
			{error && (
				<p role="alert" className="break-words text-xs text-destructive">
					{error}
				</p>
			)}
			<ThesisFontSettings key={projectId ?? "library"} projectId={projectId} />
		</div>
	);
}

export function ThesisFontSettings({
	projectId,
}: Readonly<{ projectId: string | null }>) {
	const [fonts, setFonts] = useState<FontStatus | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	useEffect(() => {
		let live = true;
		void invoke<FontStatus>("zufe_font_status", { projectId })
			.then((value) => {
				if (live) setFonts(value);
			})
			.catch((cause) => {
				if (live) setError(String(cause));
			});
		return () => {
			live = false;
		};
	}, [projectId]);

	async function chooseFonts() {
		if (busy) return;
		setBusy(true);
		setError(null);
		try {
			const directory = await pickOpenPath({
				directory: true,
				title: "选择论文字体文件夹",
			});
			if (!directory) return;
			await invoke("zufe_project_set_fonts", { projectId, directory });
			invalidateThesisCompilation();
			const active = useThesisStore.getState();
			const ownsRendering = () => {
				const current = useThesisStore.getState();
				return current.projectId === active.projectId && current.generation === active.generation;
			};
			setFonts(await invoke<FontStatus>("zufe_font_status", { projectId }));
			if (active.projectId && ownsRendering()) {
				await refreshThesisFonts(active.projectId);
				if (ownsRendering()) await compileThesisProject(active.projectId);
			}
		} catch (cause) {
			setError(String(cause));
		} finally {
			setBusy(false);
		}
	}

	return (
		<div className="space-y-3">
			<SettingsRow
				label="论文字体"
				description={
					fonts
						? fonts.missing.length
							? `还缺少 ${fonts.missing.length} 种模板字体`
							: "学校模板需要的字体已就绪"
						: "正在检查字体…"
				}
				details={
					<>
						{fonts?.missing.length ? (
							<p className="mt-2 text-xs leading-relaxed text-muted-foreground">
								{fonts.missing.join("、")}
							</p>
						) : null}
						{fonts?.directory && (
							<p className="mt-2 break-all text-xs text-muted-foreground">
								{fonts.directory}
							</p>
						)}
					</>
				}
				control={
					<Button
						size="sm"
						variant="outline"
						disabled={busy}
						onClick={() => void chooseFonts()}
					>
						{busy ? (
							<Loader2 aria-hidden className="size-3.5 animate-spin" />
						) : (
							<FolderOpen aria-hidden className="size-3.5" />
						)}
						选择文件夹
					</Button>
				}
			/>
			<SettingsNote>
				软件会自动查找已安装的字体。如果提示缺少字体，请选择包含论文字体文件的文件夹。
			</SettingsNote>
			{error && (
				<p role="alert" className="break-words text-xs text-destructive">
					{error}
				</p>
			)}
		</div>
	);
}

function AboutSettings() {
	return (
		<div className="space-y-4">
			<div className="flex items-center gap-4 rounded-lg border bg-card p-4">
				<img
					src="/brand/app-icon.png"
					alt="浙财论文图标"
					className="size-16 rounded-2xl"
					draggable={false}
				/>
				<div>
					<h3 className="text-base font-semibold">浙财论文</h3>
					<p className="mt-1 text-xs text-muted-foreground">
						浙江财经大学论文桌面编辑器
					</p>
					<p className="mt-1 text-xs text-muted-foreground">开发预览版</p>
				</div>
			</div>
			<SettingsNote>
				选择学校文档类型，填写论文内容，再导出 PDF。所有论文保存在本机。
			</SettingsNote>
			<div className="rounded-lg border bg-card p-4">
				<h3 className="text-sm font-medium">开源致谢</h3>
				<p className="mt-1 text-xs leading-relaxed text-muted-foreground">
					本软件基于以下开源项目开发，保留其版权及许可声明。
				</p>
				<dl className="mt-4 space-y-3 text-xs">
					<Credit
						name="Oleafly"
						description="桌面界面与交互组件"
						license="AGPL-3.0-or-later"
					/>
					<Credit
						name="typst-wysiwyg"
						description="可视化编辑器"
						license="MIT"
					/>
					<Credit
						name="ZUFE-Thesis-Typst"
						description="学校论文模板"
						license="Apache-2.0"
					/>
					<Credit
						name="Typst"
						description="论文排版引擎"
						license="Apache-2.0"
					/>
				</dl>
			</div>
		</div>
	);
}
function Credit({
	name,
	description,
	license,
}: Readonly<{ name: string; description: string; license: string }>) {
	return (
		<div className="flex items-start justify-between gap-3">
			<div>
				<dt className="font-medium">{name}</dt>
				<dd className="mt-0.5 text-muted-foreground">{description}</dd>
			</div>
			<dd className="shrink-0 text-muted-foreground">{license}</dd>
		</div>
	);
}
