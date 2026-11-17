# ZUFE Thesis Desktop

浙财论文桌面编辑器。沿用 **Oleafly 的界面组件、工具栏和桌面工作区设计**，结合 **typst-wysiwyg 的块编辑核心**与 **ZUFE-Thesis-Typst 学校模板**，完成本地写作、排版和 PDF 导出。

当前是开发中的 MVP。应用保留论文库、编辑工作区和独立设置窗口；功能范围收敛到学校论文，不再包含 AI、终端、云协作、模板下载或其他排版引擎。目前已在 Apple Silicon macOS 上进行原生交互检查，Windows/Linux 尚未实机验收；构建成功不代表全部平台已经验收。

## 写一篇论文

1. 首次进入直接选择文档类型，名称可稍后填写。
2. 封面题目、姓名、导师等字段可直接点击填写；右上角「编辑论文封面信息」打开完整表单。日期默认采用创建当天的本地日期，可用日历修改。摘要页通过「编辑摘要与关键词」窗口填写中英文摘要；纸张上的摘要与关键词只显示排版结果。正文区域可直接输入。
3. 从顶部「资源与文献」打开独立管理窗口，在「资源库」页签准备图片、表格和公式：导入图片，编辑或导入 CSV / TSV 表格，填写并预览公式。先填写资源名称及图表题注、保存，再从正文工具栏「引入资源」选择使用；双击正文中的资源会返回资源库编辑。资源可重复使用，修改后各处同步更新，编号交给模板。代码块和引用仍由正文工具栏插入。
4. 同一窗口的「文献库」页签用于录入或导入 BibTeX；导入前预览条目数量，已有引用键会跳过而不覆盖。保存后在正文引用。图表引用指向具体的放置位置，文献引用指向条目 ID，移动后的显示编号由排版结果更新。
5. 从结构树跳转到摘要、正文、结论、附录等位置。右侧 PDF 支持连续滚动或单页翻页，也可输入页码跳转。
6. 导出 PDF 时才选择是否匿名。新建、正常编辑和预览始终使用实名内容。

固定模板实际支持 **5 种格式**：

| 学历 | 文档类型 |
| --- | --- |
| 本科 | 本科毕业论文、专业实践一、专业实践二 |
| 硕士 | 硕士学位论文 |
| 博士 | 博士学位论文 |

硕士、博士没有专业实践样式。论文的纸张、边距、字体和编号遵循固定模板；设置里的主题和界面字号只影响应用界面。

## 字体

打开「设置 → 保存与字体」，选择本机已有、具备使用权限的字体目录。程序会列出缺少的字体；不下载字体，也不安装系统字体。项目自己的 `.zufe/fonts/` 也可以提供字体。

当前模板需要：Times New Roman、SimSun、SimHei、KaiTi、FangSong、LiSu、ZUFE Native Math、Latin Modern Math、Latin Modern Mono 9、Latin Modern Mono 12。选择目录与编译器、编辑层共用，不能用外观设置里的界面字体代替。

