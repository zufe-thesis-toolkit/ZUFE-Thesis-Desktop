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
const { createThesisProject } = vi.hoisted(() => ({
	createThesisProject: vi.fn(),
}));
vi.mock("./store", () => ({ createThesisProject }));
import { NewThesisForm } from "./NewThesisDialog";

beforeEach(() => {
	createThesisProject.mockReset();
});
afterEach(cleanup);
describe("new thesis", () => {
	it("creates the selected school document type with no mandatory title or anonymous choice", async () => {
		createThesisProject.mockImplementation(async (_name, project) => ({
			projectId: "new",
			documentPath: ".thesis/document.json",
			project,
		}));
		const onCreated = vi.fn();
		render(<NewThesisForm onCreated={onCreated} />);
		expect(screen.getAllByRole("radio")).toHaveLength(5);
		expect(screen.queryByText(/匿名/)).toBeNull();
		fireEvent.click(screen.getByRole("radio", { name: "硕士学位论文" }));
		fireEvent.click(screen.getByRole("button", { name: "开始写作" }));
		await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
		expect(createThesisProject).toHaveBeenCalledWith(
			"硕士学位论文",
			expect.objectContaining({
				info: expect.objectContaining({ degree: "master", reportStyle: 0 }),
			}),
		);
	});
	it("preserves the selected type and entered title when creation fails so it can be retried", async () => {
		createThesisProject.mockRejectedValueOnce(new Error("磁盘空间不足"));
		render(<NewThesisForm onCreated={vi.fn()} />);
		fireEvent.click(screen.getByRole("radio", { name: "本科专业实践二" }));
		fireEvent.change(screen.getByRole("textbox"), {
			target: { value: "课程调研报告" },
		});
		fireEvent.click(screen.getByRole("button", { name: "开始写作" }));
		expect(await screen.findByRole("alert")).toHaveTextContent("磁盘空间不足");
		expect(screen.getByRole("radio", { name: "本科专业实践二" })).toBeChecked();
		expect(screen.getByRole("textbox")).toHaveValue("课程调研报告");
		expect(screen.getByRole("button", { name: "开始写作" })).toBeEnabled();
	});
});
