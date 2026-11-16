import { useMemo } from "react";
import { Bold, BookOpenText, Braces, Columns3, FilePenLine, Image as ImageIcon, Italic, List, ListOrdered, Redo2, Rows3, Search, Sigma, Table, Tag, Type, Underline, Undo2 } from "lucide-react";
import { DROPDOWN_TRIGGER_WIDTH, ICON_BUTTON_WIDTH, ToolbarDropdown, ToolbarOverflow, toolbarPicker, type ToolbarControl } from "@/components/ui/toolbar-overflow";
import { runThesisToolbarAction } from "@/features/zufe/controller";
import { useThesisStore } from "@/features/zufe/store";
import { Divider, IconBtn, btnControl, dividerControl } from "./ToolbarPrimitives";
import { TableSizePicker } from "./TableSizePicker";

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
  const controls = useMemo<ToolbarControl[]>(() => {
    const heading = (variant: "bar" | "menu") => <ToolbarDropdown variant={variant} icon={Type} label="正文与标题" ariaLabel="正文与标题" heading="正文与标题" className="w-fit min-w-0 max-w-56"
      items={headingLevels.map(level => ({ key: level.short, onSelect: () => runThesisToolbarAction("heading", { level: level.level }), content: <><span className="w-6 shrink-0 text-[0.625rem] font-medium text-muted-foreground">{level.short}</span><span className={level.className}>{level.label}</span></> }))} />;
    const tableMenu = (variant: "bar" | "menu") => <ToolbarDropdown variant={variant} icon={Table} label="编辑表格" ariaLabel="编辑表格" items={[
      { key: "caption", onSelect: () => runThesisToolbarAction("object"), content: "题注与表注" },
      { key: "row-before", onSelect: () => handle?.editor.chain().focus().addRowBefore().run(), content: <><Rows3 className="size-4" />在上方插入行</> },
      { key: "row-after", onSelect: () => handle?.editor.chain().focus().addRowAfter().run(), content: <><Rows3 className="size-4" />在下方插入行</> },
      { key: "column-before", onSelect: () => handle?.editor.chain().focus().addColumnBefore().run(), content: <><Columns3 className="size-4" />在左侧插入列</> },
      { key: "column-after", onSelect: () => handle?.editor.chain().focus().addColumnAfter().run(), content: <><Columns3 className="size-4" />在右侧插入列</> },
      { key: "merge", onSelect: () => handle?.editor.chain().focus().mergeCells().run(), content: "合并所选单元格" },
      { key: "split", onSelect: () => handle?.editor.chain().focus().splitCell().run(), content: "拆分单元格" },
      { key: "delete-row", onSelect: () => handle?.editor.chain().focus().deleteRow().run(), content: "删除当前行" },
      { key: "delete-column", onSelect: () => handle?.editor.chain().focus().deleteColumn().run(), content: "删除当前列" },
      { key: "delete-table", onSelect: () => handle?.editor.chain().focus().deleteTable().run(), content: "删除表格" },
    ]} />;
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
      btnControl("image", ImageIcon, "插入图片", () => runThesisToolbarAction("image")),
      toolbarPicker("table", ICON_BUTTON_WIDTH, menuRow => <TableSizePicker menuRow={menuRow} onPick={(rows, cols) => runThesisToolbarAction("table", { rows, cols })} />),
      btnControl("math", Sigma, "插入公式", () => runThesisToolbarAction("displayMath")),
      btnControl("citation", BookOpenText, "引用文献", () => runThesisToolbarAction("citation")),
      btnControl("reference", Tag, "引用图表与章节", () => runThesisToolbarAction("reference")),
      btnControl("code", Braces, "插入代码块", () => runThesisToolbarAction("codeBlock")),
      ...(state?.object && !state.inTable ? [btnControl("object", FilePenLine, "编辑题注", () => runThesisToolbarAction("object"))] : []),
      ...(state?.inTable ? [{ id: "edit-table", width: DROPDOWN_TRIGGER_WIDTH, render: () => tableMenu("bar"), renderMenu: () => tableMenu("menu") }] : []),
    ];
  }, [state?.bold, state?.italic, state?.underline, state?.inTable, state?.object, handle]);

  return <div data-testid="typst-toolbar" className="flex h-9 shrink-0 items-center gap-0.5 border-b px-2" role="toolbar" aria-label="论文编辑工具栏">
    <IconBtn title="撤销" disabled={!state?.canUndo} onClick={() => runThesisToolbarAction("undo")}><Undo2 className="size-4" /></IconBtn>
    <IconBtn title="重做" disabled={!state?.canRedo} onClick={() => runThesisToolbarAction("redo")}><Redo2 className="size-4" /></IconBtn>
    <Divider />
    <ToolbarOverflow controls={controls} label="更多编辑工具" />
    <div className="ml-auto flex shrink-0 items-center gap-0.5"><IconBtn title="查找与替换" disabled={!handle} onClick={() => runThesisToolbarAction("find")}><Search className="size-4" /></IconBtn></div>
  </div>;
}
