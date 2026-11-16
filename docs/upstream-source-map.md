# 实际源码来源与接入点

当前项目是 **Oleafly 完整应用的源码派生版本**。原 React 工作区、状态库、设置页、主题、动画、PDF 预览和 Rust 桌面服务直接保留；论文功能在原组件入口接入。`vendor/oleafly/` 中早期保留的局部文件是审阅快照，不是现在的运行基座。

2026-11-16 已直接读取 `.cache/upstream/` 中四份 Git 克隆的 HEAD，固定版本如下。这些版本不表示上游最新版本。

| 来源 | 固定 commit | 当前用途 |
| --- | --- | --- |
| [Oleafly/Oleafly][oleafly] | `c7589760b1153d2ee6a5b92849a8538c1bf9790c` | 完整桌面应用基座、React 组件、状态库、原生服务、工作区 packages/crates 与资源 |
| [ortic/typst-wysiwyg][ortic] | `0464c04d70a360535703481fe0b97a21ff453708` | 块编辑、节点视图、浮动菜单、拖动、查找替换等编辑器源码 |
| [davidbuenov/dbv-typst-editor][dbv] | `575c8fb100679f2b95a970223393c7269091cf63` | 进程内编译和字符映射研究参考；未移植引擎 |
| [ZUFE-Thesis-Typst][template] | `019b424a0509662f3e12fa2205864b195fb84d52` | 模板 1.0.1、资源和 Typst/Krilla 兼容补丁 |

## Oleafly：直接运行的原应用代码

下表的上游路径相对于 Oleafly 固定提交。除新增接入点外，同名路径保留在本项目中；完整复制的其他源码以 Git 差异和上游提交为准。

| 上游源码 | 本项目实际路径 | 论文接入及保留行为 |
| --- | --- | --- |
| `src/main.tsx`、`src/App.tsx` | 同名路径 | 原入口、Provider、项目库、工作区分栏、面板保留、异常边界、主题与设置挂载 |
| `src/components/layout/TopToolbar.tsx` | 同名路径 | 原顶部工具栏、视图切换与菜单；论文导出和元数据入口接专用命令 |
| `src/components/layout/Sidebar.tsx`、`SidebarSection.tsx`、`section-reorder.tsx` | 同名路径 | 原侧栏、工具轨、分组折叠、重排与尺寸记忆 |
| `src/components/layout/DocumentOutline.tsx` | 同名路径 + `src/features/zufe/ThesisOutline.tsx` | 原普通项目大纲保留；论文分支用原 SidebarSection/TreeRow/Menu 展示稳定节点、开关与多附录管理 |
| `src/components/editor/Editor.tsx` | 同名路径 | 原文件路由、标签页、面包屑、Markdown/源码编辑器；论文主文档挂载持久 ThesisHost |
| `src/components/editor/TypstToolbar.tsx` | 同名路径 + `src/features/zufe/toolbar-port.ts`、`controller.ts` | 原 JSX、图标、分组、HeadingDropdown、TableSizePicker 和 ToolbarOverflow；论文操作改派发共享文档命令 |
| `TypstLabelPicker.tsx`、`ProjectCitationPicker.tsx`、`SymbolPicker.tsx` | 原 `src/components/editor/` 同名路径 | 保留原 Popover、搜索、列表与交互；可选数据/回调端口接论文目标身份，普通项目默认逻辑不变 |
| `src/components/ui/` | 同名路径 | 直接使用原 Button、Dialog、Input、Select、Tabs、TreeRow、DropdownMenu、Tooltip 与 Radix 动画 |
| `src/components/settings/SettingsModal.tsx` 及全部 section | 同名路径 | 完整设置页和导航保留；论文格式固定项在原设置入口限制，普通项目保留原设置行为 |
| `src/lib/theme.tsx`、应用 typography/zoom、`src/styles/globals.css` | 同名路径 | 原主题、配色、应用字体、缩放、动画和 reduced-motion 规则，未替换为局部 CSS 模仿 |
| `src/store/files.ts`、`src/lib/project-paths.ts` | 同名路径 | 原打开/切换/保存/退出流程增加论文保存等待及生成路径只读判断 |
| `src/store/compile.ts` | 同名路径 | 普通引擎路线保持；论文分支接专用编译器，把固定 revision PDF 交给原预览 |
| `src/components/preview/PreviewPane.tsx`、`packages/preview/` | 同名路径 | 原 PDF 页面、搜索、缩放、布局、主题等预览组件；没有替换成简化 SVG 右栏 |
| `src-tauri/src/`、`crates/` | 同名路径 | 原桌面命令、项目管理、文件服务和其他引擎保留；新增 `src-tauri/src/zufe_thesis/` 命令命名空间 |
| `packages/`、`scripts/`、`public/`、`src-tauri/resources/` | 同名路径 | 保留原构建所需工作区包和运行资源；论文新增独立包、模板资源及编译器 sidecar |

