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
| 编辑核心 | `packages/zufe-thesis-editor/` | 基于 typst-wysiwyg 的 TipTap/ProseMirror 文档、节点视图、块拖动、查找替换、稳定引用、序列化和页面投影 |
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

窗口关闭回调阻止立即销毁，等保存成功才调用 `destroy`。原生 Cmd+Q/退出事件也转为窗口关闭请求；保存失败时留在应用中。本机已验收原生 Quit 菜单退出，各平台验证范围以验证记录为准。

## 编译与预览

```mermaid
flowchart LR
  UI[Oleafly 界面组件与论文工作区] --> E[TipTap 块文档]
  E --> J[Project JSON + revision]
  J --> S[生成 Typst / 冻结临时项目]
  S --> C[固定 zufe-typst CLI]
  C --> P[PDF 查看器]
  C --> M[SVG / 块坐标 / 引用编号]
  M --> E
```

唯一引擎是 `zufe-typst`，要求版本 `0.15.1+zufe.1`，编译时自动启用 `TYPST_ZUFE_COMPAT=1`。源码快照包含本次编辑内容、资源和模板；SVG、metadata 查询与 PDF 由同一快照分别生成。

左侧默认显示真实 Typst SVG 论文页面，通过块/封面字段 metadata 定位点击目标。活动块使用浏览器局部编辑层覆盖，其余页面仍是 Typst 输出。空块具有零尺寸、非打印的 start/end 定位标记，宿主绘制可点击输入区域，不向论文插入占位正文。跨页或复杂选区无法可靠覆盖时使用局部输入，纸面仍然保留，完成后返回页面。

原生记录项目最新 revision，过期请求不进入预览缓存。`zufe_read_compiled_pdf` 只返回指定 revision 的 PDF 字节；前端另外核对 generation、项目与内容身份，防止旧会话异步结果覆盖当前论文。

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

排版是整篇 CLI 调用，没有持久 World/comemo 增量缓存。页面定位是块/字段级，不是 Glyph/Span 字符范围；HTML 活动块的断行、字形和复杂内容可能与 Typst 不同。局部输入保留纸面上下文，不代表已经实现像素级一致的原位字符编辑。

以后增加更精确的渲染可替换 `compiler.rs` 与编译接口适配，保持 Project、保存和工作区不变。新增论文操作从编辑命令/节点进入，新增设置复用现有设置组件。尚未实现的引擎、平台和交互不能由模块边界的存在推断为已完成。

来源和具体保留代码见 [源码复用表](upstream-source-map.md)，运行与打包见 [开发说明](development.md)。
