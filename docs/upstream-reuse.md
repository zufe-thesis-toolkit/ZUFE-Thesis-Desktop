# 上游源码复用与维护

本项目实际复用 typst-wysiwyg 的编辑器与工具控件、移植 Oleafly 的工作区展示层，并以 ZUFE 模板进行论文排版。DBV 的原生编译架构已经阅读对照，但没有移植其进程内编译引擎或字符级映射；不能将当前块定位描述为同等实现。

## 固定来源

2026-11-16 直接检查 `.cache/upstream/` 四个 Git 克隆的 `HEAD`、`origin` 与工作区状态，结果如下。这里记录的是固定源码版本，不代表各项目最新版本。

| 项目 | 实际 HEAD | 使用方式 | 保留许可 |
| --- | --- | --- | --- |
| [ortic/typst-wysiwyg][ortic] | `0464c04d70a360535703481fe0b97a21ff453708` | 编辑器源码基础，Ribbon 与交互控件直接提取、适配 | [MIT](../licenses/typst-wysiwyg-MIT.txt) |
| [davidbuenov/dbv-typst-editor][dbv] | `575c8fb100679f2b95a970223393c7269091cf63` | 原生编译、映射与队列设计参考，未复制引擎源码 | 上游 MIT；当前没有需随本项目分发的引擎拷贝 |
| [Oleafly/Oleafly][oleafly] | `c7589760b1153d2ee6a5b92849a8538c1bf9790c` | 原始组件快照与工作区展示层移植 | [AGPL-3.0-or-later](../licenses/Oleafly-AGPL-3.0.txt)；来源声明保留 |
| [ZUFE-Thesis-Typst][template] | `019b424a0509662f3e12fa2205864b195fb84d52` | 1.0.1 模板资源、编译器补丁和桌面适配 | [模板许可说明](../resources/template/README.md) |

四个检查时的工作区均干净。`.cache/` 不进入版本控制；实际分发源码、上游快照和许可位于下表路径。本项目整体使用 [AGPL-3.0-only](../LICENSE)，原始文件的许可声明继续适用。

源码仓库保留与安装包附带分别核对。`tauri.conf.json` 的资源映射现已包含模板、`licenses/` 和根目录的 AGPL 许可；`licenses/` 保留编辑器许可、Geist OFL、Typst `LICENSE` / `NOTICE`，以及来自固定 Krilla 提交的主许可和 ICC 声明。具体编译器来源见 [native-compiler-sources.md](../licenses/native-compiler-sources.md)。`build-typst.mjs` 的完整下载源码仍位于被忽略的缓存；来源与许可清单不能被描述为将全部编译器源码打入应用。打包配置修改后需重新构建产物，再检查实际资源目录。

## typst-wysiwyg：实际复用路径

下列“上游路径”均相对于固定提交的 `ortic/typst-wysiwyg`。`src/main.ts` 没有整份照搬；其 Ribbon 实现被提取为独立组件，项目生命周期由论文宿主接管。

