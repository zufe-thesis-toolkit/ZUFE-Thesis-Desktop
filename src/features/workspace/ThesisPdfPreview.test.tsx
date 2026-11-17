// @vitest-environment happy-dom
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useThesisStore } from "@/features/zufe/store";
import { ThesisPdfPreview } from "./ThesisPdfPreview";

const mocks = vi.hoisted(() => ({ goto: vi.fn(), compile: vi.fn().mockResolvedValue(undefined), fit: 1.25 as number | null, resize: () => {} }));
vi.mock("@/features/zufe/store", async importOriginal => ({
  ...await importOriginal<typeof import("@/features/zufe/store")>(),
  compileThesisProject: mocks.compile,
}));
vi.mock("@/components/pdf/PdfViewer", async () => {
  const { forwardRef, useEffect, useImperativeHandle } = await import("react");
  return { PdfViewer: forwardRef(function MockPdfViewer(props: {
    layout: string; scale: number; documentIdentity: string; data: Uint8Array;
    onPageChange: (page: number, total: number) => void;
    onLoadStateChange: (state: { status: "ready" }) => void;
  }, ref) {
    useImperativeHandle(ref, () => ({
      gotoPage(page: number) { mocks.goto(page); props.onPageChange(page, 3); },
      getFitScale() { return mocks.fit; },
    }));
    useEffect(() => {
      props.onPageChange(1, 3);
      props.onLoadStateChange({ status: "ready" });
    }, [props.documentIdentity, props.data]);
    return <div data-testid="pdf-viewer" data-layout={props.layout} data-scale={props.scale} />;
  }) };
});

beforeEach(() => {
  mocks.goto.mockClear();
  mocks.compile.mockClear();
  mocks.fit = 1.25;
  vi.stubGlobal("ResizeObserver", class {
    connected = true;
    constructor(readonly callback: () => void) {}
    observe(target: HTMLElement) {
      if (target.dataset.testid === "thesis-pdf-scroll-pane") mocks.resize = () => { if (this.connected) this.callback(); };
    }
    unobserve() {}
    disconnect() { this.connected = false; }
  });
  useThesisStore.setState({ projectId: "preview", pdfBytes: new ArrayBuffer(1), compiling: false, compileError: null });
});
afterEach(() => vi.unstubAllGlobals());

describe("thesis PDF reading", () => {
  it("defaults to continuous scrolling and switches independently to paged reading", () => {
    render(<ThesisPdfPreview />);
    expect(screen.getByTestId("pdf-viewer")).toHaveAttribute("data-layout", "single");
    expect(screen.getByTestId("thesis-pdf-scroll-pane")).toHaveClass("overflow-auto");
    fireEvent.click(screen.getByRole("button", { name: "单页翻页" }));
    expect(screen.getByTestId("pdf-viewer")).toHaveAttribute("data-layout", "paged");
    expect(screen.getByRole("button", { name: "单页翻页" })).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(screen.getByRole("button", { name: "连续滚动" }));
    expect(screen.getByTestId("pdf-viewer")).toHaveAttribute("data-layout", "single");
  });

  it("navigates pages and normalizes invalid or out-of-range page entry", () => {
    render(<ThesisPdfPreview />);
    expect(screen.getByRole("button", { name: "上一页" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(mocks.goto).toHaveBeenLastCalledWith(2);
    const input = screen.getByRole("textbox", { name: "PDF 页码" });
    expect(input).toHaveValue("2");
    fireEvent.change(input, { target: { value: "999" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue("3");
    expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled();
    // Entering a second out-of-range value on the last page still resets input.
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.blur(input);
    expect(input).toHaveValue("3");
    fireEvent.change(input, { target: { value: "abc" } });
    fireEvent.blur(input);
    expect(input).toHaveValue("3");
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(mocks.goto).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getByRole("button", { name: "放大预览" }));
    expect(screen.getByTestId("pdf-viewer")).toHaveAttribute("data-scale", "1.35");
    fireEvent.click(screen.getByRole("button", { name: "适合宽度" }));
    expect(screen.getByTestId("pdf-viewer")).toHaveAttribute("data-scale", "1.25");
  });

  it("fits a narrow pane by default and keeps fitting when it is resized", () => {
    mocks.fit = 0.55;
    render(<ThesisPdfPreview />);
    expect(screen.getByTestId("pdf-viewer")).toHaveAttribute("data-scale", "0.55");
    expect(screen.getByRole("button", { name: "适合宽度" })).toHaveAttribute("aria-pressed", "true");
    mocks.fit = 0.7;
    act(() => mocks.resize());
    expect(screen.getByTestId("pdf-viewer")).toHaveAttribute("data-scale", "0.7");

    fireEvent.click(screen.getByRole("button", { name: "放大预览" }));
    expect(screen.getByRole("button", { name: "适合宽度" })).toHaveAttribute("aria-pressed", "false");
    const manualScale = screen.getByTestId("pdf-viewer").dataset.scale;
    mocks.fit = 0.5;
    act(() => mocks.resize());
    expect(screen.getByTestId("pdf-viewer").dataset.scale).toBe(manualScale);

    fireEvent.click(screen.getByRole("button", { name: "适合宽度" }));
    expect(screen.getByTestId("pdf-viewer")).toHaveAttribute("data-scale", "0.5");
    mocks.fit = 0.6;
    act(() => mocks.resize());
    expect(screen.getByTestId("pdf-viewer")).toHaveAttribute("data-scale", "0.6");
  });

  it("refits after PDF geometry becomes ready without requiring a new page count", () => {
    mocks.fit = null;
    render(<ThesisPdfPreview />);
    mocks.fit = 0.52;
    act(() => useThesisStore.setState({ pdfBytes: new ArrayBuffer(2) }));
    expect(screen.getByTestId("pdf-viewer")).toHaveAttribute("data-scale", "0.52");
  });

  it("starts the next paper in fit-width mode after manual zoom", () => {
    render(<ThesisPdfPreview />);
    fireEvent.click(screen.getByRole("button", { name: "缩小预览" }));
    mocks.fit = 0.51;
    act(() => useThesisStore.setState({ projectId: "next-paper", pdfBytes: new ArrayBuffer(2) }));
    expect(screen.getByTestId("pdf-viewer")).toHaveAttribute("data-scale", "0.51");
    expect(screen.getByRole("button", { name: "适合宽度" })).toHaveAttribute("aria-pressed", "true");
  });

  it("preserves the last PDF with compile errors and provides retry", () => {
    useThesisStore.setState({ compileError: "公式无法排版" });
    render(<ThesisPdfPreview />);
    expect(screen.getByRole("alert")).toHaveTextContent("公式无法排版");
    expect(screen.getByTestId("pdf-viewer")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "重新排版" }));
    expect(mocks.compile).toHaveBeenCalledOnce();
  });

  it("disables page controls while no PDF exists", () => {
    useThesisStore.setState({ pdfBytes: null, compiling: true });
    render(<ThesisPdfPreview />);
    expect(screen.getByText("正在生成预览…")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "PDF 页码" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "重新排版" })).toBeDisabled();
    act(() => useThesisStore.setState({ compiling: false }));
    fireEvent.click(screen.getByRole("button", { name: "生成预览" }));
    expect(mocks.compile).toHaveBeenCalledOnce();
  });
});
