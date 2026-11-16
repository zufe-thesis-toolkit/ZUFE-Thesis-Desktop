# ZUFE Thesis Desktop

基于 **Oleafly 完整桌面源码**的浙财论文编辑器：保留原 React 工作区、工具栏、设置、主题和交互动画，在其中接入 ZUFE Typst 论文模型、块编辑与模板编译。

这是开发中的桌面 MVP。完整 Oleafly 基座的接入正在验收；Windows 尚未构建和实机验收，也没有发布签名、公证安装包。

## 开发运行

使用仓库固定的工具链：Node.js 22.22.0（`.nvmrc`；项目允许 22.13 至 24.x）、pnpm 11.9.0、Rust 1.100.0（`rust-toolchain.toml`）。macOS 另需 Xcode Command Line Tools。首次安装需要联网。

```sh
pnpm install --frozen-lockfile
bash scripts/ensure-e2e-sidecars.sh
pnpm zufe:compiler:build
pnpm tauri dev
```

第一份脚本准备 Oleafly 的官方 Typst、Tectonic、Biber 和 Pandoc。第二份命令校验源码归档、应用模板补丁，构建专用 `zufe-typst-{target}`：**Typst 0.15.1+zufe.1**。它与普通项目使用的 `typst-{target}` 分开，论文编译自动启用 `TYPST_ZUFE_COMPAT=1`。

`pnpm dev` 只启动前端开发服务；本地项目、字体、编译与导出使用 Tauri 原生命令。开发启动默认使用独立的 `~/.zufe-thesis-dev` 工作区，可通过 `OLEAFLY_DATA_DIR` 指定目录。

## 写作流程

1. 在原项目库的新建窗口选择「浙财论文」，选择论文类型后进入编辑器。姓名、导师等字段可稍后在「论文信息」填写。
2. 在字体窗口选择本机字体目录，或将有权使用的字体放在论文目录的 `.zufe/fonts/`。论文字体不随应用分发，也不会安装到系统。
3. 在原编辑工具栏中使用格式、表格、公式、图片与引用功能；正文支持块拖动和斜杠菜单。左侧原大纲区管理章节、结论、多篇附录和致谢。
4. 通过文献窗口录入或导入 BibTeX，再用工具栏或 `@` 插入引用。引用保存稳定身份，实际编号来自模板排版；目标删除后显示失效状态。
5. 连续编辑用于写作，「排版页面」提供真实 Typst 底图上的块定位；右侧保留 Oleafly 原 PDF 预览及其缩放、搜索等控件。
6. 导出窗口才提供「导出匿名稿」。正常编辑和预览始终保留完整实名内容。

模板固定版本实际支持 **5 种格式**：本科毕业论文、本科专业实践一、本科专业实践二、硕士学位论文、博士学位论文。硕士、博士没有对应的专业实践样式。

论文布局、页边距、字体和编号由模板固定。Oleafly 的完整设置窗口、应用主题、界面字号与编辑器偏好仍保留；这些设置不改写论文模板。

## 数据和保存

论文仍位于 Oleafly 管理的本地项目目录：

```text
我的论文/
├── .thesis/document.json    # 唯一可编辑论文数据
├── .thesis/recovery/        # 保存前的数据快照
├── .zufe/                  # 固定模板；fonts/ 可存本机字体
├── main.typ                # 自动生成、在应用中只读
├── chapters/               # 自动生成的章节
├── references.bib          # 自动生成的文献库
└── assets/                 # 图片资源
```

自动保存和手动保存使用同一串行写入路径；切换项目和退出会等待保存。编辑发生在保存过程中时，不会被较旧的保存结果标记为已保存。源码模式展示生成结果，不支持将任意外部 Typst 改动反向导入结构化文档。

请备份整个项目目录。原生普通文件 API 会阻止改写论文生成源；保存基线记录在 `.thesis/generated-hashes.json`，重新打开后也检查外部改动。终端和外部程序不受这层文件 API 保护，修改生成源不能反向转成块。需要恢复时，应同时检查恢复 JSON 与生成文件基线，保留当前项目备份；当前没有图形化恢复与冲突合并界面。

## 验证和构建

```sh
pnpm exec vitest run packages/zufe-thesis-editor src/features/zufe --maxWorkers=2
pnpm build
cargo test -p oleafly --lib zufe_thesis:: --locked
```

使用本机已有的模板字体进行排版回归，例如 Apple Silicon macOS：

```sh
TYPST_BIN="$PWD/src-tauri/binaries/zufe-typst-aarch64-apple-darwin" \
ZUFE_FONT_PATH="/你的本机字体目录" pnpm zufe:test:template

ZUFE_FONT_PATH="/你的本机字体目录" \
cargo test -p oleafly --lib zufe_thesis:: --locked -- --ignored
```

生成本机调试应用：

```sh
pnpm tauri build --debug --bundles app
```

macOS 产物在 `src-tauri/target/debug/bundle/macos/`（仓库 `.cargo/config.toml` 指定的 target 目录）。其他平台须准备对应 target 的二进制；不能使用 macOS ARM64 编译器替代 Windows 版本。上游完整应用的开发资料见 [原 Oleafly 开发文档](docs/development.md)。

## 当前边界

论文编译仍是完整文档的 CLI 调用，生成 SVG、PDF，并另行查询块定位与编号。尚未采用 DBV 的持久进程内 World、Glyph/Span 字符映射或按需单页传输。

排版页面上的编辑器是浏览器活动块，跨块、跨页等无法可靠投影的操作会回到连续编辑。它不是逐字符等同于 Typst 页面排版的原生编辑层。应用保留了 Oleafly 的广泛功能源码和入口，但这不表示所有 AI、协作、源码修改与论文结构化模型已经双向集成或经过验收。

详见 [架构](docs/architecture.md)、[实际源码复用表](docs/upstream-source-map.md)、[本地验证记录](docs/verification-2026-11-16.md) 和 [第三方声明](THIRD_PARTY_NOTICES.md)。

## 来源与许可

- 完整应用基座：[Oleafly](https://github.com/Oleafly/Oleafly/tree/c7589760b1153d2ee6a5b92849a8538c1bf9790c)，固定 `c7589760b1153d2ee6a5b92849a8538c1bf9790c`，保留原 [NOTICE](NOTICE) 与 AGPL-3.0-or-later 声明。
- 块编辑核心：[typst-wysiwyg](https://github.com/ortic/typst-wysiwyg/tree/0464c04d70a360535703481fe0b97a21ff453708)，固定 `0464c04d70a360535703481fe0b97a21ff453708`，适配位于 `packages/zufe-thesis-editor/`，原 MIT 许可保留。
- 论文模板：[ZUFE-Thesis-Typst](https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Typst/tree/019b424a0509662f3e12fa2205864b195fb84d52)，固定 `019b424a0509662f3e12fa2205864b195fb84d52`，来源和修改记录见 [模板锁](resources/template/source-lock.json)。
- 原生编译与映射参考：[dbv-typst-editor](https://github.com/davidbuenov/dbv-typst-editor/tree/575c8fb100679f2b95a970223393c7269091cf63)，固定 `575c8fb100679f2b95a970223393c7269091cf63`；没有复制其进程内引擎。

各上游文件保留原许可；Oleafly 的完整依赖清单继续保存在 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)，新增模板与编译器许可位于 `licenses/`、`resources/template/LICENSE` 和 `resources/template/LICENSE-MIT`。
