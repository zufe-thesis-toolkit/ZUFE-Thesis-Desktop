// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	applyPreferences,
	PREFERENCES_KEY,
	readPreferences,
	setTheme,
	setUiFontSize,
	usePreferencesStore,
} from "./preferences";

afterEach(() => {
	usePreferencesStore.setState({
		theme: "system",
		uiFontSize: "normal",
		settingsSection: "appearance",
	});
	localStorage.clear();
	document.documentElement.removeAttribute("style");
	document.documentElement.className = "";
	vi.restoreAllMocks();
});

describe("application preferences", () => {
	it("recovers from malformed saved preferences and ignores removed settings", () => {
		expect(readPreferences({ getItem: () => "invalid" })).toEqual({
			theme: "system",
			uiFontSize: "normal",
		});
		expect(
			readPreferences({
				getItem: () =>
					JSON.stringify({ theme: "rainbow", uiFontSize: 200, ai: true }),
			}),
		).toEqual({ theme: "system", uiFontSize: "normal" });
		expect(
			readPreferences({
				getItem: () =>
					JSON.stringify({
						theme: "dark",
						uiFontSize: "large",
						terminal: true,
					}),
			}),
		).toEqual({ theme: "dark", uiFontSize: "large" });
	});
	it("persists the two visible preferences without persisting the active settings page", () => {
		usePreferencesStore.setState({ settingsSection: "files" });
		setTheme("dark");
		setUiFontSize("large");
		expect(JSON.parse(localStorage.getItem(PREFERENCES_KEY)!)).toEqual({
			theme: "dark",
			uiFontSize: "large",
		});
	});
	it("follows system theme changes until explicitly overridden, and cleans up listeners", () => {
		const media = {
			matches: false,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
		};
		vi.stubGlobal("matchMedia", () => media);
		const stop = applyPreferences();
		expect(document.documentElement.classList.contains("dark")).toBe(false);
		media.matches = true;
		media.addEventListener.mock.calls[0][1]();
		expect(document.documentElement.classList.contains("dark")).toBe(true);
		setTheme("light");
		setUiFontSize("large");
		expect(document.documentElement.classList.contains("dark")).toBe(false);
		expect(document.documentElement.style.fontSize).toBe("18px");
		stop();
		expect(media.removeEventListener).toHaveBeenCalledWith(
			"change",
			media.addEventListener.mock.calls[0][1],
		);
		vi.unstubAllGlobals();
	});
});