| 上游路径 | 本项目路径 | 保留与调整 |
| --- | --- | --- |
| `src/main.ts` 的 Ribbon、`visibleTabs`、`ribbonGroups`、`zoomBtn` | [ribbon.ts](../src/workbench/ribbon.ts) | 保留选项卡、分组 DOM、SVG 图标、上下文工具、选择保持、颜色控件和缩放弹窗；中文化并改为 `mountRibbon` 回调接口 |
| `src/styles.css` 的 Ribbon 样式 | [ribbon.css](../src/workbench/ribbon.css) | 保留 `.tabstrip`、`.rgroup`、`.rcontrols`、`.rbtn`、`.rfield` 等结构和样式；选择器限定在 Ribbon 内，避免影响工作区 |
| `src/editor.ts` | [editor.ts](../src/editor.ts) | 保留 TipTap/ProseMirror schema、列表、表格、图片、数学、脚注和代码节点；增加 `thesisSection`、稳定 ID、引用 NodeView；论文模式禁用原始 Typst `codeBlock` |
| `src/bubble.ts` | [bubble.ts](../src/bubble.ts) | 保留选中文字后的浮动格式工具条；增加销毁时的监听和定时器清理 |
| `src/slash.ts` | [slash.ts](../src/slash.ts) | 原菜单实现直接复用；论文插入项目由 `src/main.ts` 注入 |
| `src/blockhandle.ts` | [blockhandle.ts](../src/blockhandle.ts) | 保留六点手柄与块菜单；适配章节内部块、拖动排序、跨章节移动、复制时重映射 ID、中文菜单及生命周期清理 |
| `src/mathview.ts`、`src/mathinlineview.ts`、`src/footnoteview.ts`、`src/imageview.ts` | 同名 `src/` 文件 | 节点编辑控件直接复用；数学预览通过替换底层渲染入口接原生编译器 |
| `src/search.ts`、`src/tablesync.ts`、`src/highlight.ts` | 同名 `src/` 文件 | 复用查找替换、表格列宽同步与代码高亮逻辑 |
| `src/styles.css` 的编辑器与节点控件样式 | [upstream-editor.css](../src/workbench/upstream-editor.css) | 提取编辑内容、浮动工具条、斜杠菜单、数学/脚注弹窗和块手柄样式；论文版式的必要覆盖位于 `workbench/styles.css` |
| `src/typst.ts` 的公共渲染调用接口 | [typst.ts](../src/typst.ts) | 实现改为 Tauri `native_fragment`；保留节点视图可调用的接口，数学与论文使用同一补丁编译器 |

论文宿主接管创建、打开、保存、文献与导出。原 Ribbon 的任意纸张、页边距、字号、页眉页脚和原始 Typst 源码工具没有开放；“论文”选项卡提供论文信息与字体检查。图表使用固定三线表、模板编号和稳定引用身份。原自定义 callout 操作改为已支持的引用段落；代码按钮插入安全的代码内容块。

`src/pagination.ts`、`src/typst.worker.ts`、`src/generate.ts`、`src/serialize.ts` 与原 `src/styles.css` 仍保留在仓库，不能据此声称论文生产路径使用了它们：论文模式没有启用浏览器模拟分页，正式生成走 `src/thesis/serialize.ts`，完整论文排版走原生 CLI。

## Oleafly：展示层移植

`vendor/oleafly/` 保存以下 **9 份未修改原始文件**，已与上述 Git 提交逐字节比较。它们用于来源审阅，不直接参与应用运行。当前使用原组件的 DOM 布局、Tailwind 类与设计变量，移植到 TypeScript DOM 宿主；没有把整个 React 应用及其状态存储一起移入。

| 上游路径（同时存在于 `vendor/oleafly/`） | 本项目运行路径 | 改动与边界 |
| --- | --- | --- |
| `src/components/layout/TopToolbar.tsx`，含 `ViewModeSwitch` | [oleafly-shell.ts](../src/workbench/oleafly-shell.ts) 的 `createShell` | 保留三列顶栏、标题区、操作区和编辑/分屏/预览模式按钮的类结构；React/store 绑定改为论文回调 |
| `src/components/layout/HomeBrandButton.tsx` | `oleafly-shell.ts` | 复用品牌按钮的结构样式；品牌文字与图标换为论文应用标识 |
| `src/components/layout/Sidebar.tsx`、`SidebarSection.tsx` | `oleafly-shell.ts`、[styles.css](../src/workbench/styles.css) | 复用侧栏容器、工具轨、分组标题和行式交互；内容改为论文语义结构、文献入口和章节操作 |
| `src/components/layout/top-toolbar.css` | 原始快照；运行顶栏在 `oleafly-shell.ts` | 保留源文件供审阅；当前移植使用 compact 间距，没有启用其完整 roomy 模式响应行为 |
| `src/components/ui/button.tsx` | `oleafly-shell.ts` 的 `buttonBase` / `ghost`；`styles.css` | 提取按钮 variants 的基础类与 ghost 样式；保留 Lucide 图标体系，事件接本地业务 |
| `src/components/ui/input.tsx`、`dialog.tsx` | `styles.css` 的原生 dialog / 表单适配 | 复用 utility recipes；弹窗宿主改为原生 `<dialog>`，并非直接运行 Radix portal |
| `src/styles/globals.css` | [oleafly.css](../src/workbench/oleafly.css) | 提取浅色主题与 `@theme inline` tokens，使用 Tailwind、Geist/Inter；主色设为蓝色，当前不等同于移植上游全套主题切换 |

