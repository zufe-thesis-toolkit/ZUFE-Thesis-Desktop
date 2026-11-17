import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  BookOpenText,
  Image as ImageIcon,
  Library,
  Plus,
  Search,
  Sigma,
  Table as TableIcon,
  Trash2,
  Upload,
} from "lucide-react";
import {
  createResource,
  resourceUsages,
  validateResource,
  serializeBibTeX,
  type ThesisResource,
} from "@zufe/thesis-editor/model";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { closeThesisDialog, saveThesisProject, useThesisStore } from "./store";
import { ResourceTableEditor } from "./ResourceTableEditor";
import { importResourceTable } from "./resource-table-import";
import { registerWindowCloseGuard } from "./window-close-guard";
import { BibliographyManager } from "./BibliographyManager";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";

export const RESOURCE_LABELS = { image: "图片", table: "表格", equation: "公式" } as const;
export const RESOURCE_ICONS = { image: ImageIcon, table: TableIcon, equation: Sigma };
const imageExtensions = /\.(png|jpe?g|svg|webp)$/i;

function readImage(file: File): Promise<string> {
  if (!imageExtensions.test(file.name))
    return Promise.reject(new Error("请选择 PNG、JPEG、SVG 或 WebP 图片。"));
  if (file.size > 30 * 1024 * 1024)
    return Promise.reject(new Error("图片超过 30 MB，请先压缩图片。"));
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("无法读取这张图片，请重新选择。"));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
}

