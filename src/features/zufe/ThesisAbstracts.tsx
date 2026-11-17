import { useEffect, useRef, useState } from "react";
import { Languages } from "lucide-react";
import type { Editor } from "@tiptap/core";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { closeThesisDialog, saveThesisProject, useThesisStore } from "./store";
import { registerWindowCloseGuard } from "./window-close-guard";
import { AbstractContentEditor, readAbstractContent } from "./AbstractContentEditor";

const keywords = (text: string) =>
  text
    .split(/[;；\n]/)
    .map((value) => value.trim())
    .filter(Boolean);

/** Abstracts are fixed template parts edited together with their keywords. */
export function ThesisAbstracts() {
  const session = useThesisStore((state) => state.session)!;
  const handle = useThesisStore((state) => state.handle);
  const compilation = useThesisStore(state => state.compilation);
  const sections = useRef({ cn: session.project.sections.find(section => section.kind === "abstract-cn")!, en: session.project.sections.find(section => section.kind === "abstract-en")! });
  const editors = useRef<{ cn: Editor | null; en: Editor | null }>({ cn: null, en: null });
  const composing = useRef(false);
  const [draft, setDraft] = useState(() => ({
    cn: structuredClone(sections.current.cn.content), en: structuredClone(sections.current.en.content),
    keywordsCn: session.project.info.keywordsCn.join("；"), keywordsEn: session.project.info.keywordsEn.join("; "),
  }));
  const [baseline, setBaseline] = useState(() => JSON.stringify(draft));
  const dirty = JSON.stringify(draft) !== baseline;
  const [busy, setBusy] = useState(false);
  const [pendingWrite, setPendingWrite] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [error, setError] = useState("");
  const pendingQuit = useRef<((allow: boolean) => void) | null>(null);
  const guard = useRef<() => boolean | Promise<boolean>>(() => true);
  const readDraft = () => ({ ...draft, cn: editors.current.cn ? readAbstractContent(editors.current.cn) : draft.cn, en: editors.current.en ? readAbstractContent(editors.current.en) : draft.en });
  const commitPending = () => {
    if (composing.current || Object.values(editors.current).some(editor => editor?.view.composing)) {
      setError("请先确认当前输入法候选文字，再保存或关闭摘要。");
      return false;
    }
    const pending = document.activeElement;
    if (pending instanceof HTMLElement && Object.values(editors.current).some(editor => editor && pending.closest<HTMLElement>(".zufe-popup")?.dataset.zufeEditor === editor.view.dom.dataset.zufeEditor))
      pending.dispatchEvent(new Event("zufe:commit-pending", { bubbles: true }));
    return true;
  };
  const finish = () => {
    const resolve = pendingQuit.current;
    pendingQuit.current = null;
    closeThesisDialog();
    resolve?.(true);
  };
  const cancelClose = () => {
    pendingQuit.current?.(false);
    pendingQuit.current = null;
    setConfirmClose(false);
  };
  guard.current = () => {
    if (!commitPending()) return false;
    if (!dirty && JSON.stringify(readDraft()) === baseline && !busy && !pendingWrite) return true;
    setConfirmClose(true);
    return new Promise<boolean>((resolve) => {
      pendingQuit.current = resolve;
    });
  };
  useEffect(() => {
    const unregister = registerWindowCloseGuard(() => guard.current());
    return () => {
      unregister();
      pendingQuit.current?.(false);
    };
  }, []);
  const close = () => {
    if (!busy) {
      if (!commitPending()) return;
      if (dirty || JSON.stringify(readDraft()) !== baseline || pendingWrite) setConfirmClose(true);
      else finish();
    }
  };
  async function save() {
    if (!handle || busy || !commitPending()) return;
    setBusy(true);
    setError("");
    try {
      const owner = useThesisStore.getState();
      if (owner.projectId !== session.projectId || owner.handle !== handle)
        throw new Error("论文已切换，请重新打开摘要编辑窗口。");
      const currentDraft = readDraft();
      if (dirty || JSON.stringify(currentDraft) !== baseline) {
        if (
          !handle.dispatch({
            type: "setAbstracts",
            abstractCn: currentDraft.cn,
            abstractEn: currentDraft.en,
            keywordsCn: keywords(draft.keywordsCn),
            keywordsEn: keywords(draft.keywordsEn),
          })
        )
          throw new Error("摘要未能应用，请检查内容。");
        setBaseline(JSON.stringify(currentDraft));
        setDraft(currentDraft);
        setPendingWrite(true);
      }
      await saveThesisProject(session.projectId);
      const current = useThesisStore.getState();
      if (
        current.projectId !== session.projectId ||
        current.handle !== handle ||
        current.generation !== owner.generation
      )
        return;
      setPendingWrite(false);
      finish();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        closeDisabled={busy}
        onCompositionStartCapture={() => { composing.current = true; }}
        onCompositionEndCapture={() => { composing.current = false; }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          handle?.focus();
        }}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
            event.preventDefault();
            event.stopPropagation();
            if (!event.nativeEvent.isComposing) void save();
          }
        }}
        className="flex max-h-[90dvh] max-w-3xl flex-col gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="border-b px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2 text-sm">
            <Languages className="size-4" />
            编辑摘要与关键词
          </DialogTitle>
          <DialogDescription className="text-xs">
            在这里填写中英文摘要和关键词；论文页面只展示学校模板的排版结果。
          </DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="cn" className="min-h-0 flex-1 overflow-y-auto p-5">
          <TabsList aria-label="摘要语言">
            <TabsTrigger value="cn">中文摘要</TabsTrigger>
            <TabsTrigger value="en">英文摘要</TabsTrigger>
          </TabsList>
          {(["cn", "en"] as const).map((language) => (
            <TabsContent
              key={language}
              value={language}
              forceMount
              className="mt-4 space-y-4 data-[state=inactive]:hidden"
            >
              <fieldset disabled={busy} className="space-y-4">
                <AbstractContentEditor section={sections.current[language]} project={session.project} compilation={compilation} value={draft[language]} disabled={busy} onReady={editor => {
                  editors.current[language] = editor;
                  if (editor) {
                    // Compare drafts in the schema's canonical form: mounting may add
                    // default node attributes, which are not user edits.
                    const content = readAbstractContent(editor);
                    setDraft(current => ({ ...current, [language]: content }));
                    setBaseline(current => JSON.stringify({ ...JSON.parse(current), [language]: content }));
                  }
                }} onChange={content => setDraft(current => ({ ...current, [language]: content }))} />
                <label className="grid gap-2 text-sm">
                  {language === "cn" ? "中文关键词" : "英文关键词"}
                  <Input
                    aria-label={language === "cn" ? "中文关键词" : "英文关键词"}
                    value={draft[language === "cn" ? "keywordsCn" : "keywordsEn"]}
                    onChange={(event) =>
                      setDraft((current) => ({
                        ...current,
                        [language === "cn" ? "keywordsCn" : "keywordsEn"]: event.target.value,
                      }))
                    }
                    placeholder="用分号分隔各关键词"
                  />
                </label>
              </fieldset>
            </TabsContent>
          ))}
        </Tabs>
        <DialogFooter className="items-center border-t px-5 py-3">
          <div className="min-w-0 flex-1">
            {error ? (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            ) : confirmClose ? (
              <p className="text-xs">摘要与关键词还有尚未保存的修改。</p>
            ) : null}
          </div>
          {confirmClose ? (
            <>
              <Button size="sm" variant="outline" onClick={cancelClose}>
                继续编辑
              </Button>
              {!pendingWrite && (
                <Button size="sm" variant="outline" disabled={busy} onClick={finish}>
                  放弃未保存修改
                </Button>
              )}
            </>
          ) : (
            <Button size="sm" variant="outline" disabled={busy} onClick={close}>
              取消
            </Button>
          )}
          <Button size="sm" disabled={busy} onClick={() => void save()}>
            {busy ? "正在保存…" : pendingWrite ? "重试保存" : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
