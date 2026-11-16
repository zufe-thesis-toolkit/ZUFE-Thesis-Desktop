# 桌面架构

产品是围绕学校论文的本地桌面应用：论文库、写作工作区、设置是三个独立界面。Oleafly 的 UI 组件、书本卡片、工具栏溢出布局、分栏思想、PDF 查看器和设置组件继续复用；应用入口与服务按论文需求裁剪。

裁剪删除 AI、终端、云协作、研究工具、多引擎和模板下载的实现、依赖及命令。保留明确的模块边界，后续可增加一个论文功能模块，或替换编译服务，而不用恢复通用平台。

## 模块边界

| 层 | 当前路径 | 职责 |
| --- | --- | --- |
| 应用壳 | `src/App.tsx`、`src/main.tsx` | 论文库、创建流程、设置挂载、全局保存和退出 |
| 论文库 | `src/features/library/` | 列表、打开和导入的前端接口 |
| 工作区 | `src/features/workspace/ThesisWorkspace.tsx` | 顶栏、语义大纲、编辑面板、可折叠 PDF 预览 |
| PDF 阅读面板 | `src/features/workspace/ThesisPdfPreview.tsx` | 独立的滚动/翻页模式、页码跳转、缩放和重新排版 |
| 共享界面组件 | `src/components/ui/`、`src/components/library/Book.tsx`、`src/components/settings/` | Oleafly 的按钮、弹窗、导航、书本和设置行等组件 |
| 论文宿主 | `src/features/zufe/ThesisHost.tsx`、`store.ts`、`controller.ts` | 编辑器生命周期、会话、撤销命令、保存、编译和对话框 |
| 编辑核心 | `packages/zufe-thesis-editor/` | 基于 typst-wysiwyg 的 TipTap/ProseMirror 文档、节点视图、块拖动、查找替换、稳定引用、序列化和字形页面输入 |
| 应用偏好 | `src/features/zufe/preferences.ts`、`ThesisSettings.tsx` | 外观、界面字号、保存位置显示、论文字体、关于；不改变论文样式 |
| 原生入口 | `src-tauri/src/lib.rs` | 注册固定论文命令、原生对话框和退出流程 |
| 原生论文库 | `src-tauri/src/zufe_thesis/library.rs` | 稳定项目 ID、本地路径、名称和导入登记 |
| 原生保存 | `src-tauri/src/zufe_thesis/project.rs`、`worktree_lock.rs` | 原子写入、跨会话校验、恢复快照和项目读写锁 |
| 原生编译 | `src-tauri/src/zufe_thesis/compiler.rs` | 固定 Typst、冻结快照、字体、SVG、引用查询及 PDF |
| 原生路径授权 | `src-tauri/src/path_grants.rs` | 打开/保存窗口及选择路径授权 |
| 学校格式 | `resources/template/`、`resources/typst-patches/` | 固定模板、非打印块标记、合并表格适配和兼容补丁 |

技术栈为 React、TypeScript、Zustand、Tailwind/Radix 界面组件、TipTap/ProseMirror、PDF.js、Tauri 2 和 Rust。Rust workspace 只包含 `src-tauri`，不启动任何后台平台服务。

## 文档身份与类型

`projectId` 表示论文库的位置身份；`Project.id` 表示文档内容身份。原生打开返回：

```ts
type ThesisSession = {
  projectId: string;
  documentPath: ".thesis/document.json";
  project: Project;
};
```

支持类型由 `PAPER_TYPES` 与模板保持一致：本科毕业论文、本科专业实践一、本科专业实践二、硕士学位论文、博士学位论文。硕博的 `reportStyle` 仅为 `0`，不生成模板没有的组合。匿名不是论文创建状态，而是单次导出参数。

JSON 是权威内容。正文块、标题、图表、公式、章节和文献保存稳定 ID；显示编号由模板排版计算。引用节点保存目标身份，移动目标后根据新排版结果更新显示，删除目标后标示失效。生成 Typst 与 BibTeX 供编译使用，不是第二份可独立编辑的文档。

结构树按模板固定顺序组织封面、摘要、正文、结论、参考文献、附录和致谢；正文标题按照层级缩进和编号。中英文摘要、结论、致谢等固定部分只提供输出开关，不允许任意改名、拖动或删除；开关不抹去内容。编辑器事务也保护固定部分，跨部分选区不能删除结构壳。附录可以有多份，通过上移/下移排序和分别编辑，特殊部分的最终位置仍由学校模板决定。

## 保存、切换与退出

编辑事件立即更新 Project revision。自动保存、手动保存、导出、项目切换及关闭使用 `saveThesisProject`：先 flush 活动编辑器，再按项目串行写入，保存期间出现新 revision 时继续保存，不能让旧请求清除新改动的 dirty 状态。

