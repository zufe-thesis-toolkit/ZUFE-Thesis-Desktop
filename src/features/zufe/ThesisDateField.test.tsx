// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { createProject, coverDateInfo, type ThesisInfo } from "@zufe/thesis-editor/model";
import { ThesisDateField } from "./ThesisDateField";

function mountDateField(date = "2026-11-16") {
  const change = vi.fn();
  function Field() {
    const [info, setInfo] = useState({ ...createProject().info, ...coverDateInfo(date) });
    return <ThesisDateField value={info} onChange={(patch: Partial<ThesisInfo>) => {
      change(patch); setInfo(current => ({ ...current, ...patch }));
    }} />;
  }
  render(<Field />);
  return { trigger: screen.getByRole("button", { name: "提交日期" }), change };
}
function choose(date: string) {
  const day = document.querySelector(`td[data-day="${date}"] button`);
  expect(day).not.toBeNull(); fireEvent.click(day!);
}

describe("Oleafly cover date picker", () => {
  it("opens a Chinese calendar without requiring the platform date-input picker", () => {
    const { trigger } = mountDateField(); fireEvent.click(trigger);
    expect(screen.getByRole("grid")).toBeVisible();
    expect(document.querySelector('[lang="zh-CN"]')).not.toBeNull();
    expect(document.querySelector('input[type="date"]')).toBeNull();
  });
  it("synchronizes the selected day and template dates and supports clearing", () => {
    const { trigger, change } = mountDateField(); fireEvent.click(trigger); choose("2026-11-18");
    expect(change).toHaveBeenLastCalledWith({ date: "2026-11-18", dateCn: "2026年11月", dateEn: "November 2026" });
    expect(trigger).toHaveTextContent("2026年11月18日");
    expect(screen.queryByRole("grid")).not.toBeInTheDocument();
    fireEvent.click(trigger); fireEvent.click(screen.getByRole("button", { name: "清除" }));
    expect(change).toHaveBeenLastCalledWith({ date: "", dateCn: "", dateEn: "" });
  });
  it("selects a leap day without timezone or month rollover", () => {
    const { trigger, change } = mountDateField("2024-02-28"); fireEvent.click(trigger); choose("2024-02-29");
    expect(change).toHaveBeenLastCalledWith({ date: "2024-02-29", dateCn: "2024年2月", dateEn: "February 2024" });
  });
});
