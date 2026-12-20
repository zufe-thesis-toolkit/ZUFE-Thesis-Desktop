# ZUFE Thesis Desktop 第三方组件与来源

应用源码采用 AGPL-3.0-or-later，见 [LICENSE](LICENSE)。早期版本基于 Oleafly，原始署名见 [NOTICE](NOTICE)。以下组件保留各自的许可和署名。

## 桌面与编辑器

| 组件 | 用途与许可 |
| --- | --- |
| [Eclipse Theia 1.78.0](https://github.com/eclipse-theia/theia/tree/v1.78.0) | 桌面工作台。EPL-2.0，上游约定的次级许可为 GPL-2.0-only WITH Classpath-exception-2.0。完整声明及部分源文件的 MIT 许可见 `current/theia-1.78.0/`。Eclipse Theia 是 Eclipse Foundation 的商标。 |
| [Electron 45.4.1](https://github.com/electron/electron/tree/v45.4.1) | Electron contributors、GitHub, Inc.，MIT。Chromium 等组件的声明见 `electron/LICENSES.chromium.html`。 |
| [Monaco Editor 1.144.1](https://github.com/eclipsesource/ms-vscode/tree/monaco_uplift_1.144.1) | Microsoft Corporation，MIT。构建使用 `@theia/monaco-editor-core`。 |
| [Codicons](https://github.com/microsoft/vscode-codicons) | Microsoft Corporation。图标采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，代码采用 MIT。 |
| [React、React DOM](https://github.com/facebook/react) 和 [Lucide](https://github.com/lucide-icons/lucide) | React 采用 MIT。Lucide 采用 ISC，源自 Feather 的部分图标采用 MIT。 |
| [codemirror-lang-typst](https://github.com/kxxt/codemirror-lang-typst)、[Lezer](https://lezer.codemirror.net/) 和 [tex2typst](https://github.com/qwinsi/tex2typst) | Typst 语法解析与数学公式转换，依次采用 Apache-2.0、MIT、Apache-2.0。 |
| [KaTeX](https://github.com/KaTeX/KaTeX) | 编辑区公式与悬停预览，MIT。 |
| [PDF.js](https://github.com/mozilla/pdf.js) | Mozilla，Apache-2.0。随附的标准字体、图像解码器及 WebAssembly 组件保留各自的许可。 |

## 排版和本地版本管理

- [Typst 0.15.1](https://github.com/typst/typst/tree/v0.15.1) 采用 Apache-2.0。随官方编译器保留 `typst/LICENSE` 和 `typst/NOTICE`。[PDF 导出模块](https://github.com/typst/typst/blob/v0.15.1/crates/typst-pdf/Cargo.toml) 使用 [Krilla 0.8.2](https://github.com/LaurenzV/krilla/tree/3ffdf0588cf98050aad6edba51ca70162e1fb5b5)，采用 MIT 或 Apache-2.0。
- [Tinymist 0.15.14](https://github.com/Myriad-Dreamin/tinymist/tree/v0.15.14) 由 Myriad Dreamin、Nathan Varner 和贡献者开发，采用 Apache-2.0。扩展附带 `plugins/tinymist/extension/LICENSE.txt`。
- [ZUFE-Thesis-Typst 2.0.7](https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Typst/tree/v2.0.7) 采用 Apache-2.0。固定页面和学校资源的来源见模板内的 `.zufe/SOURCES.md` 与 `LICENSE-MIT`。GB/T 7714 引用样式保留牛耕田、Zeping Lee 的署名、修改说明及 [CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) 许可。
- [Git 2.56.1](https://github.com/git/git/tree/03b41523c576f26ad34085378717a0c1b287470f) 作为独立程序运行，采用 GPL-2.0-only，见 `current/git-2.56.1-COPYING`。构建脚本和依赖版本见 [dugite-native v2.56.1-1](https://github.com/desktop/dugite-native/tree/v2.56.1-1)。macOS 仅取该发行包中的 Git 主程序。Windows 发行包包含 [MinGit](https://github.com/git-for-windows/git/tree/v2.56.1.windows.1)、[Git LFS](https://github.com/git-lfs/git-lfs/tree/v3.8.1) 和 [Git Credential Manager](https://github.com/git-ecosystem/git-credential-manager/tree/v2.9.1)，其附加许可随二进制目录保留。

## 论文字体

### Times New Roman

当前本机非商业测试构建在 `runtime/font-packages/` 中保留 Microsoft TrueType Core Fonts for the Web 的完整原版 `times32.exe` 和原文许可协议 `corefonts.txt`。安装包沿用原始文件名，内容未修改。用户可在「设置 → 论文字体 → 内置字体」离线阅读许可原文。应用固定使用随包版本。

应用首次准备字体或需要重建缓存时，在本机校验 `times32.exe` 的 SHA-256，只解出常规、粗体、斜体和粗斜体四个固定文件，并逐一校验。应用不运行该 Windows 安装程序，也不向系统安装字体。解出的字体仅保存在本机应用数据目录。安装包来源和校验值见源码仓库的 `scripts/runtime-lock.json`，文件清单和校验逻辑见 `studio/src/node/times.ts`。

Microsoft 的[最终用户许可协议](https://corefonts.sourceforge.net/eula.htm)要求分发时保留完整副本、版权与商标声明并附上协议，禁止单独或随其他产品以营利为目的分发。其[字体分发 FAQ](https://corefonts.sourceforge.net/faq8.htm)也说明了保留原始文件名、原始格式及商业产品使用方面的限制。对外发布前应核对实际分发方式，商业分发需另行确认授权。

### Latin Modern

应用内置 Latin Modern Mono 9、Latin Modern Mono 12 和 Latin Modern Math，另附 Latin Modern Sans 10 供模板示例图使用。四种字体的来源均锁定为内置版本。Sans 10 在设置页标为可选，不计入九种必需字体。`runtime/font-packages/` 保留 CTAN 的 [Latin Modern 2.005](https://ctan.org/pkg/lm) 和 [Latin Modern Math 1.959](https://ctan.org/pkg/lm-math) 完整原包 `lm.zip`、`lm-math.zip`。`runtime/fonts/` 中的 OpenType 字体附有各包原始 GUST Font License。

### 中文字体

宋体、黑体、楷体、仿宋和隶书不随安装包分发。请优先使用已有授权的本机字体。确认有权使用后，用户可在「设置 → 论文字体」导入字体文件夹，或按需下载缺失项。宋体、黑体、楷体和仿宋的下载来源为 Microsoft 字体服务，隶书来自模板指定的第三方镜像 [wuhongyi/fonts](https://github.com/wuhongyi/fonts/tree/e8383f638f73a30263ad48511b13f10fb468bdc1)。下载程序按固定文件大小和 SHA-256 校验下载内容，具体清单见源码仓库的 `studio/src/node/font-download.ts`。来源和校验信息本身不授予字体使用或再分发权。

应用将导入和下载的字体保存在本机应用数据目录，建立论文版本时不加入这些字体或项目 `.zufe/fonts` 中的字体。

## 构建和分发

在准备好 Electron 和原生组件后运行 `node scripts/notices.mjs`。脚本按 `package-lock.json` 汇总本平台实际安装的生产依赖及原生模块，在 `runtime/licenses/` 输出 `npm.txt` 和配套声明。上文中以 `current/`、`electron/`、`typst/` 和 `plugins/` 开头的许可文件路径以该目录为基准。脚本会复制源码仓库的 `licenses/current/` 目录。仓库的 `licenses/` 顶层另存 KaTeX、Typst 和 Krilla 的许可与声明。

发布二进制时应保留上述声明，并与发行包一同提供匹配的应用、Git 及相关组件的对应源码和构建脚本。上游链接用于追溯版本。
