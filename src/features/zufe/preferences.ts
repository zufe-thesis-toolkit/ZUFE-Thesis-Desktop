import { create } from "zustand";

export type Theme = "system" | "light" | "dark";
export type UiFontSize = "normal" | "large";
export type SettingsSection = "appearance" | "files" | "about";
interface Preferences {
	theme: Theme;
	uiFontSize: UiFontSize;
}
export const PREFERENCES_KEY = "zufe.preferences.v1";

export function readPreferences(
	storage?: Pick<Storage, "getItem">,
): Preferences {
	try {
		const value = JSON.parse(storage?.getItem(PREFERENCES_KEY) ?? "{}");
		return {
			theme: ["system", "light", "dark"].includes(value?.theme)
				? value.theme
				: "system",
			uiFontSize: value?.uiFontSize === "large" ? "large" : "normal",
		};
	} catch {
		return { theme: "system", uiFontSize: "normal" };
	}
}

function browserStorage(): Storage | undefined {
	try {
		return typeof window === "undefined" ? undefined : window.localStorage;
	} catch {
		return undefined;
	}
}
export const usePreferencesStore = create<
	Preferences & { settingsSection: SettingsSection }
>(() => ({
	...readPreferences(browserStorage()),
	settingsSection: "appearance",
}));

function persist(): void {
	const { theme, uiFontSize } = usePreferencesStore.getState();
	try {
		browserStorage()?.setItem(
			PREFERENCES_KEY,
			JSON.stringify({ theme, uiFontSize }),
		);
	} catch {
		/* Writing remains available when browser preferences cannot be saved. */
	}
}
export function setTheme(theme: Theme): void {
	usePreferencesStore.setState({ theme });
	persist();
}
export function setUiFontSize(uiFontSize: UiFontSize): void {
	usePreferencesStore.setState({ uiFontSize });
	persist();
}
export function setSettingsSection(settingsSection: SettingsSection): void {
	usePreferencesStore.setState({ settingsSection });
}

/** Keep application chrome preferences separate from the template's paper typography. */
export function applyPreferences(): () => void {
	const media = window.matchMedia("(prefers-color-scheme: dark)");
	const apply = () => {
		const { theme, uiFontSize } = usePreferencesStore.getState();
		const dark = theme === "dark" || (theme === "system" && media.matches);
		document.documentElement.classList.toggle("dark", dark);
		document.documentElement.style.colorScheme = dark ? "dark" : "light";
		document.documentElement.style.fontSize =
			uiFontSize === "large" ? "18px" : "16px";
	};
	apply();
	const unsubscribe = usePreferencesStore.subscribe(apply);
	media.addEventListener("change", apply);
	return () => {
		unsubscribe();
		media.removeEventListener("change", apply);
	};
}
