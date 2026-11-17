# 开发、检查与打包

## 工具链与启动

仓库固定 Node.js 22.22.0、pnpm 11.9.0、Rust 1.100.0。分别以 `.nvmrc`、`package.json`、`rust-toolchain.toml` 为准。macOS 需要 Xcode Command Line Tools；Windows/Linux 需要对应的 Rust、C/C++ 与 Tauri 系统依赖。当前本机验证环境为 Apple Silicon macOS。

```sh
pnpm install --frozen-lockfile
pnpm zufe:compiler:build
pnpm tauri dev
```

编译器脚本下载固定 Typst 0.15.1 与 Krilla 0.8.2 源码归档，核对 SHA-256、应用 `resources/typst-patches/`，编译 `0.15.1+zufe.1`。输出为 `src-tauri/binaries/zufe-typst-<Rust target>`，Windows 带 `.exe`。缓存放在 `.cache/toolchains/`，不提交。源码、补丁与许可证说明见 [编译器来源](../licenses/native-compiler-sources.md)。

只准备这一份专用编译器，不下载 Tectonic、Pandoc 或其他模板。脚本默认当前 Rust host；跨目标构建可设置 `TARGET`，仍需该目标的编译环境。不同平台不能共用同一可执行文件。

`pnpm dev` 仅启动 Vite 前端。它可检查界面，但浏览器没有 Tauri 原生服务，不能据此验收论文保存、字体、原生选择窗口或导出。使用 `pnpm tauri dev` 验证完整应用。

## 字体与本地数据

开发脚本默认 `ZUFE_DATA_DIR=~/.zufe-thesis-dev`。可显式指定另一个测试目录：

```sh
ZUFE_DATA_DIR="/绝对路径/独立测试数据" pnpm tauri dev
```

安装版默认使用 Tauri 的应用本地数据目录。macOS 路径为 `~/Library/Application Support/org.zufe-thesis-toolkit.desktop`；应用设置显示实际论文目录。

```text
应用数据目录/
├── projects/<UUID>/       # 应用创建的论文目录
├── imports/<ID>.json      # 当前格式外部论文的路径登记
├── project-worktree-locks/# 跨进程读写锁
└── fonts.json             # 本机选择的论文字体目录
```

字体配置和项目同属 `ZUFE_DATA_DIR`，开发测试不会写入安装版配置。没有旧目录发现、版本迁移或旧配置变量回退。外部目录导入保留原文件位置，要求当前格式的论文 JSON 和生成文件校验记录。

用户在「设置 → 保存与字体」选择本地字体目录。编译字体查找优先级为：项目 `.zufe/fonts/`、设置所选目录、开发用 `ZUFE_FONT_PATH`、系统字体目录。编辑器按编译器的字体优先级加载所需常规、粗体、斜体及粗斜体字面，用局部 `ZUFE ` 字体别名，不修改应用界面或安装系统字体。

完整模板字体族：`Times New Roman`、`SimSun`、`SimHei`、`KaiTi`、`FangSong`、`LiSu`、`ZUFE Native Math`、`Latin Modern Math`、`Latin Modern Mono 9`、`Latin Modern Mono 12`。缺少字体会影响排版验收；字体必须由本机具备使用权限的来源提供，不进入仓库或安装包。

## 日常检查

```sh
pnpm typecheck
pnpm test
pnpm build
cargo fmt --all --check
cargo clippy -p zufe-thesis-desktop --all-targets --locked -- -D warnings
cargo test -p zufe-thesis-desktop --lib --locked
```

前端测试覆盖编辑器与应用状态；原生普通测试不依赖私有字体。真实模板与编译器测试需要完整字体目录：

```sh
ZUFE_FONT_PATH="/你的字体目录" \
cargo test -p zufe-thesis-desktop --lib --locked -- --ignored

TYPST_BIN="$PWD/src-tauri/binaries/zufe-typst-aarch64-apple-darwin" \
ZUFE_FONT_PATH="/你的字体目录" pnpm zufe:test:template
```

第二条示例适用于 Apple Silicon macOS，其他平台替换二进制文件名。模板回归比较定位标记开关下的页面、5 类型的实名/匿名输出、引用以及合并表格；不能替代真实鼠标键盘操作验收。

CI 只运行前端安装/类型/测试/构建以及原生格式、Clippy、普通测试。原生检查临时禁用打包 sidecar 清单，因此不下载编译器、不加载私有字体，也不产出已验收安装包。真实打包走下列正常配置。

## 本机打包

```sh
pnpm tauri build --debug --bundles app
```

上述是 macOS 调试 `.app`。产物路径为 `src-tauri/target/debug/bundle/macos/ZUFE Thesis Desktop.app`；`.cargo/config.toml` 固定了 target 位置。正式优化构建使用 `pnpm tauri build`，不同平台按 Tauri 配置生成对应安装产物。

bundle 只包括应用、`zufe-typst`、固定学校模板、图标和许可声明。当前没有自动发布、更新下载、签名或公证流程。Windows/Linux 构建与本机交互未验收，不能将 macOS 构建结果作为其通过证据。

打包后应单独核对：学校模板与专用编译器可用、图标正确、缺字体提示与设置生效、新建/编辑/保存/重开/导出/退出可完成。验收应记录实际平台、检查范围与未覆盖项目，不能将本地构建通过等同于跨平台交互通过。

真实字形与输入坐标集成检查（需先构建专用编译器并准备 `.cache/fonts`）：

```sh
ZUFE_NATIVE_TEST=1 pnpm exec vitest run packages/zufe-thesis-editor/src/workbench/page-native.test.ts packages/zufe-thesis-editor/src/workbench/resources.native.test.ts --maxWorkers=1
```

输入验收需要分开记录本地 SVG 更新、浏览器绘制和最终原生排版，覆盖普通输入、组合输入、换行、跨块选择与跨章节拖动。只统计编译时间、只检查 JSON 或只提取 PDF 文本，均不能证明字形落点正确、表格可见或交互流畅。

需要减少本机调试缓存时，可为 Cargo/Tauri 检查设置 `CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_INCREMENTAL=0`，省去调试符号与增量编译缓存；这不替代正式优化构建。
