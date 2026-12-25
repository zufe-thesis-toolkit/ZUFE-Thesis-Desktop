# ZUFE Thesis Desktop 宣传网站

`gh-pages` 是一个独立的静态站点。[客户端源码](https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/tree/main)在 `main` 分支。

## 本地预览

在仓库根目录运行 `node tools/preview.mjs`，打开[首页](http://127.0.0.1:4173/)。也可以用[项目子路径](http://127.0.0.1:4173/ZUFE-Thesis-Desktop/)检查 GitHub Pages 上的相对链接。预览服务器只监听本机，支持视频分段读取，不提供 `.git`、`release` 和 `output` 目录的内容。

站点无需构建，不设置自定义域名。直接打开 HTML 文件可以阅读手册和播放实录。查看粒子交互时请使用本地预览服务器。

## 页面和资源

| 入口 | 内容 |
| --- | --- |
| [首页](index.html) | 校园横幅、客户端下载、八段功能演示和 [@ 引用示例](index.html#insert) |
| [快速开始](guide.html) | 安装、检查字体、新建论文、写第一节、预览、保存和导出 PDF |
| [参考手册](docs.html) | 分主题实录、写法示例、可下载的练习材料 |
| [语法速查](docs.html#syntax) | 比较正文写法和排版效果，复制示例 |

三个页面使用相同的导航和下载窗口。`css/tokens.css` 定义颜色与间距，`css/base.css` 和 `js/main.js` 管理公共界面、版本和资源线路。首页使用 `home.css`、`home.js` 和 `campus.js`，文档页面共用 `docs.css` 和 `docs.js`。播放器由 `player.css`、`player.js` 和 `demos.js` 提供。

在快速开始和参考手册中按 `/` 搜索标题或正文，按 Enter 打开第一个结果。手机上可用顶部目录和搜索按钮。图表使用模拟数据，练习文件在 [assets/download](assets/download/)。

## 功能实录

将直达参数附在首页地址后可从指定主题开始播放。单独的 GIF 文件也可以嵌入 README。

| 主题 | 直达参数 | GIF |
| --- | --- | --- |
| [论文属性](docs.html#properties) | `?demo=properties#demo` | [properties.gif](assets/gif/properties.gif) |
| [章节管理](docs.html#chapters) | `?demo=chapters#demo` | [chapters.gif](assets/gif/chapters.gif) |
| [简单语法](docs.html#markdown) | `?demo=markdown#demo` | [markdown.gif](assets/gif/markdown.gif) |
| [图片库](docs.html#images) | `?demo=images#demo` | [images.gif](assets/gif/images.gif) |
| [表格库](docs.html#tables) | `?demo=tables#demo` | [tables.gif](assets/gif/tables.gif) |
| [公式库](docs.html#equations) | `?demo=equations#demo` | [equations.gif](assets/gif/equations.gif) |
| [代码库](docs.html#code) | `?demo=code#demo` | [code.gif](assets/gif/code.gif) |
| [文献管理](docs.html#references) | `?demo=references#demo` | [references.gif](assets/gif/references.gif) |

实录来自 v1.0.0-beta.2 客户端中的示例论文。网页播放同一批素材导出的 H.264 视频，桌面版为 1920 × 1120，窄屏或省流模式为 1152 × 672。GIF 为 1200 × 700。禁用 JavaScript 时，可点首页功能名称打开 GIF，手册直接显示 GIF。

- 首页播完一段后进入下一段。参考手册只给当前可见的演示加载视频，并保留各主题的播放位置。开启减少动态效果或省流模式时，点按后才开始播放。
- 点击画面暂停或继续。首页的进度条在当前功能标签下方，手册里的进度条在实录下方。拖动进度条可调整播放位置。聚焦画面或进度条时，左右方向键后退或快进 5 秒。Esc 退出全屏。
- 首页功能栏可以用左右方向键、Home 和 End 切换主题。手册上方的「查看 GIF」可单独打开原始动图。
- 「输入 @，插入或引用」每 3.6 秒切换一次示例。可以手动暂停，也可以点选图片、表格、公式或代码。鼠标悬停在写法或排版效果上时暂停，移开后继续。

## 校园粒子

`js/campus.js` 在浏览器中采样两张下沙校区插画，用 WebGL 2 绘制带方向的高斯粒子。滑过建筑时，粒子跟随指针移动再聚回轮廓。静止、离开横幅或打开下载窗口时停止绘制。无法使用 WebGL、启用减少动态效果、开启省流模式或从本地文件打开时，保留静态插画。

校园插画参考浙江财经大学的[下沙校区风貌](https://www.zufe.edu.cn/zufe2015/zcgk/xyfm1/xsxq.htm)绘制。动效灵感来自 [hect0x7 的作品集](https://github.com/hect0x7/hect0x7.github.io)。

## 更新和检查

公开的 HTTPS 页面优先经 GH-Proxy 加载视频、首帧、插画和示例截图。失败或超时后依次尝试 GHFast 和本站相对路径。下一段优先使用上一次成功的视频线路。样式、脚本、图标、独立 GIF 和练习文件使用本站相对链接。本地预览不经过加速服务。

更新素材时，先提交 `assets/`，再把 `js/main.js` 中的 `revision` 指向包含这批文件的完整提交哈希。保留该提交在公开分支的历史中，供加速站按版本读取。

本地预览使用随站点配置的 [Beta 2](https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/releases/tag/v1.0.0-beta.2)。公开的 HTTPS 站点从 GitHub 读取最新正式版。只有 Windows x64、macOS Apple 芯片和 Intel 三个安装包与 `SHA256SUMS` 齐备时，才更新版本和下载地址，并在本地缓存一小时。接口不可用时保留内置下载地址。加速线路只改变安装包地址的前缀，校验文件始终来自 GitHub。

更新内置版本时，同步核对三个 HTML 入口和 `js/main.js` 中的版本、文件名、大小、签名说明及校验文件。运行 `node tools/check.mjs` 检查页面链接、资源版本、媒体规格和下载文件名，需要 Git 和 ffprobe。运行 `node tools/check.mjs --decode` 还会使用 FFmpeg 完整解码全部视频与动图。

GitHub 标志来自 Octicons，见 [MIT 许可](assets/octicons-LICENSE.txt)。项目许可与署名见 [LICENSE](LICENSE) 和 [NOTICE](NOTICE)。