/** Oleafly library rows and tool workspace panes, scoped to this paper's resources. */
export function ThesisResources() {
  const session = useThesisStore((state) => state.session)!;
  const dialog = useThesisStore(state => state.dialog);
  const [tab, setTab] = useState(dialog === "bibliography" ? "bibliography" : "resources");
  const [entries, setEntries] = useState(() => structuredClone(session.project.bibliography));
  const [savedEntries, setSavedEntries] = useState(() => JSON.stringify(session.project.bibliography));
  const bibliographyDirty = JSON.stringify(entries) !== savedEntries;
  const requested = useThesisStore((state) => state.resourceSelectionId);
  const handle = useThesisStore((state) => state.handle);
  const [resources, setResources] = useState(() => structuredClone(session.project.resources));
  const [selected, setSelected] = useState(requested ?? resources[0]?.id ?? "");
  const [query, setQuery] = useState("");
  const [assets, setAssets] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [closing, setClosing] = useState(false);
  const [savedNotice, setSavedNotice] = useState("");
  const [pendingWrite, setPendingWrite] = useState(false);
  const windowClose = useRef<{
    promise: Promise<boolean>;
    resolve: (allow: boolean) => void;
  } | null>(null);
  const closeGuard = useRef<() => boolean | Promise<boolean>>(() => true);
  const resource = resources.find((item) => item.id === selected);
  const dirty = resources.filter(
    (item) =>
      JSON.stringify(item) !==
      JSON.stringify(session.project.resources.find((saved) => saved.id === item.id)),
  );
  const currentDirty = !!resource && dirty.some((item) => item.id === resource.id);
  const usages = resource ? resourceUsages(session.project, resource.id) : [];
  const imagePath = String(resource?.content.attrs?.path ?? "");
  const imageBytes = assets[imagePath] ?? session.project.assets[imagePath];
  const imageMime = /\.svg$/i.test(imagePath)
    ? "image/svg+xml"
    : /\.webp$/i.test(imagePath)
      ? "image/webp"
      : /\.jpe?g$/i.test(imagePath)
        ? "image/jpeg"
        : "image/png";
  const imageSource = imageBytes
    ? `data:${imageMime};base64,${imageBytes}`
    : String(resource?.content.attrs?.src ?? "");
  const visible = resources.filter((item) =>
    `${item.name} ${item.caption}`.toLocaleLowerCase().includes(query.toLocaleLowerCase()),
  );
  const imageInput = useRef<HTMLInputElement>(null);
  const tableInput = useRef<HTMLInputElement>(null);
  const [tableImports, setTableImports] = useState<Record<string, number>>({});
  const patch = (change: Partial<ThesisResource>) => {
    setResources((items) =>
      items.map((item) => (item.id === selected ? { ...item, ...change } : item)),
    );
    setError("");
    setSavedNotice("");
  };
  const finishClose = () => {
    const pending = windowClose.current;
    windowClose.current = null;
    closeThesisDialog();
    pending?.resolve(true);
  };
  const continueEditing = () => {
    windowClose.current?.resolve(false);
    windowClose.current = null;
    setClosing(false);
  };
  closeGuard.current = () => {
    if (!busy && !dirty.length && !bibliographyDirty && !pendingWrite) return true;
    if (windowClose.current) return windowClose.current.promise;
    let resolve!: (allow: boolean) => void;
    const promise = new Promise<boolean>((accept) => {
      resolve = accept;
    });
    windowClose.current = { promise, resolve };
    setClosing(true);
    return promise;
  };
  useEffect(() => {
    const unregister = registerWindowCloseGuard(() => closeGuard.current());
    return () => {
      unregister();
      windowClose.current?.resolve(false);
      windowClose.current = null;
    };
  }, []);
  useEffect(() => {
    // A quit request can arrive during a file read or an already-running save.
    // Once that finishes cleanly, no extra confirmation is needed.
    if (closing && windowClose.current && !busy && !dirty.length && !bibliographyDirty && !pendingWrite) finishClose();
  }, [closing, busy, dirty.length, bibliographyDirty, pendingWrite]);
  const close = () => {
    if (busy) return;
    if (dirty.length || bibliographyDirty || pendingWrite) setClosing(true);
    else finishClose();
  };
  const add = (kind: ThesisResource["kind"]) => {
    const item = createResource(kind);
    setResources((items) => [...items, item]);
    setSelected(item.id);
    setQuery("");
    setError("");
    setSavedNotice("");
  };
  async function save(items: ThesisResource[], leave = false, withBibliography = tab === "bibliography") {
    if (busy || !handle) return;
    setBusy(true);
    setError("");
    try {
      const state = useThesisStore.getState();
      if (state.projectId !== session.projectId || state.handle !== handle)
        throw new Error("论文已切换，请重新打开资源库。");
      if (withBibliography) serializeBibTeX(entries);
      for (const item of items) {
        validateResource(item);
        if (item.kind === "equation")
          await invoke<string>("zufe_native_fragment", {
            source: `$ ${item.content.attrs?.src} $`,
            projectId: session.projectId,
          });
      }
      if (
        useThesisStore.getState().handle !== handle ||
        useThesisStore.getState().projectId !== session.projectId
      )
        throw new Error("论文已切换，请重新打开资源库。");
      for (const item of items) {
        const path = item.kind === "image" ? String(item.content.attrs?.path ?? "") : "";
        const imageAssets = assets[path] ? { [path]: assets[path] } : undefined;
        if (!handle.dispatch({ type: "upsertResource", resource: item, assets: imageAssets }))
          throw new Error(`资源“${item.name || "未命名"}”未能保存，请检查内容。`);
        setPendingWrite(true);
      }
      if (withBibliography && bibliographyDirty) {
        if (!handle.dispatch({ type: "setBibliography", entries })) throw new Error("文献库未能应用，请检查文献信息。");
        setSavedEntries(JSON.stringify(entries));
        setPendingWrite(true);
      }
      const saved = items.length ? handle.getProject().resources : session.project.resources;
      setAssets((current) => {
        const remaining = { ...current };
        for (const item of items) delete remaining[String(item.content.attrs?.path ?? "")];
        return remaining;
      });
      setResources((current) =>
        current.map((item) =>
          items.some((change) => change.id === item.id)
            ? structuredClone(saved.find((value) => value.id === item.id) ?? item)
            : item,
        ),
      );
      await saveThesisProject(session.projectId);
      if (
        useThesisStore.getState().handle !== handle ||
        useThesisStore.getState().projectId !== session.projectId
      )
        return;
      setPendingWrite(false);
      setSavedNotice(
        withBibliography && !items.length ? "文献库已保存。" : items.length === 1 ? "资源已保存，正文中的使用位置会同步更新。" : "资源与文献已保存。",
      );
      if (leave) finishClose();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!resource || !handle || usages.length || busy) return;
    setError("");
    setBusy(true);
    try {
      const state = useThesisStore.getState();
      if (state.projectId !== session.projectId || state.handle !== handle)
        throw new Error("论文已切换，请重新打开资源库。");
      const persisted = session.project.resources.some((item) => item.id === resource.id);
      if (persisted) {
        if (!handle.dispatch({ type: "deleteResource", id: resource.id }))
          throw new Error("该资源仍在正文中使用，请先移除正文中的使用位置。");
        setPendingWrite(true);
      }
      // The model changes before disk persistence. Keep the draft list consistent
      // even if saving fails, so retry cannot accidentally recreate this resource.
      const next = resources.filter((item) => item.id !== resource.id);
      setResources(next);
      setAssets((current) => {
        const remaining = { ...current };
        delete remaining[String(resource.content.attrs?.path ?? "")];
        return remaining;
      });
      setSelected(next[0]?.id ?? "");
      setSavedNotice("");
      if (persisted) {
        await saveThesisProject(session.projectId);
        if (
          useThesisStore.getState().handle === handle &&
          useThesisStore.getState().projectId === session.projectId
        )
          setPendingWrite(false);
      }
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError("");
    try { await action(); } catch (cause) { setError(String(cause)); } finally { setBusy(false); }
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
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          handle?.focus();
        }}
        onKeyDown={(event) => {
          if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
            event.preventDefault();
            event.stopPropagation();
            void save(tab === "resources" && resource && currentDirty ? [resource] : []);
          }
        }}
        className="flex h-[min(48rem,90dvh)] max-w-5xl flex-col gap-0 overflow-hidden p-0"
      >
        <DialogHeader className="shrink-0 border-b px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2 text-sm">
            <Library className="size-4" />
            资源与文献
          </DialogTitle>
          <DialogDescription className="text-xs">
            {tab === "resources" ? "在这里准备图片、表格和公式；保存后，从正文工具栏“引入资源”选择使用。" : "在这里录入或导入文献；保存后，从正文工具栏引用文献。"}
          </DialogDescription>
        </DialogHeader>
        <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
          <div className="shrink-0 border-b px-5 py-2"><TabsList aria-label="资料管理类别"><TabsTrigger value="resources" disabled={busy}><Library className="mr-1.5 size-4" />资源库</TabsTrigger><TabsTrigger value="bibliography" disabled={busy}><BookOpenText className="mr-1.5 size-4" />文献库</TabsTrigger></TabsList></div>
          <TabsContent value="resources" forceMount className="grid min-h-0 flex-1 grid-cols-[minmax(11rem,26%)_minmax(0,1fr)] overflow-hidden data-[state=inactive]:hidden">
          <aside className="flex min-h-0 flex-col border-r bg-muted/20" aria-label="资源列表">
            <div className="flex items-center justify-between border-b px-3 py-2.5">
              <span className="text-xs text-muted-foreground">{resources.length} 个资源</span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button size="sm" variant="outline" disabled={busy}>
                    <Plus className="size-3.5" />
                    新建资源
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {(["image", "table", "equation"] as const).map((kind) => {
                    const Icon = RESOURCE_ICONS[kind];
                    return (
                      <DropdownMenuItem key={kind} onSelect={() => add(kind)}>
                        <Icon className="size-4" />
                        {`新建${RESOURCE_LABELS[kind]}`}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            <div className="relative p-3">
              <Search className="pointer-events-none absolute left-5 top-5 size-3.5 text-muted-foreground" />
              <Input
                aria-label="查找资源"
                className="h-8 pl-7"
                placeholder="查找资源"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            <div className="min-h-0 flex-1 overflow-auto px-2 pb-3">
              {visible.map((item) => {
                const Icon = RESOURCE_ICONS[item.kind];
                return (
                  <button
                    type="button"
                    key={item.id}
                    aria-label={`编辑资源：${item.name || `未命名${RESOURCE_LABELS[item.kind]}`}`}
                    aria-pressed={selected === item.id}
                    disabled={busy}
                    onClick={() => {
                      setSelected(item.id);
                      setError("");
                      setSavedNotice("");
                    }}
                    className={`mb-1 flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-accent ${selected === item.id ? "bg-accent text-accent-foreground" : "text-muted-foreground"}`}
                  >
                    <Icon className="size-4 shrink-0" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">
                        {item.name || `未命名${RESOURCE_LABELS[item.kind]}`}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {item.caption || RESOURCE_LABELS[item.kind]}
                      </span>
                    </span>
                    {dirty.some((entry) => entry.id === item.id) && (
                      <span
                        title="尚未保存"
                        className="size-1.5 shrink-0 rounded-full bg-primary"
                      />
                    )}
                  </button>
                );
              })}
              {!visible.length && (
                <p className="p-3 text-xs text-muted-foreground">
                  {resources.length ? "没有找到匹配资源。" : "从上方新建第一个资源。"}
                </p>
              )}
            </div>
          </aside>
          <section className="flex min-h-0 flex-col" aria-label="资源编辑">
            {!resource ? (
              <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center text-muted-foreground">
                <Library className="size-10 opacity-40" />
                <p className="text-sm">先准备资源，再引入正文</p>
                <p className="max-w-sm text-xs">
                  同一个资源可以在正文中多次使用，修改后所有使用位置同步更新。
                </p>
              </div>
            ) : (
              <>
                <div className="flex min-h-12 shrink-0 items-center justify-between border-b px-4 py-2.5">
                  <h2 className="text-sm font-medium">{RESOURCE_LABELS[resource.kind]}信息</h2>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || !!usages.length}
                    title={usages.length ? "请先移除正文中的使用位置" : undefined}
                    aria-label="删除资源"
                    onClick={() => void remove()}
                  >
                    <Trash2 className="size-3.5" />
                    删除
                  </Button>
                </div>
                <fieldset disabled={busy} className="min-h-0 flex-1 space-y-4 overflow-auto p-4">
                  <label className="grid gap-1.5 text-xs">
                    资源名称
                    <Input
                      aria-label="资源名称"
                      placeholder={`给这份${RESOURCE_LABELS[resource.kind]}起一个名称`}
                      value={resource.name}
                      onChange={(event) => patch({ name: event.target.value })}
                    />
                  </label>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="grid gap-1.5 text-xs">
                      {resource.kind === "equation" ? "资源库说明（可选）" : "题注"}
                      <Input
                        aria-label="资源题注"
                        placeholder="无需填写编号"
                        value={resource.caption}
                        onChange={(event) => patch({ caption: event.target.value })}
                      />
                    </label>
                    <label className="grid gap-1.5 text-xs">
                      {resource.kind === "table"
                        ? "表注或数据来源"
                        : resource.kind === "image"
                          ? "图注或数据来源"
                          : "资源库备注"}
                      <Input
                        aria-label="资源备注"
                        placeholder="可不填"
                        value={resource.note}
                        onChange={(event) => patch({ note: event.target.value })}
                      />
                    </label>
                  </div>
                  {resource.kind === "image" && (
                    <>
                      <input
                        ref={imageInput}
                        type="file"
                        accept="image/png,image/jpeg,image/svg+xml,image/webp"
                        className="hidden"
                        aria-label="导入资源图片"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (!file) return;
                          setBusy(true);
                          setError("");
                          void readImage(file)
                            .then((src) => {
                              const extension = imageExtensions.exec(file.name)![1].toLowerCase();
                              const path = `assets/${crypto.randomUUID()}.${extension}`;
                              setAssets((values) => {
                                const next = { ...values, [path]: src.slice(src.indexOf(",") + 1) };
                                delete next[String(resource.content.attrs?.path ?? "")];
                                return next;
                              });
                              patch({
                                name: resource.name || file.name.replace(/\.[^.]+$/, ""),
                                content: {
                                  type: "image",
                                  attrs: {
                                    ...resource.content.attrs,
                                    src,
                                    path,
                                    width: resource.content.attrs?.width ?? 75,
                                  },
                                },
                              });
                            })
                            .catch((cause) => setError(String(cause)))
                            .finally(() => setBusy(false));
                        }}
                      />
                      <div className="flex items-center gap-3">
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={busy}
                          onClick={() => imageInput.current?.click()}
                        >
                          <Upload className="size-3.5" />
                          {resource.content.attrs?.path ? "替换图片" : "选择图片"}
                        </Button>
                        <label className="ml-auto flex items-center gap-2 text-xs">
                          正文宽度
                          <Input
                            className="h-8 w-20"
                            aria-label="图片宽度百分比"
                            type="number"
                            min={10}
                            max={100}
                            value={Number(resource.content.attrs?.width ?? 75)}
                            onChange={(event) =>
                              patch({
                                content: {
                                  ...resource.content,
                                  attrs: {
                                    ...resource.content.attrs,
                                    width: Number(event.target.value),
                                  },
                                },
                              })
                            }
                          />
                          %
                        </label>
                      </div>
                      <div className="flex min-h-48 items-center justify-center rounded-xl bg-muted/30 p-6">
                        {imageSource ? (
                          <img
                            src={imageSource}
                            alt={resource.caption || resource.name}
                            className="max-h-72 max-w-full object-contain"
                          />
                        ) : (
                          <p className="text-xs text-muted-foreground">选择图片后在这里预览</p>
                        )}
                      </div>
                    </>
                  )}
                  {resource.kind === "table" && (
                    <>
                      <input
                        ref={tableInput}
                        type="file"
                        accept=".csv,.tsv"
                        aria-label="导入资源表格"
                        className="hidden"
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = "";
                          if (!file) return;
                          if (file.size > 2 * 1024 * 1024) {
                            setError("表格超过 2 MB，请先缩小需要导入的范围。");
                            return;
                          }
                          setBusy(true);
                          setError("");
                          void file
                            .text()
                            .then((text) => {
                              const content = importResourceTable(text);
                              patch({
                                content,
                                name: resource.name || file.name.replace(/\.[^.]+$/, ""),
                              });
                              setTableImports((versions) => ({
                                ...versions,
                                [resource.id]: (versions[resource.id] ?? 0) + 1,
                              }));
                            })
                            .catch((cause) => setError(String(cause)))
                            .finally(() => setBusy(false));
                        }}
                      />
                      <div className="flex items-center justify-between gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => tableInput.current?.click()}
                        >
                          <Upload className="size-3.5" />
                          导入 CSV / TSV
                        </Button>
                        <span className="text-xs text-muted-foreground">
                          导入会替换当前表格内容，保存前可继续修改
                        </span>
                      </div>
                      <ResourceTableEditor
                        key={`${resource.id}:${tableImports[resource.id] ?? 0}`}
                        value={resource.content}
                        onChange={(content) => patch({ content })}
                        disabled={busy}
                      />
                    </>
                  )}
                  {resource.kind === "equation" && (
                    <EquationResourceEditor
                      key={resource.id}
                      projectId={session.projectId}
                      source={String(resource.content.attrs?.src ?? "")}
                      onChange={(src) =>
                        patch({
                          content: { type: "mathBlock", attrs: { ...resource.content.attrs, src } },
                        })
                      }
                    />
                  )}
                  <div className="border-t pt-3 text-xs text-muted-foreground">
                    {usages.length ? (
                      <>
                        <p>已在正文中使用 {usages.length} 次，修改会同步到这些位置：</p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {usages.map((usage) => (
                            <span key={usage.blockId} className="rounded bg-muted px-2 py-1">
                              {usage.sectionTitle}
                            </span>
                          ))}
                        </div>
                      </>
                    ) : (
                      "尚未引入正文。保存资源后，回到文章中选择插入位置。"
                    )}
                  </div>
                </fieldset>
              </>
            )}
          </section>
          </TabsContent>
          <TabsContent value="bibliography" forceMount className="min-h-0 flex-1 overflow-y-auto p-5 data-[state=inactive]:hidden"><fieldset disabled={busy}><BibliographyManager projectId={session.projectId} entries={entries} onChange={setEntries} busy={busy} run={run} /></fieldset></TabsContent>
        </Tabs>
        <DialogFooter className="shrink-0 items-center border-t px-5 py-3">
          <div className="min-w-0 flex-1">
            {error ? (
              <p role="alert" className="text-xs text-destructive">
                {error}
              </p>
            ) : closing ? (
              <p className="text-xs">
                {pendingWrite
                  ? "论文尚未成功写入磁盘，请重试保存。"
                  : bibliographyDirty ? "资源与文献还有尚未保存的修改。" : `还有 ${dirty.length} 个资源尚未保存。`}
              </p>
            ) : (
              <p role="status" className="text-xs text-muted-foreground">
                {savedNotice || ((currentDirty || bibliographyDirty) ? "修改尚未保存" : tab === "bibliography" ? "文献引用编号由论文模板自动处理" : "资源编号由论文模板自动处理")}
              </p>
            )}
          </div>
          {closing ? (
            <>
              <Button size="sm" variant="outline" onClick={continueEditing}>
                继续编辑
              </Button>
              {!pendingWrite && (
                <Button size="sm" variant="outline" disabled={busy} onClick={finishClose}>
                  放弃未保存修改
                </Button>
              )}
              <Button size="sm" disabled={busy} onClick={() => void save(dirty, true, true)}>
                {pendingWrite ? "重试保存并关闭" : "保存并关闭"}
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant="outline" disabled={busy} onClick={close}>
                完成
              </Button>
              {(tab === "bibliography" || resource || pendingWrite) && (
                <Button
                  size="sm"
                  disabled={busy || (!(tab === "bibliography" ? bibliographyDirty : currentDirty) && !pendingWrite)}
                  onClick={() => void save(tab === "resources" && resource && currentDirty ? [resource] : [])}
                >
                  {busy ? "正在处理…" : pendingWrite ? "重试保存" : tab === "bibliography" ? "保存" : "保存资源"}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Source/preview treatment follows Oleafly EquationPreviewPanel; Typst is the sole renderer. */
function EquationResourceEditor({
  projectId,
  source,
  onChange,
}: Readonly<{ projectId: string; source: string; onChange: (source: string) => void }>) {
  const [preview, setPreview] = useState<{ source: string; svg?: string; error?: string }>({
    source: "",
  });
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      if (!source.trim()) {
        setPreview({ source, error: "请填写公式内容。" });
        return;
      }
      void invoke<string>("zufe_native_fragment", { source: `$ ${source} $`, projectId })
        .then((svg) => {
          if (active) setPreview({ source, svg });
        })
        .catch((cause) => {
          if (active) setPreview({ source, error: String(cause) });
        });
    }, 180);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [source, projectId]);
  return (
    <div className="overflow-hidden rounded-md border">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2">
        <span className="text-xs font-medium">公式内容</span>
        <div className="flex gap-1">
          {[
            ["分式", "frac(a, b)"],
            ["求和", "sum_(i=1)^n x_i"],
            ["矩阵", "mat(a, b; c, d)"],
          ].map(([label, value]) => (
            <Button
              key={label}
              size="xs"
              variant="ghost"
              onClick={() => onChange(source ? `${source} ${value}` : value)}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
      <Textarea
        aria-label="公式内容"
        value={source}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-24 rounded-none border-0 font-mono text-sm shadow-none"
        placeholder="例如：x^2 + y^2 = z^2"
      />
      <div className="border-t px-3 py-2 text-xs text-muted-foreground">
        使用 Typst 公式写法，右上方可插入常用结构；不需要输入两侧的 $。
      </div>
      <div
        className="relative m-3 flex min-h-28 items-center justify-center overflow-auto rounded-xl bg-muted/30 p-6"
        aria-label="公式预览"
      >
        {preview.source !== source ? (
          <p role="status" className="text-xs text-muted-foreground">
            正在排版…
          </p>
        ) : preview.error ? (
          <p role="alert" className="break-words text-xs text-destructive">
            {preview.error}
          </p>
        ) : preview.svg ? (
          <img
            alt="公式预览"
            src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview.svg)}`}
            className="max-w-full"
          />
        ) : null}
      </div>
    </div>
  );
}