Rust 使用同目录临时文件和原子替换。`.thesis/generated-hashes.json` 保存生成文件基线，重启后仍可发现外部改动；保存前保留最多 10 份文档 JSON 快照。恢复 JSON 不是完整目录备份，图片等资源仍应随整个论文目录备份。

新建项目使用唯一 ID，初始化失败撤回本次新建目录。外部目录导入只登记路径。新项目位于应用数据目录的 `projects/<id>`，导入登记位于 `imports/<id>.json`。仅支持当前格式，不设置旧版发现或迁移路径。

窗口关闭回调阻止立即销毁，等保存成功才调用 `destroy`。原生 Cmd+Q/退出事件也转为窗口关闭请求；保存失败时留在应用中。本机已检查原生 Quit 菜单退出；Windows/Linux 退出行为仍需实机验收。

## 编译与预览

```mermaid
flowchart LR
  UI[Oleafly 工作区] --> E[TipTap 语义块文档]
  E --> S[Typst 文件 + UTF8/PM 源位置映射]
  S --> C[持久 zufe-typst World / 字体 / 编译缓存]
  C --> M[同一 PagedDocument 的 SVG / 字形 / 引用]
  M --> P[原始 SVG + 光标和选区]
  P --> I[透明原生输入 / 指针拖动]
  I --> E
  S --> F[输入停顿后冻结 PDF 快照]
  F --> V[Oleafly PDF 查看器]
```

唯一引擎是 `zufe-typst 0.15.1+zufe.1`。固定模板的 CJK/Latin 手动排字通过非打印 source metadata 保留原始跨度；Typst 正则 show 规则切分文本时额外保留内部源字节偏移。源映射在序列化后剥离追踪标记，不改变生成文件。字形必须同时匹配源地址与 Block ID，避免目录和页眉复用标题跨度时抢走光标。封面值独立标记，固定标签不进入输入范围。

左侧仅显示 Typst SVG，不挂载 HTML 活动段落覆盖、文本遮罩或局部输入回退。光标/选区使用真实字形基线与 advance；点击不滚动，侧栏导航只在目标不在视口时最小移动。ProseMirror 处理语义事务、固定章节保护、稳定引用与撤销，透明 textarea 处理按键、剪贴板和 IME。段落、图片、表格等通过页面边缘手柄拖动，落点可为另一块之前/之后或侧栏章节末尾。

编辑事务结束后立即排队编译，忙碌时合并积压版本，不等待磁盘保存。完成的旧 revision 页面按单调顺序交付，前端通过后续事务映射位置。SVG 增量只返回有变化的页面，并校验基础 revision；没有匹配基础时返回完整页面。PDF 在内容静止 350ms 后冻结快照并单独生成，快照复制和 PDF 编译均在编辑 worker 锁外进行，过期编译可取消。异步结果同时核对 generation、项目身份和 revision，不能覆盖后来的论文或 PDF。自动保存、切换和退出仍经过独立保存屏障。

右侧 PDF 复用 `@oleafly/preview`。默认滚动模式按单列连续展示；翻页模式只显示选中的一页，支持前后翻页与直接输入页码。默认缩放自动适配面板宽度并跟随分栏调整，手动 +/- 后保留用户缩放，点击百分比恢复持续适宽。切换阅读模式保留页内位置，同项目重新排版保留当前页，页数缩减时自动定位到最后一页。该阅读模式独立于左侧论文编辑方式。

正常编译拒绝匿名参数。导出冻结当前内容，单独接受匿名选项，既不修改实名 JSON，也不将匿名输出替换为编辑器预览。模板负责匿名稿省略哪些信息。

## 原生接口

| 命令组 | 接口 |
| --- | --- |
| 论文库 | `zufe_project_list`、`zufe_project_create`、`zufe_project_open`、`zufe_project_import`、`zufe_library_info` |
| 保存 | `zufe_project_save` |
| 排版 | `zufe_compile_project`、`zufe_read_compiled_pdf`、`zufe_native_fragment` |
| 输出 | `zufe_export_project` |
| 字体 | `zufe_font_status`、`zufe_font_faces`、`zufe_project_set_fonts` |
| 对话框 | `pick_open_paths`、`pick_save_path` |

这些接口不暴露任意系统命令、任意文件改写、引擎安装或远程模型服务。导入、字体选择及导出使用原生选择窗口登记的路径。

## 已知限制与扩展位置

当前传输变化页面的 SVG 和编辑所需字形数据，编辑视图仍保留整篇页面，尚未实现按可见区域加载。极长论文、所有字体组合及 Windows/Linux 输入法需要单独验收，不能仅凭单机测试推断。新增论文命令从文档节点/handle 接入，新增设置复用 Oleafly 设置组件，不需恢复被裁剪的通用平台模块。

来源和具体保留代码见 [源码复用表](upstream-source-map.md)，运行与打包见 [开发说明](development.md)。