论文相关的新宿主位于 `src/features/zufe/`，不重建应用 shell。左侧「连续编辑 / 排版页面」和论文信息控制是论文内容区的新增控件，使用原 UI 组件。完整来源复制不等于原应用每个外部服务、AI 或协作组合已经适配论文 JSON 并完成验收。

## typst-wysiwyg：编辑核心的适配

| 上游路径 | 本项目实际路径 | 调整 |
| --- | --- | --- |
| `src/editor.ts` | `packages/zufe-thesis-editor/src/editor.ts` | 保留 TipTap/ProseMirror 文档机制，统一升级到 Oleafly 使用的 TipTap 3；增加论文 section、稳定 ID 与引用节点 |
| `src/bubble.ts`、`slash.ts` | 包内同名路径 | 保留选区浮动格式菜单和斜杠菜单；生命周期与样式限定到论文实例 |
| `src/blockhandle.ts` | 包内同名路径 | 保留六点手柄、块菜单和拖动思想；支持 section 内与跨 section 移动，复制节点重映射 ID |
| `src/mathview.ts`、`mathinlineview.ts`、`footnoteview.ts`、`imageview.ts` | 包内同名路径 | 复用节点视图；输入合并到同一撤销历史，数学渲染由当前项目注入原生 renderMath |
| `src/search.ts`、`tablesync.ts`、`highlight.ts` | 包内同名路径 | 保留查找替换、列宽同步与代码高亮 |
| `src/styles.css` 的编辑区域规则 | `packages/zufe-thesis-editor/src/style.css` | 提取节点/编辑器样式，以 `.zufe-thesis-editor` / `.zufe-popup` 限定；不覆盖原应用主题 |
| 原 Typst 渲染入口 | `packages/zufe-thesis-editor/src/typst.ts` | 改为每个实例注入 `zufe_native_fragment`，避免项目间共享全局路径 |
| 无对应上游文件 | 包内 `host.ts`、`host-types.ts`、`thesis/`、`workbench/projection.ts` | 论文宿主、可移植 JSON、语义块、生成器、稳定引用与安全投影 |

原 Ribbon 曾提取到早期宿主；其保留源码属于历史实现，当前应用顶部运行 **Oleafly 的真实 TypstToolbar**。同样，包内保留的导入器、通用生成器或浏览器分页文件，不能据此认定正式论文编译正在使用它们。论文输出由 `thesis/serialize.ts` 和专用原生 CLI 完成。

## 模板与编译器

| 上游路径 | 本项目路径 | 适配 |
| --- | --- | --- |
| `.zufe/lib.typ`、`.zufe/src/` 和校徽资源 | `resources/template/.zufe/` | 固定模板副本；未复制私有字体或开发环境 |
| `.zufe/src/structure.typ`、`styles/prose.typ`、`pages/bachelor.typ`、`pages/graduate.typ` | 同名模板副本 | 接受不打印的块标记与封面字段锚点，保留原排版算法 |
| 无对应上游文件 | `.zufe/desktop.typ`、`.zufe/src/editor-mapping.typ` | 块与字段 metadata；合并表格、单元格对齐与三线表兼容适配 |
| `.docker/patches/typst.patch`、`krilla.patch` | `resources/typst-patches/` | 固定上游补丁；构建脚本校验源码归档后应用 |
| Typst / Krilla 固定源码 | `scripts/build-typst.mjs`、`licenses/native-compiler-sources.md` | 专用 `zufe-typst` 与原应用 `typst` 并存；保存版本、哈希和许可说明 |

