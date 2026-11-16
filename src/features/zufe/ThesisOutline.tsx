import { Fragment, useRef, useState } from "react";
import { ArrowDown, ArrowUp, BookOpenText, FileText, List, MoreHorizontal, Plus } from "lucide-react";
import { plainText, walkDocument, type Section, type SectionKind } from "@zufe/thesis-editor/model";
import { SidebarSection } from "@/components/layout/SidebarSection";
import { TreeRow } from "@/components/ui/tree-row";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { useOverlayScrollbar } from "@/hooks/use-overlay-scrollbar";
import { useScrollMemory } from "@/hooks/use-scroll-memory";
import { useFilesStore } from "@/store/files";
import { useVisualModeStore } from "@/store/visual-mode";
import { requestThesisDialog, useThesisStore } from "./store";

const sectionNames: Record<SectionKind, string> = { "abstract-cn": "中文摘要", "abstract-en": "英文摘要", body: "正文章节", conclusion: "结论", appendix: "附录", acknowledgements: "致谢" };
const sectionOrder: SectionKind[] = ["abstract-cn", "abstract-en", "body", "conclusion", "appendix", "acknowledgements"];

async function revealThesisBlock(id?: string): Promise<void> {
  const files = useFilesStore.getState();
  if (files.activePath !== files.mainDoc) await files.openFile(files.mainDoc);
  if (useFilesStore.getState().projectId !== files.projectId) return;
  useVisualModeStore.getState().setEnabled(true);
  requestAnimationFrame(() => { if (id) useThesisStore.getState().handle?.focusBlock(id); });
}

/** Reuses Oleafly's sidebar section, tree rows, menus and persistent scroll. */
export function ThesisOutline({ collapsed: controlled, onCollapsedChange }: Readonly<{ collapsed?: boolean; onCollapsedChange?: (next: boolean) => void }>) {
  const session = useThesisStore(state => state.session);
  const selected = useThesisStore(state => state.editorState?.selectedBlockId);
  const handle = useThesisStore(state => state.handle);
  const [collapsed, setCollapsed] = useState(false);
  const [folded, setFolded] = useState<Set<string>>(() => new Set());
  const [renaming, setRenaming] = useState<Section | null>(null);
  const [name, setName] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useOverlayScrollbar(list);
  useScrollMemory({ scrollRef: list, projectId: session?.projectId ?? null, slot: "outline", ready: !!session });
  if (!session) return null;
  const project = session.project;
  const closed = controlled ?? collapsed;
  const sections = [...project.sections].sort((a, b) => sectionOrder.indexOf(a.kind) - sectionOrder.indexOf(b.kind));
  const add = (kind: SectionKind) => {
    void revealThesisBlock();
    handle?.dispatch({ type: "addSection", kind });
  };
  return <>
    <SidebarSection id="document-outline" title="论文结构" icon={<List aria-hidden className="size-3.5" />} ariaLabel="论文结构"
      count={sections.length} open={!closed} onOpenChange={open => { setCollapsed(!open); onCollapsedChange?.(!open); }}
      className={closed ? "shrink-0" : "h-full flex-1"} contentClassName="flex min-h-0 flex-1 flex-col pb-0"
      actions={<DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="size-6" aria-label="添加论文部分"><Plus className="size-3.5" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">{sectionOrder.filter(kind => kind === "body" || kind === "appendix" || !project.sections.some(section => section.kind === kind)).map(kind =>
          <DropdownMenuItem key={kind} onSelect={() => add(kind)}>{sectionNames[kind]}</DropdownMenuItem>)}
        </DropdownMenuContent>
      </DropdownMenu>}>
      <div ref={list} className="min-h-0 flex-1 overflow-y-auto pb-2">
        <TreeRow depth={0} onSelect={() => requestThesisDialog("metadata")} label={<><FileText className="mr-1 inline size-3" />封面与论文信息</>} />
        {sections.map(section => {
          const headings: { id: string; title: string; depth: number }[] = [];
          walkDocument(section.content, node => { if (node.type === "heading") headings.push({ id: String(node.attrs?.id ?? ""), title: plainText(node), depth: Number(node.attrs?.level ?? 1) }); });
          const peers = sections.filter(candidate => candidate.kind === section.kind);
          const position = peers.findIndex(candidate => candidate.id === section.id);
          const reorderable = section.kind === "body" || section.kind === "appendix";
          return <Fragment key={section.id}>
            <div draggable={reorderable} onDragStart={event => event.dataTransfer.setData("application/x-zufe-section", section.id)}
              onDragOver={event => { if (reorderable) event.preventDefault(); }} onDrop={event => {
                event.preventDefault(); const id = event.dataTransfer.getData("application/x-zufe-section");
                if (id && peers.some(peer => peer.id === id)) handle?.dispatch({ type: "moveSection", id, before: section.id });
              }}>
              <TreeRow depth={0} active={selected === section.id} expanded={headings.length ? !folded.has(section.id) : undefined}
                onToggle={() => setFolded(current => { const next = new Set(current); next.has(section.id) ? next.delete(section.id) : next.add(section.id); return next; })}
                toggleLabel={`展开或收起${section.title}`} onSelect={() => void revealThesisBlock(section.id)}
                labelClassName={section.enabled ? undefined : "opacity-50"}
                label={<>{section.title || sectionNames[section.kind]}{!section.enabled && <span className="ml-1 text-xs">（不输出）</span>}</>}
                trailing={<DropdownMenu><DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="size-6" aria-label={`设置${section.title}`}><MoreHorizontal className="size-3.5" /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={() => { setRenaming(section); setName(section.title); }}>重命名</DropdownMenuItem>
                    <DropdownMenuItem onSelect={() => handle?.dispatch({ type: "updateSection", id: section.id, patch: { enabled: !section.enabled } })}>{section.enabled ? "暂不输出此部分" : "恢复输出"}</DropdownMenuItem>
                    {reorderable && <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem disabled={position === 0} onSelect={() => handle?.dispatch({ type: "moveSection", id: section.id, before: peers[position - 1].id })}><ArrowUp className="size-3.5" />上移</DropdownMenuItem>
                      <DropdownMenuItem disabled={position === peers.length - 1} onSelect={() => handle?.dispatch({ type: "moveSection", id: peers[position + 1].id, before: section.id })}><ArrowDown className="size-3.5" />下移</DropdownMenuItem>
                    </>}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem disabled={project.sections.length === 1} onSelect={() => handle?.dispatch({ type: "deleteSection", id: section.id })}>删除此部分</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>} />
            </div>
            {!folded.has(section.id) && headings.map(heading => <TreeRow key={heading.id} depth={heading.depth} active={selected === heading.id} onSelect={() => void revealThesisBlock(heading.id)} label={heading.title || "未命名标题"} />)}
          </Fragment>;
        })}
        <TreeRow depth={0} onSelect={() => requestThesisDialog("bibliography")} label={<><BookOpenText className="mr-1 inline size-3" />参考文献</>} trailing={<span className="text-xs text-muted-foreground">{project.bibliography.length}</span>} />
      </div>
    </SidebarSection>
    <Dialog open={!!renaming} onOpenChange={open => { if (!open) setRenaming(null); }}><DialogContent><DialogTitle>重命名论文部分</DialogTitle>
      <Input value={name} onChange={event => setName(event.target.value)} aria-label="名称" />
      <DialogFooter><Button onClick={() => { if (renaming) handle?.dispatch({ type: "updateSection", id: renaming.id, patch: { title: name } }); setRenaming(null); }}>保存</Button></DialogFooter>
    </DialogContent></Dialog>
  </>;
}
