# ZUFE 桌面架构

当前应用以 Oleafly 的完整 React + Tauri 源码为基座。论文集成通过项目识别、编辑器宿主、原工具栏命令入口和专用编译命令完成；它运行原工作区组件、状态库与设置组件，不是工作区外观的 DOM 重制。

上游应用的详细架构保留在 [upstream-oleafly-architecture.md](upstream-oleafly-architecture.md)。固定来源及文件映射见 [upstream-source-map.md](upstream-source-map.md)。

## 代码职责

| 路径 | 职责 |
| --- | --- |
| `src/App.tsx`、`src/components/layout/` | Oleafly 原项目库、顶栏、分栏、侧栏与窗口工作区 |
| `src/components/settings/`、`src/lib/theme.tsx`、`src/styles/globals.css` | 原完整设置、主题与动画；论文项目仅限制与模板冲突的修改入口 |
| `src/components/editor/Editor.tsx` | 原文件类型路由；识别论文主文档后持久挂载 ThesisHost |
| `src/components/editor/TypstToolbar.tsx` | 原工具栏 DOM、布局、图标、溢出菜单；新增论文命令适配参数 |
| `src/features/zufe/` | 论文会话、保存、工具栏命令、React 宿主、元数据/文献/字体/导出、语义大纲 |
| `packages/zufe-thesis-editor/` | 从 typst-wysiwyg 适配的 TipTap 3 块编辑器、NodeView、拖动、共享撤销、结构化模型与 Typst 生成 |
| `src/store/files.ts` | 原文件状态；保存、退出、切换前等待论文保存；生成源只读 |
| `src/store/compile.ts`、`packages/preview/` | 原编译状态与完整 PDF 预览，论文分支接收同一 revision 的 PDF |
| `src-tauri/src/zufe_thesis/` | 独立的项目、恢复快照、模板资源、固定编译器、字体与 PDF 导出命令 |
| `resources/template/`、`resources/typst-patches/` | 固定模板、副本来源锁、非打印映射适配和编译器补丁 |

## 项目与内容身份

Oleafly 的 `projectId` 表示项目位置和工作区身份。原生命令使用 `project_location::locate` 定位项目，验证 `.thesis/document.json` 后返回：

```ts
type ThesisSession = {
  projectId: string;
  documentPath: ".thesis/document.json";
  project: Project;
};
```

`Project.id` 是论文内容自己的身份，和 Oleafly 项目 ID 不是同一个字段。普通 Typst 项目返回 `null`，继续使用原编辑器和编译引擎；损坏的论文文件返回错误，不能假装普通项目继续覆盖。

论文 JSON 是唯一可编辑内容。章节和正文节点拥有稳定 ID，参考文献也拥有独立 ID；可见图表编号与文献编号来自编译器。改变标题、引用键或章节位置不应改变目标身份。生成的 `main.typ`、章节和 `references.bib` 供编译与只读查看，未实现任意 Typst 到结构化文档的往返转换。

原生普通文件写入、导入/移动及经这些 API 的 AI 操作，会拒绝修改论文 JSON、模板和生成源；专用 serializer 使用论文写入路径。`.thesis/generated-hashes.json` 保存跨会话的生成文件基线，重开后仍检查外部修改。终端或外部 ACP 程序不经过这层普通 API；其改动不会自动解析为结构化内容。

## 编辑和保存

`ThesisHost` 负责挂载 `mountThesisEditor`，共享一份 TipTap / ProseMirror 文档及撤销历史。切换原源码/可视模式或查看其他项目文件时，论文实例保持挂载。跨项目和重新加载使用新的 generation，异步旧结果不能替换新会话。

正文修改立即形成新的 Project snapshot 和 revision。自动保存、手动保存、项目切换与退出都使用串行原生写入；在写入期间发生的新修改必须再次保存，旧完成事件不能清除新内容的 dirty 标志。Ole 原 mutation lease 和项目加载状态负责暂时锁住编辑交互。

原工具栏向论文命令端口派发格式与插入命令。原图表标签、文献、符号选择器保留其 Popover/搜索/菜单组件，论文模式输入稳定 ID 或字符，普通项目仍走原源码操作。

章节开关表示是否输出，关闭不会抹去内容；多篇附录、同类章节可以排序。模板仍负责特殊部分的最终位置。文献管理与图表管理分开，但正文引用共用稳定目标机制。

## 编译与预览

```mermaid
flowchart LR
  E[原 Oleafly 编辑工作区] --> H[ThesisHost / TipTap 文档]
  H --> J[Project JSON 与 revision]
  J --> S[冻结快照 / Typst 生成]
  S --> C[zufe-typst CLI]
  C --> P[原 PDF PreviewPane]
  C --> A[SVG 与块锚点]
  A --> H
```

论文使用专用 `zufe-typst`，普通 Oleafly 项目保留官方 `typst`。专用二进制为 Typst 0.15.1+zufe.1，自动设置 `TYPST_ZUFE_COMPAT=1`；全局 Typst 默认版本不会改变论文所用引擎。

`zufe_compile_project` 从同一份不可变临时项目生成完整 SVG、查询锚点与引用，再生成 PDF。`zufe_read_compiled_pdf(projectId, revision)` 仅提供匹配 revision 的预览字节。前端检查项目、generation、文档身份与 revision，过期结果不能进入当前预览。

普通预览固定为实名模式。导出窗口冻结当前内容和匿名选项，通过 `zufe_export_project` 单独排版；不修改正在编辑的实名 JSON。模板负责匿名稿的具体省略规则。

## 字体与设置

模板字体由用户本机提供，仓库和安装包不包含私有字体。原生字体查询与编译共享字体选择；浏览器编辑层通过 FontFace 加载所选字体，使用 `ZUFE ` 前缀的局部别名，项目切换时释放。这样不会替换 Oleafly 界面字体。

完整原设置窗口、主题、界面字号和动画仍运行原代码。论文项目中的纸张、边距、正文字体和自动编号等属于模板约束；普通项目的对应设置继续按原行为工作。

## 实施边界

- 编译是整篇文档的 CLI 进程调用，无持久 Typst World 或 comemo 增量缓存。SVG、PDF 和 metadata 查询来自同一冻结快照，但不是共享一份内存 PagedDocument。
- `desktop-block` / 字段 metadata 提供块 ID、start/end、页码与位置，没有字符或 glyph 级源范围。
- 准确页使用真实 SVG 底图和一个活动块的 HTML 编辑层。跨页段落、跨块选择和复杂内容不能保证逐字等同排版；不能可靠投影时回到连续编辑。
- 原 PDF Viewer 保留，但 DBV 式字符定位与完整双向跳转尚未移植。
- 原应用的 AI、Git、协作、语言服务和其他引擎源码被保留；论文 JSON 与这些源文件修改工具没有全面双向同步。保留入口不等于所有组合都已验收。
- 本机验收以 Apple Silicon macOS 为主。Windows 构建、原生交互和安装流程仍待实机验收；当前未发布签名安装包。