`styles.css` 还包含论文纸面、准确页编辑层、字段定位、章节树及本地弹窗的集成规则。这些是本项目的论文适配，不应全部归为 Oleafly 原组件。Oleafly 的 Git、协作、同步、AI、LaTeX/Typst 源码编辑器等服务没有随展示层一并移植。

## DBV：已阅读的真实编译路径与当前差异

本次直接阅读固定提交下的以下源文件，而非仅参考 README：

- [`src-tauri/src/typst_engine/compile.rs`][dbv-compile]：`typst_compile_preview` 先尝试进程内引擎；失败或停用时走 classic CLI 备用路径。后者包含临时副本、锚点和不带锚点的重试。
- [`src-tauri/src/engine/session.rs`][dbv-session]：管理 `EngineWorld`、编译 generation、`Latest` 文档、按页输出、懒构建映射以及回退。
- [`src-tauri/src/engine/worker.rs`][dbv-worker]：专用线程运行 `typst::compile::<PagedDocument>`，单个待执行槽保留最新请求；`catch_unwind` 捕获编译器 panic；保留 `comemo` 缓存并调用 `evict(2)`。
- [`src-tauri/src/engine/world.rs`][dbv-world]：持久 `EngineWorld`、内存中的未保存文件替换、可重用 `Source`、字体缓存和离线包读取。
- [`src-tauri/src/engine/map.rs`][dbv-map]：遍历 `PagedDocument` 的页面 Frame、Glyph、Span 和元素标签，记录实际绘制区域及对应源范围；`locate` 从页面点定位源文字，`reveal` 从源范围得到按行合并的矩形。跨前端接口将 UTF-8 字节转换为 UTF-16 偏移。
- [`src-tauri/src/engine/commands.rs`][dbv-commands] 与 [`pages.rs`][dbv-pages]：对外暴露 `engine_locate` / `engine_reveal`，检查 generation；从同一份内存文档按需生成单页 SVG。

| 能力 | DBV 固定版本的进程内路径 | 本项目当前路径 |
| --- | --- | --- |
| 编译对象 | 持久 World，内存 `PagedDocument` | Rust 创建冻结临时项目，启动固定补丁 Typst CLI |
| 未保存内容 | 内存 overrides，重用 Source | 当前 revision 的结构化内容序列化后写入临时快照 |
| 定位精度 | Glyph/Span 来源区域，词及源范围双向定位 | `desktop-block` 与封面字段的 start/end metadata；块级定位 |
| 页面与映射 | 从同一 `PagedDocument` 取得 SVG 与映射 | `typst compile` 生成 SVG，再独立 `typst eval` 求锚点和编号 |
| 源偏移 | 文件、UTF-16 行列与范围，处理引用和生成文本 | 稳定块 ID / 字段名、页码、点坐标，没有字符偏移或 glyph 矩形 |
| 页面传输 | 所有页面几何信息，按窗口请求页面 SVG | 每次返回整篇论文的全部 SVG 页面 |
| 请求与缓存 | 单槽最新请求、generation、防陈旧查询、持久增量缓存 | 串行门闩跳过排队旧 revision；前端丢弃过期结果，无持久 Typst 缓存 |
| 超时 | 进程内编译不能中断；放弃线程/World 并回退 | 子进程超过 45 秒可以结束；已经开始的普通请求不按新输入即时取消 |

因此当前实现更接近“CLI + 块锚点”的能力范围，但也没有直接复制 DBV 的 classic 实现。相关业务实现位于 [compiler.rs](../src-tauri/src/compiler.rs)、[lib.rs](../src-tauri/src/lib.rs)、[desktop.typ](../resources/template/.zufe/desktop.typ) 和前端的准确页块编辑层。

准确页使用真实 Typst SVG 底图，但点击后是浏览器里的活动块编辑层；其断行和光标不等同于 DBV 的字符级页面定位。后续若移植 DBV 思路，需要同时处理模板补丁、Span 到结构化块/文本偏移的对应关系、UTF-16、编译 generation 与跨页范围，不能只增加一个点选接口便宣称完成。上游注释中的性能数据也不是本项目的实测结果。

## 模板与编译器

