# 贡献指南

反馈问题、改进使用手册和提交代码都能帮助同学们更顺利地完成论文。参与前请阅读[社区行为准则](CODE_OF_CONDUCT.md)。

## 一、反馈问题

先搜索[已有 Issue](https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/issues)。如果还没有相关记录，请说明以下信息。

- **环境**　「设置 → 关于」中的应用版本、操作系统版本和芯片型号。
- **复现步骤**　从哪个页面开始、点了什么、输入了什么，问题是否每次都会出现。
- **预期和实际结果**　附上报错原文。排版问题请注明论文类型、页码，以及预览和导出的 PDF 是否一致。

> [!TIP]
> 可以用开发版沙箱或空白论文复现。请用虚构内容替换姓名、学号和导师资料，检查截图中的最近记录与文件路径。请勿上传论文原稿、评阅表、字体文件或整个应用数据目录。

## 二、提交修改

从 `main` 新建分支，每次聚焦一个问题。请用中文撰写 PR 标题和正文，说明修改原因、验证结果与未测范围。界面和排版调整请附前后对照，修复问题时尽量补充[回归测试](../tests/)。

[桌面入口](../desktop/)负责启动应用。[工作台](../studio/src/browser/)实现编辑与预览，[文档模型](../studio/src/common/)处理写作语法和资源引用，[本地服务](../studio/src/node/)负责文件、字体与排版。

[内置模板](../resources/template/)来自 [ZUFE-Thesis-Typst 2.0.7](https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Typst/tree/b9c2fba95dc958403607a7e728b31dfdb46f351b)。共用版式请在模板仓库修复后再同步。排版组件和随包字体的版本与校验值见 [runtime-lock.json](../scripts/runtime-lock.json)。

## 三、运行与验证

只改文档时，核对渲染效果、链接和示例即可。开发应用请使用 [指定版本的 Node.js](../.nvmrc)、npm、Python 3 和 C++ 工具链。Mac 需要 Xcode Command Line Tools，Windows x64 需要安装 Visual Studio Build Tools 的「使用 C++ 的桌面开发」组件。

在仓库根目录运行以下命令。首次构建需要联网。

```sh
npm ci --ignore-scripts
npm run dev
```

关闭开发窗口后，按改动范围运行检查。如果只运行类型检查和单元测试，可将 `npm run dev` 换成 `npm run prepare:app`。

| 命令 | 检查内容 |
| --- | --- |
| `npm run typecheck` 和 `npm test` | 类型、语法转换、资源、存储及排版 |
| `npm run smoke` | 在临时用户目录中检查真实窗口、沙箱跟练、保存和导出 |
| `npm run stress -- 24122026 10000` | 按指定种子和轮数复现随机编辑与保存 |
| `npm run stress:gui` | 窗口缩放、中文输入、误操作、异常恢复与沙箱切换 |
| `npm run stress:pdf -- 30` | 导出并回读五种论文类型的 PDF，覆盖匿名稿和评阅表。需先设置测试字体目录 |

<details>
<summary>字体、样稿和窗口测试选项</summary>

- 设置 `ZUFE_FONT_PATH` 指向已获授权的测试字体目录，覆盖字体导入和 PDF 预览、导出。设置 `ZUFE_TEST_FONT_DOWNLOAD=1` 可单独启用联网字体验证。
- 设置 `ZUFE_TYPST_SAMPLE` 指向含 `.zufe/fonts/` 和 `output/pdf/v2.0.7/` 标样的模板仓库，可比对 15 份原生 PDF。核对测试输出中的跳过项。
- 窗口测试前请重新运行 `npm run build`。用 `ZUFE_STRESS_SEED` 复现操作序列，`ZUFE_STRESS_ROUNDS=4` 覆盖四组布局，`ZUFE_STRESS_CYCLES=120` 反复进出沙箱，`ZUFE_STRESS_SHOTS=1` 将截图写到 `output/playwright/`。

</details>

<details>
<summary>本机打包与三平台构建</summary>

- `npm run package` 在 `release/` 生成当前平台的安装包和 SHA-256 校验文件。追加 `-- --dir` 只生成应用目录。用 `node scripts/smoke.mjs "应用可执行文件路径"` 检查打包版本。
- `npm run package:all` 会通过 GitHub CLI 触发 [Desktop checks](workflows/ci.yml)。需要 Actions 写权限、干净的工作区，以及与本地 `HEAD` 一致的远程分支或标签。可追加 `-- --ref <分支或标签>` 指定版本。
- Windows x64、macOS Apple 芯片和 macOS Intel 版分别在原生环境中构建及测试。校验通过的安装包会下载到 `release/runs/<运行编号>/`。此命令不会创建 GitHub Release。
- 发布前把两个 macOS 安装包和 `SHA256SUMS` 上传至同一份草稿。发布正式版或预发布版后，[Homebrew 工作流](workflows/homebrew.yml) 会核对两份安装包的摘要，更新 [tap](https://github.com/zufe-thesis-toolkit/homebrew-tap)。如果缺少文件，补齐后可从 Actions 选择 `main`，输入完整标签手动重试。工作流拒绝降级或替换同版本的安装包。
- 跨仓库写入使用 Desktop 的 Actions 密钥 `HOMEBREW_TAP_TOKEN`，只需授予 `homebrew-tap` 仓库的 Contents 读写权限。
- 对外分发前请核对签名、公证、[项目许可](../LICENSE)、[原始署名](NOTICE)、[第三方声明](THIRD_PARTY_NOTICES.md)和对应源码。更新版本时同步核对[首页](README.md)的界面演示与功能说明。

</details>
