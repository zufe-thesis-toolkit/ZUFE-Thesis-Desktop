import { useState } from "react";
import { Table as TableIcon } from "lucide-react";
import { Popover } from "@/components/ui/popover";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const MAX_ROWS = 8;
const MAX_COLS = 10;
const TABLE_SIZES = Array.from({ length: MAX_ROWS }, (_, row) =>
  Array.from({ length: MAX_COLS }, (_, col) => ({
    id: `${row}-${col}`,
    row,
    col,
  })),
).flat();

export function TableSizePicker({
  menuRow,
  onPick,
  onCloseAutoFocus,
}: Readonly<{ menuRow?: boolean; onPick: (rows: number, cols: number) => void; onCloseAutoFocus?: (event: Event) => void }>) {
  const [hover, setHover] = useState<{ row: number; col: number } | null>(null);

  const picker = (
    <Popover
      ariaLabel={"插入表格"}
      onCloseAutoFocus={onCloseAutoFocus}
      className="w-auto p-3"
      triggerClassName={menuRow ? "w-full justify-start gap-2 px-2 font-normal" : undefined}
      trigger={
        menuRow ? (
          <>
            <TableIcon className="size-4" />
            <span className="flex-1 text-left">{"表格"}</span>
          </>
        ) : (
          <TableIcon className="size-4" />
        )
      }
    >
      <p className="mb-2 text-center text-xs font-medium text-muted-foreground">
        {"选择表格行列"}
      </p>
      <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${MAX_COLS}, 1fr)` }}>
        {TABLE_SIZES.map(({ id, row, col }) => {
          const active = hover != null && row <= hover.row && col <= hover.col;
          return (
            <button
              type="button"
              key={id}
              aria-label={`${row + 1} 行 ${col + 1} 列`}
              onMouseEnter={() => setHover({ row, col })}
              onFocus={(event) => {
                if (event.currentTarget.matches(":focus-visible")) setHover({ row, col });
              }}
              onClick={() => onPick(row + 1, col + 1)}
              className={cn(
                "size-5 rounded-sm border transition-colors",
                active ? "border-primary bg-primary/20" : "border-border bg-transparent",
              )}
            />
          );
        })}
      </div>
      <p className="mt-2 text-center text-xs text-muted-foreground">
        {hover
          ? `${hover.row + 1} 行 × ${hover.col + 1} 列`
          : "移动鼠标选择大小"}
      </p>
    </Popover>
  );
  if (menuRow) return picker;
  return (
    <Tooltip label={"插入表格"} side="bottom">
      {picker}
    </Tooltip>
  );
}