| 上游路径 | 本项目路径 | 适配 |
| --- | --- | --- |
| `.zufe/lib.typ`、`.zufe/src/`、学校标识资源 | `resources/template/.zufe/` | 固定 1.0.1；不复制字体、`compile.py` 和开发环境文件 |
| `.zufe/src/structure.typ`、`styles/prose.typ`、`pages/bachelor.typ`、`pages/graduate.typ` | 同名 vendored 文件 | 接受编辑块标记、生成不打印锚点与封面字段定位；保持原正文排版算法 |
| 无对应上游文件 | `.zufe/desktop.typ`、`.zufe/src/editor-mapping.typ` | 本项目新增块包装、封面字段锚点及合并表格适配 |
| `.docker/patches/typst.patch`、`krilla.patch` | `resources/typst-patches/` | 与固定上游补丁逐字节一致；由 `scripts/build-typst.mjs` 应用到锁定归档 |

[source-lock.json](../resources/template/source-lock.json) 保存 27 份上游源文件 SHA-256、4 份修改文件和2份新增文件。模板与适配分别负责论文版式和编辑定位；`scripts/verify-template.mjs` 检查定位开关下 SVG 完全一致、10 种格式/匿名组合、合并表格与普通表格兼容。字体仅从用户本机目录读取，不归入上游同步或分发流程。

## 检查与取得固定源码

```sh
# 只读核对已有四个 Git 克隆，以及 Oleafly 快照和模板来源锁
node scripts/sync-upstreams.mjs

# 在新建的系统临时目录取得固定提交；不会覆盖已有克隆或应用源码
node scripts/sync-upstreams.mjs --fetch

# 可只核对一个项目，或者输出 JSON 供自动化读取
node scripts/sync-upstreams.mjs --only Oleafly --json
```

脚本校验完整 commit、origin、干净工作区，比较9份 Oleafly 快照、模板源哈希、未修改模板副本与2份编译器补丁。默认无需网络。`--fetch` 始终分配新临时目录并 checkout 精确 commit，保留该目录供人工 diff；它不更新 `.cache/upstream/`，不覆盖 `vendor/`、`src/` 或 `resources/`，不合并、不提交、不推送。

升级时先审阅新旧固定提交的差异，分别迁移展示层、编辑组件与模板适配，再更新脚本 pins、快照及来源锁。前端构建/测试、原生测试和模板回归需要重新执行；未经这些步骤不能仅把上游 HEAD 改成最新值。

[ortic]: https://github.com/ortic/typst-wysiwyg/tree/0464c04d70a360535703481fe0b97a21ff453708
[oleafly]: https://github.com/Oleafly/Oleafly/tree/c7589760b1153d2ee6a5b92849a8538c1bf9790c
[template]: https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Typst/tree/019b424a0509662f3e12fa2205864b195fb84d52
[dbv]: https://github.com/davidbuenov/dbv-typst-editor/tree/575c8fb100679f2b95a970223393c7269091cf63
[dbv-compile]: https://github.com/davidbuenov/dbv-typst-editor/blob/575c8fb100679f2b95a970223393c7269091cf63/src-tauri/src/typst_engine/compile.rs
[dbv-session]: https://github.com/davidbuenov/dbv-typst-editor/blob/575c8fb100679f2b95a970223393c7269091cf63/src-tauri/src/engine/session.rs
[dbv-worker]: https://github.com/davidbuenov/dbv-typst-editor/blob/575c8fb100679f2b95a970223393c7269091cf63/src-tauri/src/engine/worker.rs
[dbv-world]: https://github.com/davidbuenov/dbv-typst-editor/blob/575c8fb100679f2b95a970223393c7269091cf63/src-tauri/src/engine/world.rs
[dbv-map]: https://github.com/davidbuenov/dbv-typst-editor/blob/575c8fb100679f2b95a970223393c7269091cf63/src-tauri/src/engine/map.rs
[dbv-commands]: https://github.com/davidbuenov/dbv-typst-editor/blob/575c8fb100679f2b95a970223393c7269091cf63/src-tauri/src/engine/commands.rs
[dbv-pages]: https://github.com/davidbuenov/dbv-typst-editor/blob/575c8fb100679f2b95a970223393c7269091cf63/src-tauri/src/engine/pages.rs
