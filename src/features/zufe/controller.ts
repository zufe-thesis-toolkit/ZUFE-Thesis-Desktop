import type { ThesisToolbarAction } from "./toolbar-port";
import { requestThesisDialog, requestThesisResource, useThesisStore } from "./store";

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
    case "codeBlock": handle.dispatch({ type: "insertCode", source: "", language: "text" }); return;
    case "object": {
      const object = state.editorState?.object;
      if (object?.type === "resourceBlock") requestThesisResource(String(object.attrs.resourceId));
      else useThesisStore.setState({ editorRequest: "object" });
      return;
    }
    case "resource": case "link": case "reference": case "citation": case "find": useThesisStore.setState({ editorRequest: action }); return;
  }
}
