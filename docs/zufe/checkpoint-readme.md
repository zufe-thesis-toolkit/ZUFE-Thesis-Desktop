# ZUFE Thesis Desktop

基于 ZUFE Typst 模板的本地论文编辑器。使用 **Tauri 2 + TypeScript + TipTap / ProseMirror**，由固定版本的原生 Typst 编译器生成论文页面和 PDF。

目前是开发中的桌面 MVP。已在 Apple Silicon macOS 构建并运行；**Windows 尚未完成构建与实机验收**。没有发布经过签名、公证的安装包。

## 开始开发

需要 Node.js 24、npm、Rust stable（至少 1.92）、Git、tar 和对应平台的原生构建工具。macOS 需要 Xcode Command Line Tools；首次构建需要联网下载依赖与编译器源码。

```sh
npm ci
npm run compiler:build
npm run tauri:dev
```

如果终端找不到 `cargo`，先加载 Rust 环境：

```sh
source "$HOME/.cargo/env"
```

`compiler:build` 校验源码归档的 SHA-256，应用仓库内补丁，构建 **Typst 0.15.1+zufe.1** 并放入 `src-tauri/binaries/`。首次编译需要一些时间。准确页面、公式与 PDF 使用同一原生编译器，自动启用 `TYPST_ZUFE_COMPAT=1`。

单独运行 `npm run dev` 只启动浏览器界面开发服务。打开、保存论文、准确排版和 PDF 导出需要通过 `npm run tauri:dev` 启动桌面应用。

## 写一篇论文

1. 点击「新建」，选择一个**空文件夹**；在「论文信息」中填写题目、姓名等字段，并选择论文类型。
2. 打开「字体」，选择已有且有权使用的字体目录。应用仅记录本机目录，不安装系统字体，也不将字体上传。也可把项目私有字体放入论文目录的 `.zufe/fonts/`。
3. 在编辑区写作，通过工具栏插入图、表、公式、代码块及引用；左侧论文结构管理章节、结论、附录和致谢。支持连续编辑与准确页面两种视图，右侧显示编译结果。
4. 在文献管理中录入或导入 BibTeX，再插入文献引用。图表、公式和文献引用保存目标 ID；移动后按排版结果更新编号，删除目标后提示失效。已打开的论文会自动保存，也可按 `⌘S` / `Ctrl+S`。
5. 点击「导出 PDF」，按需要勾选匿名。编辑时始终保留实名内容；匿名导出遵循模板规则，正文、图片中的自述信息仍需作者自行检查。

模板实际支持以下 **5 种格式**：本科毕业论文、本科专业实践一、本科专业实践二、硕士学位论文、博士学位论文。硕士、博士没有额外的专业实践样式。

模板要求的论文字体不随本仓库或应用分发；界面使用的 Geist 按 SIL OFL 1.1 随应用提供。字体窗口会检查 Times New Roman、宋体、黑体、楷体、仿宋、隶书及模板数学、等宽字体；缺字或替代字体会影响版面。跨机器复现结果需要一致的字体文件，不能只核对字体名称。

## 项目文件与恢复

论文是一个普通文件夹：

```text
我的论文/
├── .thesis/document.json    # 编辑器的正式数据
├── .thesis/recovery/        # 最近 10 次保存前的数据快照
├── .zufe/                  # 随项目固定的模板；fonts/ 可放本地字体
├── main.typ                # 自动生成的入口
├── chapters/               # 自动生成的章节
├── references.bib          # 自动生成的文献库
└── assets/                 # 图片等资源
```

请备份整个文件夹。`.typ` 与 `.bib` 是生成结果，外部编辑不会自动导回编辑器；应用发现当前会话中的外部改动会停止覆盖。需要恢复时，先关闭应用并备份项目，再用 `.thesis/recovery/` 中选定的 JSON 替换 `.thesis/document.json`，重新打开核对。当前没有图形化恢复或冲突合并窗口。

## 验证与打包

```sh
npm test
npm run build
npm run test:native
cargo test --manifest-path src-tauri/Cargo.toml --lib -- --ignored
```

最后一项会调用实际补丁编译器，验证模板页面、定位、引用及实名 / 匿名 PDF。先完成 `compiler:build`。模板回归还需指定编译器路径和本机字体目录，例如 Apple Silicon macOS：

```sh
TYPST_BIN="$PWD/src-tauri/binaries/zufe-typst-aarch64-apple-darwin" \
ZUFE_FONT_PATH="/你的本地字体目录" npm run test:template
```

生成本机安装产物：

```sh
npm run tauri:build
```

输出位于 `src-tauri/target/release/bundle/`。其他架构需在相应构建环境生成对应 target 的编译器；不能直接复用 macOS ARM64 二进制。

## 当前边界与来源

当前每次预览都编译完整论文并返回全部 SVG 页面，另一次 Typst 查询获取块定位与引用编号。尚未实现持久增量编译、逐页加载或字符级光标映射；准确页面的编辑层也不等同于逐字还原 Typst 排版。详见 [架构与实现边界](docs/architecture.md)。

本项目以 [ortic/typst-wysiwyg](https://github.com/ortic/typst-wysiwyg) 的编辑核心为基础，保留其 [MIT 声明](licenses/typst-wysiwyg-MIT.txt)；工作区外观移植 [Oleafly](https://github.com/Oleafly/Oleafly) 的顶栏、侧栏、按钮和视图切换组件到现有 TypeScript 宿主，保留原样式与设计变量，来源提交为 `c7589760b1153d2ee6a5b92849a8538c1bf9790c`。这不代表移植了 Oleafly 的全部功能。[dbv-typst-editor](https://github.com/davidbuenov/dbv-typst-editor) 作为交互与架构参考。桌面项目使用 [AGPL-3.0-only](LICENSE)。

论文模板来自 [ZUFE-Thesis-Typst 1.0.1](https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Typst)，固定到提交 `019b424a0509662f3e12fa2205864b195fb84d52`。[来源锁](resources/template/source-lock.json) 记录原文件哈希和桌面适配修改；模板保留 Apache-2.0、相关 MIT 声明及 CSL 内的 CC BY-SA 3.0 声明，见 [模板说明](resources/template/README.md)。Typst 与 Krilla 的补丁保存在 `resources/typst-patches/`，构建脚本保留其上游源码与许可。第三方组件继续遵循各自许可证。