[source-lock.json](../resources/template/source-lock.json) 记录模板源文件哈希与适配变更。`scripts/verify-template.mjs` 比较定位开关下的 SVG、格式/匿名组合、合并表格和普通表格兼容性。验证用的 `.cache/fonts/` 被忽略，不参与源码同步或分发。

## DBV：已阅读的引擎与当前差异

已直接阅读固定提交中的以下源码：

- `src-tauri/src/typst_engine/compile.rs`：优先尝试进程内引擎，失败后使用 classic CLI 备用路线。
- `src-tauri/src/engine/session.rs`：EngineWorld、generation、Latest 文档和映射生命周期。
- `src-tauri/src/engine/worker.rs`：专用线程运行 `typst::compile::<PagedDocument>`，单个待执行槽保留最新请求，维护 comemo 缓存。
- `src-tauri/src/engine/world.rs`：持久 World、内存未保存内容覆盖、Source 和字体缓存。
- `src-tauri/src/engine/map.rs`：遍历 Frame、Glyph、Span 与标签，按实际绘制区域做双向映射，跨接口转换 UTF-8/UTF-16 偏移。
- `src-tauri/src/engine/commands.rs`、`pages.rs`：带 generation 检查的 locate/reveal 和按需单页 SVG。

| 能力 | DBV 进程内路径 | 本项目当前论文路径 |
| --- | --- | --- |
| 编译状态 | 持久 World 与内存 PagedDocument | 冻结临时项目 + 专用 CLI 子进程 |
| 未保存内容 | 内存 overrides 和可复用 Source | JSON snapshot 序列化生成文件 |
| 定位 | Glyph/Span 的字符范围与实际绘制位置 | 稳定块/字段 ID、start/end、页码与坐标 |
| 页面与映射 | 同一内存文档生成 | 同一冻结快照分别执行 SVG、PDF 和 metadata 查询 |
| 页面传输 | 几何信息与按需单页 SVG | 整篇 SVG；原 PDF Viewer 接整份 PDF |
| 缓存 | 持久 World / comemo | 无持久 Typst 增量缓存；队列和 revision 过滤陈旧结果 |

因此当前实现不等同于 DBV 的字符级 WYSIWYG。活动块 HTML 编辑层与 Typst 的跨页、逐字断行仍存在差异。该参考没有被复制为本项目引擎，也没有把上游性能数据当作本项目测量结果。

## 核对与更新

```sh
node scripts/sync-upstreams.mjs
node scripts/sync-upstreams.mjs --only Oleafly --json
node scripts/sync-upstreams.mjs --fetch
```

默认脚本只读核对固定 Git 克隆、历史 Oleafly 快照及模板来源锁。`--fetch` 在新系统临时目录取得精确 commit，不覆盖当前 fork、`.cache/upstream/`、模板或历史快照，也不提交或推送。

完整 Oleafly fork 的更新必须审阅新旧源码差异，再迁移 `src/features/zufe` 的接入点和专用编辑包。脚本不会自动对整个 fork 执行升级或宣称逐字节保持上游；当前适配差异由 Git 审阅。

原 [NOTICE](../NOTICE)、[LICENSE](../LICENSE)、[THIRD_PARTY_LICENSES.md](../THIRD_PARTY_LICENSES.md) 和新增 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) 均保留。模板、Typst、Krilla、MIT 编辑器和界面字体的相关许可位于 `licenses/` 和模板许可目录；实际安装包是否包含新增声明需要在打包后核对。

[oleafly]: https://github.com/Oleafly/Oleafly/tree/c7589760b1153d2ee6a5b92849a8538c1bf9790c
[ortic]: https://github.com/ortic/typst-wysiwyg/tree/0464c04d70a360535703481fe0b97a21ff453708
[dbv]: https://github.com/davidbuenov/dbv-typst-editor/tree/575c8fb100679f2b95a970223393c7269091cf63
[template]: https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Typst/tree/019b424a0509662f3e12fa2205864b195fb84d52
