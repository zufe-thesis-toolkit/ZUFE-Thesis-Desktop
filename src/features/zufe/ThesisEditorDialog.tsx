import { useState } from "react";
import { buildRegistry } from "@zufe/thesis-editor/model";
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { requestThesisDialog, useThesisStore, type ThesisEditorRequest } from "./store";

export function ThesisEditorDialog() {
  const request = useThesisStore(state => state.editorRequest);
  return request ? <EditorDialog key={request} request={request} /> : null;
}

function EditorDialog({ request }: Readonly<{ request: ThesisEditorRequest }>) {
  const handle = useThesisStore(state => state.handle);
  const project = useThesisStore(state => state.session?.project);
  const object = useThesisStore(state => state.editorState?.object);
  const [value, setValue] = useState(request === "link" ? String(handle?.editor.getAttributes("link").href ?? "") : request === "object" ? String(object?.attrs.caption ?? "") : "");
  const [note, setNote] = useState(String(object?.attrs.note ?? ""));
  const [replacement, setReplacement] = useState("");
  const close = () => useThesisStore.setState({ editorRequest: null });
  const title = { link: "插入链接", object: "图表与公式属性", reference: "插入引用", find: "查找与替换" }[request];
  const entries = project ? buildRegistry(project).filter(entry => entry.available && `${entry.title} ${entry.label}`.toLocaleLowerCase().includes(value.toLocaleLowerCase())) : [];
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent onCloseAutoFocus={event => { event.preventDefault(); handle?.editor.commands.focus(); }}>
      <DialogTitle>{title}</DialogTitle>
      <DialogDescription>{request === "object" ? "编号与引用由模板自动更新。" : "编辑当前论文内容。"}</DialogDescription>
      <Input autoFocus aria-label={request === "object" ? "题注" : request === "link" ? "链接地址" : "查找内容"} value={value}
        onChange={event => { setValue(event.target.value); if (request === "find") handle?.dispatch({ type: "find", query: event.target.value }); }} />
      {request === "object" && <Textarea aria-label="图注或表注" value={note} onChange={event => setNote(event.target.value)} />}
      {request === "find" && <Input aria-label="替换为" value={replacement} onChange={event => setReplacement(event.target.value)} />}
      {request === "reference" && <div className="max-h-72 overflow-y-auto rounded-md border p-1">
        {entries.map(entry => <button key={entry.id} type="button" className="flex w-full flex-col rounded px-3 py-2 text-left hover:bg-accent" onClick={() => { handle?.dispatch({ type: "insertReference", target: entry.id }); close(); }}>
          <span className="text-sm">{entry.title}</span><span className="text-xs text-muted-foreground">{entry.kind === "bibliography" ? entry.label : ({ heading: "章节", table: "表格", image: "图片", mathBlock: "公式", codeListing: "代码" }[entry.kind])}</span>
        </button>)}
        {!entries.length && <p className="p-3 text-sm text-muted-foreground">暂无可引用的内容。</p>}
      </div>}
      <DialogFooter>
        {request === "reference" && <Button variant="outline" onClick={() => { close(); requestThesisDialog("bibliography"); }}>管理参考文献</Button>}
        {request === "link" && <Button onClick={() => { if (value.trim()) handle?.editor.chain().focus().extendMarkRange("link").setLink({ href: value.trim() }).run(); else handle?.editor.chain().focus().unsetLink().run(); close(); }}>应用</Button>}
        {request === "object" && <Button disabled={!object} onClick={() => { handle?.dispatch({ type: "updateObject", id: object?.id, attrs: { caption: value, note } }); close(); }}>应用</Button>}
        {request === "find" && <>
          <Button variant="outline" onClick={() => handle?.dispatch({ type: "replace", replacement })}>替换</Button>
          <Button onClick={() => handle?.dispatch({ type: "replace", replacement, all: true })}>全部替换</Button>
        </>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
