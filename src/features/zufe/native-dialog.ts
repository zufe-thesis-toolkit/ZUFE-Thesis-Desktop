import { invoke } from "@tauri-apps/api/core";

interface FileFilter {
	name: string;
	extensions: string[];
}
export async function pickOpenPath(
	options: { title?: string; directory?: boolean; filters?: FileFilter[] } = {},
): Promise<string | null> {
	const paths = await invoke<string[] | null>("pick_open_paths", {
		options: { ...options, multiple: false },
	});
	return paths?.[0] ?? null;
}
export async function pickSavePath(
	options: {
		title?: string;
		defaultPath?: string;
		filters?: FileFilter[];
	} = {},
): Promise<string | null> {
	return invoke<string | null>("pick_save_path", { options });
}