私有论文字体不随仓库或安装包分发。配置与查找优先级见 [开发说明](docs/development.md#字体与本地数据)。

## 本地运行

工具链：Node.js 22.22.0（`.nvmrc`）、pnpm 11.9.0、Rust 1.100.0（`rust-toolchain.toml`）。macOS 需要 Xcode Command Line Tools；其他平台需要对应的 Tauri/Rust 原生构建环境。

```sh
pnpm install --frozen-lockfile
pnpm zufe:compiler:build
pnpm tauri dev
```

`zufe:compiler:build` 下载并校验固定源码、应用学校模板补丁，生成当前平台的 `zufe-typst`，版本为 **0.15.1+zufe.1**。只需准备这一份编译器。

`pnpm dev` 只运行前端开发服务，适合检查页面；文件选择、本地论文库、字体、排版和导出需要 `pnpm tauri dev`。开发启动默认将项目存入 `~/.zufe-thesis-dev/projects`，与安装版数据隔离。

## 保存与备份

编辑内容自动保存；手动保存、切换论文、导出和关闭窗口共用保存流程。资源、文献与摘要中尚未应用的草稿在关闭管理窗口或退出应用时先确认保存或放弃；保存失败可直接重试，窗口保持打开。

```text
论文目录/
├── project.json                 # 项目创建记录
├── .thesis/document.json         # 可编辑论文数据
├── .thesis/generated-hashes.json # 外部改动校验
├── .thesis/recovery/             # 最近保存前的数据快照
├── .zufe/                       # 固定学校模板
├── main.typ                     # 自动生成
├── chapters/                    # 自动生成
├── references.bib               # 自动生成
└── assets/                      # 图片资源
```

资源库与文献库保存在 `.thesis/document.json` 中；正文只保存资源的使用位置和 ID。图片文件随论文目录保存，不依赖最初导入图片的位置。

备份时复制整个论文目录。「打开已有论文」选择包含 `.thesis/document.json` 的文件夹；它保留原位置，不导入任意 `.typ` 文件。仅接受当前格式，不提供旧版迁移。

不要直接修改生成文件：当前没有任意 Typst 源码到块文档的反向转换。检测到外部修改后，程序会阻止覆盖；目前也没有图形化恢复和冲突合并流程。

## 检查与打包

```sh
pnpm test
pnpm build
cargo test -p zufe-thesis-desktop --lib --locked
cargo clippy -p zufe-thesis-desktop --all-targets --locked -- -D warnings
```

macOS 调试应用：

```sh
pnpm tauri build --debug --bundles app
```

产物位于 `src-tauri/target/debug/bundle/macos/`。正式构建使用 `pnpm tauri build`，但当前没有已发布、签名和公证的安装包。Windows 构建与实机交互尚未验收。各平台编译器准备、字体回归及打包边界见 [开发说明](docs/development.md)。

## 当前能力边界

编辑与阅读使用 Typst SVG 页面，选择内容不会改变字体、行距和断行。符合模板固定断行规则的中文段落，段中输入、跨行替换、回车拆段和退格合段先在本地更新 SVG 与光标，再由原生排版校准。模板使用原生段落排版的文字（如含中文引号、全角括号、斜体的段落），以及资源跨页等复杂重排，仍等待原生编译结果。透明原生输入负责键盘与组合输入；光标、选区和拖动位置使用编译器的字形坐标、源跨度和稳定 Block ID。封面文字单击直接填写，日期使用选择器；完整封面信息可从页面按钮或侧栏菜单打开，摘要与关键词在专用窗口编辑。

排版进程保留 World、字体与编译缓存。本地反馈获得绘制机会后排队更新原生版面，忙碌时合并积压版本；SVG 只传变化页面，图片字节只在资源变化时传输，PDF 在停顿后单独生成。跨平台输入法、复杂重排与超长论文性能仍须分别实测，不能将单一输入场景的结果视为所有编辑的延迟。

## 来源与许可

本项目是 Oleafly 的 **AGPL-3.0-or-later 派生作品**，保留原 [LICENSE](LICENSE)、[NOTICE](NOTICE) 和 [第三方许可报告](THIRD_PARTY_LICENSES.md)。界面不是凭截图重新仿制；保留源码及适配位置见 [源码复用表](docs/upstream-source-map.md)。

- [Oleafly](https://github.com/Oleafly/Oleafly/tree/c7589760b1153d2ee6a5b92849a8538c1bf9790c)：应用组件和视觉基础。
- [typst-wysiwyg](https://github.com/ortic/typst-wysiwyg/tree/0464c04d70a360535703481fe0b97a21ff453708)：块编辑源码，原 MIT 许可保留。
- [ZUFE-Thesis-Typst](https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Typst/tree/019b424a0509662f3e12fa2205864b195fb84d52)：固定学校模板及编译器补丁。
- [dbv-typst-editor](https://github.com/davidbuenov/dbv-typst-editor/tree/575c8fb100679f2b95a970223393c7269091cf63)：Frame/Span 字形定位代码参考与适配，保留 MIT 许可。

模板、CSL、字体和编译器各保留原许可，详见 [第三方声明](THIRD_PARTY_NOTICES.md)。图标使用项目提供的蓝色吉祥物。
