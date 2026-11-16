import { toast } from "sonner";
import { useMemo } from "react";
import { buildRegistry } from "@zufe/thesis-editor/model";
import type { ThesisToolbarPort, ThesisToolbarAction } from "./toolbar-port";
import { requestThesisDialog, useThesisStore } from "./store";
import { useVisualModeStore } from "@/store/visual-mode";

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
  if (!handle || !useVisualModeStore.getState().enabled) {
    toast.info("请切换到可视编辑模式后编辑论文。");
    return;
  }
  switch (action) {
    case "undo": case "redo": case "bold": case "italic": case "underline": case "strike":
    case "bulletList": case "orderedList": handle.dispatch({ type: action }); return;
    case "heading": {
      const level = Number(payload.level);
      if (level === 0) handle.dispatch({ type: "setParagraph" });
      else if (level === 1 || level === 2 || level === 3) handle.dispatch({ type: "heading", level });
      return;
    }
    case "code": handle.editor.chain().focus().toggleCode().run(); return;
    case "quote": handle.editor.chain().focus().toggleBlockquote().run(); return;
    case "table": handle.editor.chain().focus().insertTable({ rows: Number(payload.rows), cols: Number(payload.cols), withHeaderRow: true }).run(); return;
    case "math": handle.dispatch({ type: "insertMath", source: "x", block: false }); return;
    case "displayMath": handle.dispatch({ type: "insertMath", source: "x^2 + y^2 = z^2", block: true }); return;
    case "alignedMath": handle.dispatch({ type: "insertMath", source: "x &= a + b \\ y &= c + d", block: true }); return;
    case "fraction": handle.dispatch({ type: "insertMath", source: "frac(a, b)", block: false }); return;
    case "footnote": handle.dispatch({ type: "insertFootnote", content: "脚注内容" }); return;
    case "codeBlock": handle.dispatch({ type: "insertCode", source: "", language: "text" }); return;
    case "symbol": handle.editor.chain().focus().insertContent({ type: "text", text: String(payload.text ?? "") }).run(); return;
    case "image": insertThesisImage(); return;
    case "link": case "reference": case "object": case "find": useThesisStore.setState({ editorRequest: action }); return;
  }
}

export function useThesisToolbar(enabled: boolean): ThesisToolbarPort | undefined {
  const session = useThesisStore(state => state.session);
  const compilation = useThesisStore(state => state.compilation);
  return useMemo(() => {
    if (!enabled || !session) return undefined;
    const resolved = compilation?.revision === session.project.revision ? compilation.references : [];
    const entries = buildRegistry(session.project).filter(target => target.available).map(target => {
      const number = resolved?.find(reference => reference.label === target.label)?.number;
      return { id: target.id, label: number ?? (target.kind === "bibliography" ? target.label : target.title), detail: target.title, kind: target.kind };
    });
    return {
      run: runThesisToolbarAction,
      references: entries.filter(entry => entry.kind !== "bibliography"),
      citations: entries.filter(entry => entry.kind === "bibliography"),
      insertReference: (target: string) => {
        const handle = useThesisStore.getState().handle;
        if (handle && useVisualModeStore.getState().enabled) handle.dispatch({ type: "insertReference", target });
        else toast.info("请切换到可视编辑模式后插入引用。");
      },
    };
  }, [enabled, session, compilation]);
}
