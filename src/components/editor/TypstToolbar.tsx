import { useMemo, useRef } from "react";
import { Bold, BookOpenText, Braces, FilePenLine, Library, Italic, List, ListOrdered, Redo2, Search, Tag, Type, Underline, Undo2 } from "lucide-react";
import { DROPDOWN_TRIGGER_WIDTH, ToolbarDropdown, ToolbarOverflow, type ToolbarControl } from "@/components/ui/toolbar-overflow";
import { runThesisToolbarAction } from "@/features/zufe/controller";
import { useThesisStore } from "@/features/zufe/store";
import { Divider, IconBtn, btnControl, dividerControl } from "./ToolbarPrimitives";

const headingLevels = [
  { level: 0, short: "P", label: "正文", className: "text-sm" },
  { level: 1, short: "H1", label: "一级标题", className: "text-base font-bold" },
  { level: 2, short: "H2", label: "二级标题", className: "text-sm font-semibold" },
  { level: 3, short: "H3", label: "三级标题", className: "text-sm font-medium" },
];

/** Oleafly's original toolbar layout and overflow, restricted to thesis writing. */
export function TypstToolbar() {
  const state = useThesisStore(store => store.editorState);
  const handle = useThesisStore(store => store.handle);
  const pendingFocus = useRef(false);
  const afterEdit = (run: () => unknown) => { run(); pendingFocus.current = true; };
  const restoreFocus = (event: Event) => { if (pendingFocus.current) { pendingFocus.current = false; event.preventDefault(); handle?.focus(); } };
  const controls = useMemo<ToolbarControl[]>(() => {
    const heading = (variant: "bar" | "menu") => <ToolbarDropdown onCloseAutoFocus={restoreFocus} variant={variant} icon={Type} label="正文与标题" ariaLabel="正文与标题" heading="正文与标题" className="w-fit min-w-0 max-w-56"
      items={headingLevels.map(level => ({ key: level.short, onSelect: () => afterEdit(() => runThesisToolbarAction("heading", { level: level.level })), content: <><span className="w-6 shrink-0 text-[0.625rem] font-medium text-muted-foreground">{level.short}</span><span className={level.className}>{level.label}</span></> }))} />;
    return [
      { id: "heading", width: DROPDOWN_TRIGGER_WIDTH, render: () => heading("bar"), renderMenu: () => heading("menu") },
      dividerControl("format-divider"),
      btnControl("bold", Bold, "加粗", () => runThesisToolbarAction("bold"), state?.bold),
      btnControl("italic", Italic, "斜体", () => runThesisToolbarAction("italic"), state?.italic),
      btnControl("underline", Underline, "下划线", () => runThesisToolbarAction("underline"), state?.underline),
      dividerControl("list-divider"),
      btnControl("bullet-list", List, "项目符号列表", () => runThesisToolbarAction("bulletList")),
      btnControl("numbered-list", ListOrdered, "编号列表", () => runThesisToolbarAction("orderedList")),
      dividerControl("insert-divider"),
      btnControl("resource", Library, "引入资源", () => runThesisToolbarAction("resource")),
      btnControl("citation", BookOpenText, "引用文献", () => runThesisToolbarAction("citation")),
      btnControl("reference", Tag, "引用图、表或章节", () => runThesisToolbarAction("reference")),
      btnControl("code", Braces, "插入代码块", () => runThesisToolbarAction("codeBlock")),
      ...(state?.object && !state.inTable ? [btnControl("object", FilePenLine, state.object.type === "resourceBlock" ? "在资源库中编辑" : "编辑题注", () => runThesisToolbarAction("object"))] : []),
    ];
  }, [state?.bold, state?.italic, state?.underline, state?.inTable, state?.object, handle]);

  return <div data-testid="typst-toolbar" className="flex h-9 shrink-0 items-center gap-0.5 border-b px-2" role="toolbar" aria-label="论文编辑工具栏">
    <IconBtn title="撤销" disabled={!state?.canUndo} onClick={() => runThesisToolbarAction("undo")}><Undo2 className="size-4" /></IconBtn>
    <IconBtn title="重做" disabled={!state?.canRedo} onClick={() => runThesisToolbarAction("redo")}><Redo2 className="size-4" /></IconBtn>
    <Divider />
    <ToolbarOverflow onCloseAutoFocus={restoreFocus} controls={controls} label="更多编辑工具" />
    <div className="ml-auto flex shrink-0 items-center gap-0.5"><IconBtn title="查找与替换" disabled={!handle} onClick={() => runThesisToolbarAction("find")}><Search className="size-4" /></IconBtn></div>
  </div>;
}
