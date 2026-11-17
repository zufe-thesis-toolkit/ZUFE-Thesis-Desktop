# 源码来源与实际复用

本项目从 Oleafly 完整桌面源码起步，当前按学校论文需求删去通用平台模块。界面组件和编辑核心直接来自已克隆的源码，固定版本如下；这些 commit 不表示上游最新版本。

| 来源 | 固定 commit | 当前用途 |
| --- | --- | --- |
| [Oleafly][oleafly] | `c7589760b1153d2ee6a5b92849a8538c1bf9790c` | 共享界面组件、工具栏布局、书本卡片、设置组件、主题样式、PDF 查看器 |
| [typst-wysiwyg][ortic] | `0464c04d70a360535703481fe0b97a21ff453708` | TipTap 块编辑、NodeView、拖动、浮动菜单、查找替换 |
| [ZUFE-Thesis-Typst][template] | `019b424a0509662f3e12fa2205864b195fb84d52` | 模板 1.0.1、校徽资源、Typst/Krilla 补丁 |
| [dbv-typst-editor][dbv] | `575c8fb100679f2b95a970223393c7269091cf63` | Frame/Span 字形映射适配与持久编译研究参考 |

## Oleafly 保留与适配

| 上游路径或组件 | 本项目路径 | 当前处理 |
| --- | --- | --- |
| `src/components/ui/` | 同名目录 | 复用 Button、Dialog/ModalShell、NavItem、Select、Tabs、Tooltip、ToolbarOverflow、Table、Calendar/DatePicker 等共享组件和交互动画；日历默认中文，Tabs 恢复上游核心实现用于资料管理和摘要语言切换（裁去横向滚动分支） |
| `src/components/library/Book.tsx` | 同名文件 | 保留书本卡片外观及动效，显示本地论文 |
| `src/components/editor/TypstToolbar.tsx` 与工具栏 primitives | 同名目录 | 保留紧凑分组和响应式溢出布局；正文移除直接创建图片、表格、公式的入口，改为“引入资源”，表格操作移到资源库 |
| `src/components/tools/ToolWorkspace.tsx`、`EquationToolView.tsx`、`EquationPreviewPanel.tsx` | `src/features/zufe/ThesisResources.tsx` | 按实际源码的列表/编辑/预览分区组织资源管理，复用现有 Dialog、按钮、下拉菜单等组件；公式预览调用学校 Typst 服务，未搬入上游通用工具状态或远程服务 |
| `src/components/layout/ImportReferenceLibraryDialog.tsx` 与共享 Table | `src/features/zufe/BibliographyManager.tsx` | 参考上游导入汇总和去重流程，保留共享表格样式；导入 BibTeX 后先预览，再跳过当前文献库已有键 |
| `packages/conversion-registry/src/table.ts`、`src/components/editor/TableImportDialog.tsx` | `src/features/zufe/resource-table-import.ts`、`ThesisResources.tsx` | 直接保留 CSV/TSV 扫描器源码，转为资源表格节点；补充未闭合引号报错和论文表格规模限制，未引入 XLSX、链接数据或通用源码插入 |
| 工具栏 primitives 与表格操作菜单 | `src/features/zufe/ResourceTableEditor.tsx` | 复用共享按钮、下拉菜单和已有 TipTap 表格命令，在资源库的原生单元格编辑区增删行列、合并和拆分 |
| 设置布局与 SettingsRow/Note/OptionCards | `src/features/zufe/ThesisSettings.tsx`、`src/components/settings/` | 保留侧栏分类和内容面板组件，缩减为外观、保存与字体、关于 |
| PDF 查看器 | `src/components/pdf/`、`packages/preview/` | 保留 PDF 页面渲染基础，由论文工作区提供预览字节、缩放和翻页 |
| 应用 UI 样式 | `src/styles/globals.css` | 保留 Oleafly 的主题变量与公共视觉规则 |
| 原生文件选择窗口 | `src-tauri/src/path_grants.rs` | 保留路径授权与打开/保存对话框，移除不相关的普通工具命令 |
| 原应用入口、工作区和状态 | `src/App.tsx`、`src/features/library/`、`src/features/workspace/`、`src/features/zufe/store.ts` | 重组为论文库、编辑工作区和独立设置，不再加载原大文件状态与平台服务 |

AI、终端、云协作、科研工具、模板下载和多引擎的实现、依赖、资源、菜单与原生命令已裁剪。当前不宣称完整 Oleafly App/设置目录字节一致，也不把已删除功能列为产品能力。模块化应用壳继续为论文功能扩展保留清晰接入点。

`vendor/oleafly/` 是保留的来源审阅快照，不是运行中的完整应用。运行路径以本表和实际 imports 为准。

## typst-wysiwyg 编辑核心

