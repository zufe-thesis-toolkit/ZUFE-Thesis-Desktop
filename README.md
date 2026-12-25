# ZUFE Thesis Desktop 宣传页

`gh-pages` 分支是一个独立的静态站点。客户端和使用手册在 [main](https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/tree/main)。

## 本地预览

在仓库根目录运行 `node tools/preview.mjs`，打开 [本地首页](http://127.0.0.1:4173/)。也可以直接打开 `index.html`。预览服务支持视频分段读取和 [GitHub 项目子路径](http://127.0.0.1:4173/ZUFE-Thesis-Desktop/)，不会提供 `.git`、`release` 或 `output` 目录中的文件。

页面不需要构建。站点使用相对路径，不指定自定义域名。

## 功能演示

| 主题 | 直达参数 | 带步骤字幕的 GIF |
| --- | --- | --- |
| 论文属性 | `?demo=properties#demo` | [properties.gif](assets/gif/properties.gif) |
| 章节管理 | `?demo=chapters#demo` | [chapters.gif](assets/gif/chapters.gif) |
| 简单语法 | `?demo=markdown#demo` | [markdown.gif](assets/gif/markdown.gif) |
| 图片库 | `?demo=images#demo` | [images.gif](assets/gif/images.gif) |
| 表格库 | `?demo=tables#demo` | [tables.gif](assets/gif/tables.gif) |
| 公式库 | `?demo=equations#demo` | [equations.gif](assets/gif/equations.gif) |
| 代码库 | `?demo=code#demo` | [code.gif](assets/gif/code.gif) |
| 文献管理 | `?demo=references#demo` | [references.gif](assets/gif/references.gif) |

将参数附在首页地址后即可从头播放对应演示。「简单语法」演示标题、加粗、斜体和行内代码。「文献管理」先演示单篇引用，再演示多篇合并，两次都会放大 PDF 上标。

- 画面来自 v1.0.0-beta.2 客户端中的示例论文。图表使用模拟数据。`demos.js` 保存步骤起始时间和字幕。
- 正常播放使用 `assets/mp4` 下的 H.264 视频。窄屏或省流模式使用 `assets/lite`。`assets/poster` 保存首帧。开启减少动态效果或省流模式时，等待用户点击再播放。
- `assets/gif` 可供 README 使用。网页里点击「查看 GIF」即可打开对应原图。浏览器禁用 JavaScript 时，功能标签直接链接到 GIF。
- 步骤列表只读，当前步骤随画面高亮。点击画面暂停或继续，拖动进度条调整位置。每段结束后自动进入下一段。
- 功能标签支持方向键、Home 和 End。聚焦视频或进度条时，用左右方向键后退或快进 5 秒。Esc 可以退出全屏。

## 首页动效

拖动粒子书可以旋转视角，松开后回到原位。切换功能时，粒子会聚成该功能对应的造型。滚动到播放器时，粒子散到两侧。全屏播放和页面隐藏时会暂停绘制。

`particles.js` 使用 WebGL 2 和高斯衰减的点精灵绘制程序生成的三维点云，不需要另行下载模型。浏览器无法使用 WebGL、开启减少动态效果或省流模式时，页面使用 `assets/ink-book.webp` 静态插画。粒子交互的灵感来自 [hect0x7 的作品集](https://github.com/hect0x7/hect0x7.github.io)。

## 资源和安装包

公开的 HTTPS 页面优先由 GH-Proxy 加载演示视频、首帧和校园插画。出错或长时间没有数据时，依次改用 GHFast 和本站相对路径。下一段优先使用上次成功的线路，失败时仍会尝试其余线路。脚本和样式始终从本站加载。本地预览只使用本地媒体。

更新素材时，先提交 `assets/`，再把 `site.js` 中的 `revision` 改为包含这批资源的完整提交哈希，避免加速站缓存旧文件。保持这次提交在公开分支的历史中。用 `node tools/check.mjs` 检查资源版本、媒体格式、步骤时间和下载文件名，检查命令需要 Git 和 ffprobe。

安装包使用 [Release](https://github.com/zufe-thesis-toolkit/ZUFE-Thesis-Desktop/releases) 的具体版本地址。更新版本时，一并核对 `index.html` 中的说明链接、安装包文件名和大小、签名状态及 `SHA256SUMS` 链接。两条加速线路只给下载地址加前缀，校验文件始终指向 GitHub。

## 署名

校园插画参考浙江财经大学的[下沙校区风貌](https://www.zufe.edu.cn/zufe2015/zcgk/xyfm1/xsxq.htm)绘制。GitHub 标志来自 Octicons，见 [MIT 许可](assets/octicons-LICENSE.txt)。项目许可与署名见 [LICENSE](LICENSE) 和 [NOTICE](NOTICE)。
