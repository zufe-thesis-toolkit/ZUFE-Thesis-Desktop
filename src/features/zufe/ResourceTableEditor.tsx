import { useEffect, useRef, useState } from "react";
import { Editor, Node } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Table, TableRow, TableCell, TableHeader } from "@tiptap/extension-table";
import { Columns3, Rows3, Table as TableIcon } from "lucide-react";
import type { NodeJSON } from "@zufe/thesis-editor/model";
import { Button } from "@/components/ui/button";
import { ToolbarDropdown } from "@/components/ui/toolbar-overflow";

const TableDocument = Node.create({ name: "doc", topNode: true, content: "table" });

/** Oleafly's existing table toolbar, moved into the resource's native cell editor. */
export function ResourceTableEditor({
  value,
  onChange,
  disabled = false,
}: Readonly<{ value: NodeJSON; onChange: (value: NodeJSON) => void; disabled?: boolean }>) {
  const mount = useRef<HTMLDivElement>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const [editor, setEditor] = useState<Editor | null>(null);
  useEffect(() => {
    if (!mount.current) return;
    const instance = new Editor({
      element: mount.current,
      extensions: [
        TableDocument,
        StarterKit.configure({
          document: false,
          heading: false,
          bulletList: false,
          orderedList: false,
          listItem: false,
          blockquote: false,
          codeBlock: false,
          horizontalRule: false,
        }),
        Table.configure({ resizable: false, allowTableNodeSelection: true }),
        TableRow,
        TableCell,
        TableHeader,
      ],
      content: { type: "doc", content: [value] },
      editorProps: {
        attributes: {
          "aria-label": "表格内容",
          role: "textbox",
          "aria-multiline": "true",
          class: "min-h-40 p-3 outline-none",
        },
      },
      onUpdate: ({ editor: current }) => {
        const table = current.getJSON().content?.[0];
        if (table?.type === "table") onChangeRef.current(table as NodeJSON);
      },
    });
    setEditor(instance);
    return () => {
      instance.destroy();
    };
    // This component is keyed by resource identity, not by each cell edit.
  }, []);
  useEffect(() => {
    editor?.setEditable(!disabled, false);
  }, [editor, disabled]);
  const command = (action: string) => {
    if (!editor || disabled) return;
    const chain = editor.chain().focus();
    switch (action) {
      case "row-before":
        chain.addRowBefore().run();
        break;
      case "row-after":
        chain.addRowAfter().run();
        break;
      case "column-before":
        chain.addColumnBefore().run();
        break;
      case "column-after":
        chain.addColumnAfter().run();
        break;
      case "merge":
        chain.mergeCells().run();
        break;
      case "split":
        chain.splitCell().run();
        break;
      case "header":
        chain.toggleHeaderRow().run();
        break;
      case "delete-row":
        if ((editor.getJSON().content?.[0]?.content?.length ?? 0) > 1) chain.deleteRow().run();
        break;
      case "delete-column": {
        const table = editor.getJSON().content?.[0] as NodeJSON | undefined;
        const columns =
          table?.content?.[0]?.content?.reduce(
            (count, cell) => count + Number(cell.attrs?.colspan ?? 1),
            0,
          ) ?? 0;
        if (columns > 1) chain.deleteColumn().run();
        break;
      }
    }
  };
  return (
    <div className="overflow-hidden rounded-md border">
      <div
        className="flex flex-wrap items-center gap-1 border-b bg-muted/30 px-2 py-1.5"
        role="toolbar"
        aria-label="资源表格工具栏"
      >
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => command("row-after")}
        >
          <Rows3 className="size-3.5" />
          添加行
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => command("column-after")}
        >
          <Columns3 className="size-3.5" />
          添加列
        </Button>
        <ToolbarDropdown
          variant="bar"
          icon={TableIcon}
          label="表格操作"
          ariaLabel="表格操作"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            editor?.commands.focus();
          }}
          items={[
            ["row-before", "在上方插入行"],
            ["column-before", "在左侧插入列"],
            ["merge", "合并所选单元格"],
            ["split", "拆分单元格"],
            ["header", "切换首行为表头"],
            ["delete-row", "删除当前行"],
            ["delete-column", "删除当前列"],
          ].map(([key, content]) => ({ key, content, onSelect: () => command(key) }))}
        />
        <span className="ml-auto text-xs text-muted-foreground">Tab 切换单元格 · 可粘贴表格</span>
      </div>
      <div
        ref={mount}
        className="max-h-80 overflow-auto text-sm [&_table]:w-full [&_table]:table-fixed [&_table]:border-collapse [&_td]:relative [&_td]:min-w-16 [&_td]:border [&_td]:border-border [&_td]:p-2 [&_th]:relative [&_th]:border [&_th]:border-border [&_th]:bg-muted/40 [&_th]:p-2 [&_p]:m-0 [&_.selectedCell]:bg-primary/15"
      />
    </div>
  );
}
