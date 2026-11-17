import { useState } from "react";
import { ArrowDown, ArrowUp, Image as ImageIcon, Library, Sigma, Table as TableIcon } from "lucide-react";
import { buildRegistry } from "@zufe/thesis-editor/model";
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { requestThesisDialog, requestThesisResource, useThesisStore, type ThesisEditorRequest } from "./store";

const targetNames: Record<string, string> = { heading: "章节", table: "表格", image: "图片", mathBlock: "公式", codeListing: "代码" };

export function ThesisEditorDialog() {
  const request = useThesisStore(state => state.editorRequest);
  return request === "resource" ? <ResourcePicker /> : request ? <EditorDialog key={request} request={request} /> : null;
}

function EditorDialog({ request }: Readonly<{ request: Exclude<ThesisEditorRequest, "resource"> }>) {
  const handle = useThesisStore(state => state.handle);
  const project = useThesisStore(state => state.session?.project);
  const object = useThesisStore(state => state.editorState?.object);
  const search = useThesisStore(state => state.editorState?.search);
  const compilation = useThesisStore(state => state.compilation);
  const [value, setValue] = useState(request === "link" ? String(handle?.editor.getAttributes("link").href ?? "") : request === "object" ? String(object?.attrs.caption ?? "") : "");
  const [note, setNote] = useState(String(object?.attrs.note ?? ""));
  const [replacement, setReplacement] = useState("");
  const [error, setError] = useState("");
  const close = () => useThesisStore.setState({ editorRequest: null });
  const title = { link: "插入链接", object: "编辑题注", reference: "引用图、表或章节", citation: "引用文献", find: "查找与替换" }[request];
  const isReference = request === "reference" || request === "citation";
  const entries = project ? buildRegistry(project).filter(entry => entry.available && (request === "citation" ? entry.kind === "bibliography" : entry.kind !== "bibliography") && `${entry.title} ${entry.label}`.toLocaleLowerCase().includes(value.toLocaleLowerCase())) : [];
  const apply = (accepted: boolean | undefined) => { if (accepted) close(); else setError("未能应用，请回到正文选择要编辑的位置后重试。"); };
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent onCloseAutoFocus={event => { event.preventDefault(); handle?.focus(); }}>
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>{request === "object" ? "编号与引用随内容位置自动更新。" : request === "citation" ? "选择文献即可插入引用，编号自动处理。" : request === "reference" ? "引用会跟随图表、公式和章节自动更新。" : request === "find" ? "查找正文中的文字，或替换当前、全部匹配内容。" : "输入网页或文档链接。"}</DialogDescription>
      <Input autoFocus aria-label={request === "object" ? "题注" : request === "link" ? "链接地址" : "查找内容"} placeholder={isReference ? "搜索名称" : request === "object" ? "填写题注" : undefined} value={value}
        onChange={event => { setValue(event.target.value); if (request === "find") handle?.dispatch({ type: "find", query: event.target.value }); }} />
      {request === "object" && <Textarea aria-label="图注或表注" placeholder="说明或数据来源（可不填）" value={note} onChange={event => setNote(event.target.value)} />}
      {request === "find" && <>
        <div className="flex items-center gap-1 text-sm text-muted-foreground"><span className="mr-auto" role="status">{search?.count ? `第 ${search.index} 处，共 ${search.count} 处` : value ? "没有找到匹配内容" : "输入要查找的文字"}</span>
          <Button size="icon" variant="ghost" aria-label="上一个匹配" disabled={!search?.count} onClick={() => handle?.dispatch({ type: "findNext", direction: -1 })}><ArrowUp className="size-4" /></Button>
          <Button size="icon" variant="ghost" aria-label="下一个匹配" disabled={!search?.count} onClick={() => handle?.dispatch({ type: "findNext", direction: 1 })}><ArrowDown className="size-4" /></Button>
        </div>
        <Input aria-label="替换为" placeholder="替换为" value={replacement} onChange={event => setReplacement(event.target.value)} />
      </>}
      {isReference && <div className="max-h-72 overflow-y-auto rounded-md border p-1">
        {entries.map(entry => {
          const number = compilation && compilation.revision === project?.revision ? compilation.references.find(reference => reference.label === entry.label)?.number : null;
          const bibliography = entry.kind === "bibliography" ? project?.bibliography.find(item => item.id === entry.id) : undefined;
          const displayTitle = entry.kind === "bibliography" ? bibliography?.fields.title || "未填写题名的文献" : entry.title;
          const detail = bibliography ? [bibliography.fields.author, bibliography.fields.year].filter(Boolean).join(" · ") : number ?? targetNames[entry.kind];
          return <button key={entry.id} type="button" className="flex w-full flex-col rounded px-3 py-2 text-left transition-colors hover:bg-accent" onClick={() => apply(handle?.dispatch({ type: "insertReference", target: entry.id }))}>
            <span className="text-sm">{displayTitle}</span>{detail && <span className="text-xs text-muted-foreground">{detail}</span>}
          </button>;
        })}
        {!entries.length && <p className="p-3 text-sm text-muted-foreground">{request === "citation" ? "暂无文献，请先到文献库添加。" : "暂无可引用的内容。"}</p>}
      </div>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <DialogFooter>
        {request === "citation" && <Button variant="outline" onClick={() => { close(); requestThesisDialog("bibliography"); }}>管理文献库</Button>}
        {request === "link" && <Button onClick={() => apply(value.trim() ? handle?.editor.chain().extendMarkRange("link").setLink({ href: value.trim() }).run() : handle?.editor.chain().unsetLink().run())}>应用</Button>}
        {request === "object" && <Button disabled={!object} onClick={() => apply(handle?.dispatch({ type: "updateObject", id: object?.id, attrs: { caption: value, note } }))}>应用</Button>}
        {request === "find" && <>
          <Button variant="outline" disabled={!search?.count} onClick={() => handle?.dispatch({ type: "replace", replacement })}>替换</Button>
          <Button disabled={!search?.count} onClick={() => handle?.dispatch({ type: "replace", replacement, all: true })}>全部替换</Button>
        </>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}

/** Articles place an existing resource by identity; creation remains in the library. */
function ResourcePicker() {
  const handle = useThesisStore((state) => state.handle);
  const resources = useThesisStore((state) => state.session?.project.resources ?? []);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const close = () => useThesisStore.setState({ editorRequest: null });
  const visible = resources.filter((item) =>
    `${item.name} ${item.caption}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          handle?.focus();
        }}
      >
        <DialogTitle className="flex items-center gap-2">
          <Library className="size-4" />
          引入资源
        </DialogTitle>
        <DialogDescription>
          选择资源即可放入正文当前位置。资源内容和题注在资源库中统一管理。
        </DialogDescription>
        <Input
          autoFocus
          aria-label="查找可用资源"
          placeholder="查找名称或题注"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="max-h-80 overflow-auto rounded-md border p-1">
          {visible.map((resource) => {
            const Icon = { image: ImageIcon, table: TableIcon, equation: Sigma }[resource.kind];
            return (
              <button
                key={resource.id}
                type="button"
                aria-label={`引入资源：${resource.name}`}
                className="flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left transition-colors hover:bg-accent"
                onClick={() => {
                  if (handle?.dispatch({ type: "insertResource", resourceId: resource.id }))
                    close();
                  else setError("请先在正文中选择插入位置。");
                }}
              >
                <Icon className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0">
                  <span className="block truncate text-sm">{resource.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {resource.caption ||
                      { image: "图片", table: "表格", equation: "公式" }[resource.kind]}
                  </span>
                </span>
              </button>
            );
          })}
          {!visible.length && (
            <p className="p-4 text-sm text-muted-foreground">
              {resources.length
                ? "没有找到匹配资源。"
                : "资源库还是空的。先准备资源，再回到这里引入。"}
            </p>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              close();
              requestThesisResource();
            }}
          >
            管理资源库
          </Button>
          <Button variant="outline" onClick={close}>
            取消
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
