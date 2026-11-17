import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import { DIVIDER_WIDTH, ICON_BUTTON_WIDTH, ToolbarMenuItem, type ToolbarControl } from "@/components/ui/toolbar-overflow";
import { cn } from "@/lib/utils";

// Retained from Oleafly's EditorToolbar without its source-editor commands.
export function Divider() { return <span className="mx-1 h-5 w-px shrink-0 bg-border" />; }
export function IconBtn({ onClick, title, children, wide, active, disabled }: Readonly<{
  onClick: () => void; title: string; children: ReactNode; wide?: boolean; active?: boolean; disabled?: boolean;
}>) {
  return <Tooltip label={title} side="bottom">
    <button type="button" onMouseDown={event => event.preventDefault()} onClick={onClick} aria-label={title} aria-pressed={active} disabled={disabled}
      className={cn("flex h-7 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50", wide ? "w-auto px-1.5" : "w-7", active && "bg-primary/10 text-foreground")}>
      {children}
    </button>
  </Tooltip>;
}
export function btnControl(id: string, Icon: LucideIcon, label: string, onClick: () => void, active?: boolean): ToolbarControl {
  return { id, width: ICON_BUTTON_WIDTH,
    render: () => <IconBtn onClick={onClick} title={label} active={active}><Icon className="size-4" /></IconBtn>,
    renderMenu: () => <ToolbarMenuItem key={id} icon={Icon} label={label} onSelect={onClick} checked={active} />,
  };
}
export function dividerControl(id: string): ToolbarControl {
  return { id, width: DIVIDER_WIDTH, render: () => <Divider />, renderMenu: () => null };
}
