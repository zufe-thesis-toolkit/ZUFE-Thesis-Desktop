import { useEffect, useRef, useState } from "react";
import { Editor } from "@tiptap/core";
import { Bold, Italic } from "lucide-react";
import { buildExtensions, referenceDisplay, type Compilation } from "@zufe/thesis-editor";
import { buildRegistry, type NodeJSON, type Project, type Section } from "@zufe/thesis-editor/model";
import { IconBtn } from "@/components/editor/ToolbarPrimitives";

export function readAbstractContent(editor: Editor): NodeJSON {
  return { type: "doc", content: editor.getJSON().content?.[0]?.content as NodeJSON[] ?? [] };
}

/** A local draft using the same thesis schema and node views as the main editor. */
export function AbstractContentEditor({ section, project, compilation, value, disabled, onChange, onReady }: Readonly<{
  section: Section; project: Project; compilation: Compilation | null; value: NodeJSON; disabled: boolean;
  onChange: (document: NodeJSON) => void; onReady: (editor: Editor | null) => void;
}>) {
  const mount = useRef<HTMLDivElement>(null);
  const changed = useRef(onChange); changed.current = onChange;
  const ready = useRef(onReady); ready.current = onReady;
  const [editor, setEditor] = useState<Editor | null>(null);
  const [format, setFormat] = useState({ bold: false, italic: false });
  useEffect(() => {
    if (!mount.current) return;
    const registry = buildRegistry(project);
    const instance = new Editor({
      element: mount.current,
      extensions: buildExtensions([], true).map(extension => extension.name === "placeholder" ? extension.configure({ placeholder: `填写${section.title}，按回车开始新段落。` }) : extension),
      content: { type: "doc", attrs: { resources: project.resources }, content: [{ type: "thesisSection", attrs: { id: section.id, kind: section.kind, title: section.title, enabled: true }, content: value.content }] },
      enableInputRules: false,
      editorProps: { attributes: { role: "textbox", "aria-label": `${section.title}正文`, "aria-multiline": "true", "data-zufe-editor": crypto.randomUUID(), style: "min-height:16rem;padding:0.75rem;font:inherit;line-height:1.75;outline:none;" } },
      onUpdate: ({ editor: current }) => { changed.current(readAbstractContent(current)); updateBadges(current); },
      onSelectionUpdate: ({ editor: current }) => setFormat({ bold: current.isActive("bold"), italic: current.isActive("italic") }),
    });
    function updateBadges(current: Editor) {
      for (const badge of current.view.dom.querySelectorAll<HTMLElement>("[data-ref]")) {
        const target = registry.find(item => item.id === badge.dataset.ref || item.label === badge.dataset.ref);
        const display = referenceDisplay(target, compilation, project.revision);
        badge.textContent = display.text;
        badge.classList.toggle("broken-reference", display.broken);
        badge.title = target?.title ?? "引用目标已不存在";
      }
    }
    updateBadges(instance); setEditor(instance); ready.current(instance);
    return () => { ready.current(null); instance.destroy(); };
    // Each language owns one draft editor for this dialog's lifetime.
  }, []);
  useEffect(() => { editor?.setEditable(!disabled, false); }, [editor, disabled]);
  return <div className="overflow-hidden rounded-md border">
    <div className="flex h-9 items-center gap-0.5 border-b px-2" role="toolbar" aria-label={`${section.title}格式`}>
      <IconBtn title="加粗" active={format.bold} disabled={disabled} onClick={() => { editor?.chain().focus().toggleBold().run(); setFormat(current => ({ ...current, bold: !!editor?.isActive("bold") })); }}><Bold className="size-4" /></IconBtn>
      <IconBtn title="斜体" active={format.italic} disabled={disabled} onClick={() => { editor?.chain().focus().toggleItalic().run(); setFormat(current => ({ ...current, italic: !!editor?.isActive("italic") })); }}><Italic className="size-4" /></IconBtn>
    </div>
    <div className="zufe-thesis-editor zufe-abstract-editor" style={{ height: "auto", padding: 0, overflow: "visible", background: "transparent" }}><div ref={mount} /></div>
  </div>;
}
