<p align="center">
  <img src="../resources/brand/app-icon.png" width="80" alt="ZUFE Thesis Desktop 应用图标" />
</p>

<h1 align="center">ZUFE Thesis Desktop</h1>

<p align="center">
  <strong>左边写论文，右边看排版。</strong><br />
  内置浙江财经大学论文模板和排版引擎，在本机写作并导出 PDF。
</p>

<p align="center">
  <strong>下载 Beta 1</strong> ·
  <a href="https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/releases/tag/v1.0.0-beta.1">发行说明</a> ·
  <a href="https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/issues">反馈问题</a><br />
  <a href="https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/releases/download/v1.0.0-beta.1/ZUFE-Thesis-Desktop-1.0.0-beta.1-win-x64.exe"><strong>Windows</strong></a> ·
  <a href="https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/releases/download/v1.0.0-beta.1/ZUFE-Thesis-Desktop-1.0.0-beta.1-mac-arm64.dmg"><strong>Mac&nbsp;(Apple&nbsp;芯片)</strong></a> ·
  <a href="https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/releases/download/v1.0.0-beta.1/ZUFE-Thesis-Desktop-1.0.0-beta.1-mac-x64.dmg"><strong>Mac&nbsp;(Intel)</strong></a>
</p>

![开发版沙箱中的《三天的入馆人数》。左侧是章节大纲，中间是引言，右侧 PDF 显示自动编号的标题、插图和脚注。](assets/workspace.png)

> [!NOTE]
> **想先试写几句？** Beta 1 首次启动时会打开新手教程。上图是开发版，在欢迎页选择「启动沙箱工作区」就能改写范文，退出后自动重置。

## 一、写下第一节

1. **检查字体。** 打开「设置 → 论文字体」。如果缺少中文字体，可在确认使用权限后下载，或导入已有字体。
2. **新建论文。** 支持本科毕业论文、专业实践一和二、硕士及博士学位论文。填好题目和个人信息，封面就会自动排好。
3. **写一段引言。** 在「大纲」中打开「引言」，输入 `## 观察地点`，换行写正文。右侧 PDF 会显示「1.1 观察地点」。拖动章节调整顺序，目录和编号会一起更新。

在正文输入 `@` 就能查找图片、表格、公式和代码。在「文献」里导入 BibTeX 后，用英文方括号引用文献，例如 `[@gateA; @gateB]`。参考文献列表会自动生成。

> [!TIP]
> **插图和引用图号，只差一对花括号。** 在「图片」中导入一张图，命名为「入口示意图」。
>
> - 单独一行写 `{@入口示意图}`，就能放入整张图。
> - 写下 `位置见 @入口示意图。`，图号就会随插图的位置自动更新。

## 二、保存与交稿

按 **Ctrl + S**（Mac 上按 **⌘ + S**）保存，再点「导出 PDF」。导出不会自动保存。备份时请复制整个论文文件夹。

> [!IMPORTANT]
> **盲审前请核对文件。** 如果匿名稿另外生成了评阅表，评阅表仍含真实身份信息。盲审只提交匿名正文 PDF。

<details>
<summary>安装说明与测试版提示</summary>

Windows 版支持 x64。Mac 用户可在苹果菜单的「关于本机」中查看芯片，打开下载的磁盘映像，将应用拖入「应用程序」。

Beta 1 的 Windows 安装包未签名，Mac 版尚未通过 Apple 公证。试用前请备份已有论文。

</details>

---

[贡献指南](CONTRIBUTING.md) · [行为准则](CODE_OF_CONDUCT.md) · [许可](../LICENSE) · [署名](NOTICE) · [第三方声明](THIRD_PARTY_NOTICES.md)