| 上游源码 | 本项目路径 | 适配 |
| --- | --- | --- |
| `src/editor.ts` | `packages/zufe-thesis-editor/src/editor.ts` | TipTap/ProseMirror 文档、共享撤销；增加论文 section、稳定 ID 和引用节点 |
| `bubble.ts`、`slash.ts`、`blockhandle.ts` | 包内同名文件 | 保留通用编辑模块；论文页面复用稳定 ID 的移动/复制/删除事务，使用字形定位的页面手柄，不挂载依赖隐藏 DOM 的浮动/斜杠菜单 |
| math/image/footnote NodeView | 包内对应 `*view.ts` | 保留节点实现和脚注交互；论文模式不注册正文中的 image/table/mathBlock/mathInline 原始输入节点，改用原子资源位置，资源公式预览注入当前项目原生服务 |
| `search.ts`、`tablesync.ts`、`highlight.ts` | 包内同名文件 | 查找替换、表格列宽同步与代码高亮 |
| 编辑区域 CSS | `packages/zufe-thesis-editor/src/style.css` | 使用论文编辑器作用域，不覆盖应用公共主题 |
| 新增论文适配 | 包内 `host.ts`、`host-types.ts`、`thesis/`、`workbench/page-surface.ts`、`page-input.ts`、`page-geometry.ts` | 结构化论文模型、Typst 生成、稳定引用、字形光标、原生输入、封面字段和宿主端口 |

当前顶部工具栏使用 Oleafly 组件布局，编辑交互使用 typst-wysiwyg 核心；二者通过 `controller.ts` 和编辑器 handle 连接。资源库分别派发 `upsertResource` / `deleteResource`，正文仅派发 `insertResource`，内容管理与放置位置共享撤销历史但职责分开。

## 模板和原生服务

模板副本位于 `resources/template/.zufe/`，保持学校版式与校徽资源，不含私有字体。`source-lock.json` 记录原文件哈希与修改列表。适配增加非打印块/封面字段 metadata，以及合并表格、单元格对齐的生成规则。

`resources/typst-patches/` 保存学校模板的固定 Typst/Krilla 补丁。`scripts/build-typst.mjs` 校验归档后构建唯一专用编译器 `zufe-typst`，源码与许可记录在 `licenses/native-compiler-sources.md`。

本项目的原生 `library.rs`、`project.rs`、`compiler.rs` 分别处理当前格式论文库、可靠保存和固定编译器。没有旧 Oleafly 项目定位、迁移或通用引擎回退。

## DBV 参考边界

已研究其 `engine/session.rs`、`worker.rs`、`world.rs`、`map.rs`、`commands.rs`、`pages.rs` 和 `typst_engine/compile.rs`。本轮原生 `resources/typst-patches/zufe-layout.rs` 适配 `map.rs` 的 Frame 遍历、字形 advance 与 span 分类；保留 DBV MIT 许可。

当前专用 CLI 在持久进程中保留 SystemWorld、字体和编译缓存。一次编译返回同一个 PagedDocument 的 SVG、字形坐标、锚点及引用查询。学校模板拆分中文/西文时通过非打印 provenance 保留源跨度；序列化器独立记录 UTF-8 字节到 ProseMirror 位置，封面通过字段身份及字符偏移排除固定标签。前端以原生 SVG 为页面基础，通过透明原生输入、独立光标与选区操作同一个语义文档；没有活动块 HTML 覆盖。新增 `page-live-text.ts` 在可确定几何的段尾编辑中复用字形轮廓或实际编译字体，提前更新 SVG，最终由原生结果校准。这是本项目的实现，不是 Notion 源码；Notion 仅作为手柄、落点和跨块拖动的行为参考。

PDF 在输入停顿后使用冻结快照单独生成，不阻塞逐字 SVG 更新。性能数字来自本仓库实测，未套用 DBV 的性能数据。

## 源码核对与许可

```sh
node scripts/sync-upstreams.mjs
node scripts/sync-upstreams.mjs --fetch
```

默认只读核对固定本地克隆、审阅快照和模板来源锁；`--fetch` 在新临时目录获取精确 commit，不覆盖当前 fork 或模板。升级上游须人工审阅并适配现有论文接口。

保留 [Oleafly NOTICE](../NOTICE)、[AGPL 许可](../LICENSE)、[上游第三方报告](../THIRD_PARTY_LICENSES.md) 和 [本项目追加声明](../THIRD_PARTY_NOTICES.md)。MIT 编辑器、模板、CSL、界面字体与原生编译器各自的原许可仍适用。旧完整依赖报告作为来源记录保留，不表示删去的依赖仍打包。

[oleafly]: https://github.com/Oleafly/Oleafly/tree/c7589760b1153d2ee6a5b92849a8538c1bf9790c
[ortic]: https://github.com/ortic/typst-wysiwyg/tree/0464c04d70a360535703481fe0b97a21ff453708
[template]: https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Typst/tree/019b424a0509662f3e12fa2205864b195fb84d52
[dbv]: https://github.com/davidbuenov/dbv-typst-editor/tree/575c8fb100679f2b95a970223393c7269091cf63
