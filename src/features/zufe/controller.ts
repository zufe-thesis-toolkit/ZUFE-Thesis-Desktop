import { toast } from "sonner";
import type { ThesisToolbarAction } from "./toolbar-port";
import { requestThesisDialog, useThesisStore } from "./store";

export function insertThesisImage(): void {
  const owner = useThesisStore.getState();
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/png,image/jpeg,image/svg+xml,image/webp";
  input.onchange = () => {
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onerror = () => toast.error("无法读取图片。");
    reader.onload = () => {
      const state = useThesisStore.getState();
      if (state.projectId !== owner.projectId || state.handle !== owner.handle || !state.handle) return;
      const src = String(reader.result);
      const extension = /\.(png|jpe?g|svg|webp)$/i.exec(file.name)?.[1]?.toLowerCase() ?? "png";
      state.handle.dispatch({ type: "insertImage", src, path: `assets/${crypto.randomUUID()}.${extension}`,
        base64: src.slice(src.indexOf(",") + 1), caption: "" });
    };
    reader.readAsDataURL(file);
  };
  input.click();
}

export function runThesisToolbarAction(action: ThesisToolbarAction, payload: Record<string, unknown> = {}): void {
  const state = useThesisStore.getState();
  const handle = state.handle;
  if (action === "bibliography") { requestThesisDialog("bibliography"); return; }
  if (!handle) return;
  switch (action) {
    case "undo": case "redo": case "bold": case "italic": case "underline":
    case "bulletList": case "orderedList": handle.dispatch({ type: action }); return;
    case "heading": {
      const level = Number(payload.level);
      if (level === 0) handle.dispatch({ type: "setParagraph" });
      else if (level === 1 || level === 2 || level === 3) handle.dispatch({ type: "heading", level });
      return;
    }
    case "table": handle.dispatch({ type: "insertTable", rows: Number(payload.rows), cols: Number(payload.cols), header: true }); return;
    case "math": handle.dispatch({ type: "insertMath", source: "x", block: false }); return;
    case "displayMath": handle.dispatch({ type: "insertMath", source: "x^2 + y^2 = z^2", block: true }); return;
    case "codeBlock": handle.dispatch({ type: "insertCode", source: "", language: "text" }); return;
    case "image": insertThesisImage(); return;
    case "link": case "reference": case "citation": case "object": case "find": useThesisStore.setState({ editorRequest: action }); return;
  }
}
