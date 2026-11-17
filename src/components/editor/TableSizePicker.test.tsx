// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TableSizePicker } from "./TableSizePicker";

describe("TableSizePicker", () => {
  it("retains all 80 dimension choices and passes both boundary sizes to the editor", () => {
    const onPick = vi.fn(); render(<TableSizePicker onPick={onPick} />);
    fireEvent.click(screen.getByLabelText("插入表格"));
    expect(screen.getAllByRole("button").filter(button => /^\d+ 行 \d+ 列$/u.test(button.getAttribute("aria-label") ?? ""))).toHaveLength(80);
    fireEvent.click(screen.getByLabelText("1 行 1 列")); expect(onPick).toHaveBeenLastCalledWith(1, 1);
    fireEvent.click(screen.getByLabelText("插入表格")); fireEvent.click(screen.getByLabelText("8 行 10 列"));
    expect(onPick).toHaveBeenLastCalledWith(8, 10);
  });
  it("previews the hovered size using Oleafly's original grid highlight", () => {
    render(<TableSizePicker onPick={vi.fn()} />); fireEvent.click(screen.getByLabelText("插入表格"));
    fireEvent.mouseEnter(screen.getByLabelText("2 行 3 列"));
    expect(screen.getByText("2 行 × 3 列")).toBeInTheDocument();
    expect(screen.getByLabelText("1 行 1 列")).toHaveClass("bg-primary/20");
    expect(screen.getByLabelText("2 行 3 列")).toHaveClass("bg-primary/20");
    expect(screen.getByLabelText("3 行 3 列")).not.toHaveClass("bg-primary/20");
  });
  it("keeps the labeled menu-row variant for narrow toolbars", () => {
    render(<TableSizePicker menuRow onPick={vi.fn()} />);
    expect(screen.getByLabelText("插入表格")).toHaveTextContent("表格");
  });
});
