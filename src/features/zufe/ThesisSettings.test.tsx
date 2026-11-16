// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("./fonts", () => ({ refreshThesisFonts: vi.fn() }));
import { ThesisFontSettings, ThesisSettings } from "./ThesisSettings";
import { usePreferencesStore } from "./preferences";
import { useThesisStore } from "./store";

beforeEach(() => {
	invoke.mockReset();
	usePreferencesStore.setState({
		settingsSection: "appearance",
		theme: "system",
		uiFontSize: "normal",
	});
	useThesisStore.setState({ projectId: null, session: null });
});
afterEach(cleanup);
describe("thesis application settings", () => {
	it("keeps application preferences separate from document metadata and navigates to local saving", async () => {
		invoke.mockImplementation(async (command) =>
			command === "zufe_library_info"
				? { directory: "/Documents/论文" }
				: { directory: null, missing: [] },
		);
		render(<ThesisSettings open onClose={vi.fn()} />);
		expect(
			screen.getByRole("navigation", { name: "设置分类" }),
		).toBeInTheDocument();
		expect(screen.queryByText("论文格式")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "保存与字体" }));
		expect(await screen.findByText("/Documents/论文")).toBeInTheDocument();
		expect(
			await screen.findByText("学校模板需要的字体已就绪"),
		).toBeInTheDocument();
		expect(invoke).toHaveBeenCalledWith("zufe_font_status", {
			projectId: null,
		});
		fireEvent.click(screen.getByRole("button", { name: "关于" }));
		expect(screen.getByText("开源致谢")).toBeInTheDocument();
	});
	it("can configure missing fonts before a thesis exists using the native directory picker", async () => {
		let configured = false;
		invoke.mockImplementation(async (command) => {
			if (command === "zufe_font_status")
				return {
					directory: configured ? "/Fonts" : null,
					missing: configured ? [] : ["SimSun"],
				};
			if (command === "pick_open_paths") return ["/Fonts"];
			if (command === "zufe_project_set_fonts") {
				configured = true;
				return;
			}
			throw new Error(command);
		});
		render(<ThesisFontSettings projectId={null} />);
		expect(await screen.findByText("还缺少 1 种模板字体")).toBeInTheDocument();
		fireEvent.click(screen.getByRole("button", { name: "选择文件夹" }));
		await waitFor(() =>
			expect(screen.getByText("学校模板需要的字体已就绪")).toBeInTheDocument(),
		);
		expect(invoke).toHaveBeenCalledWith("zufe_project_set_fonts", {
			projectId: null,
			directory: "/Fonts",
		});
		expect(invoke).not.toHaveBeenCalledWith(
			"zufe_compile_project",
			expect.anything(),
		);
	});
});
