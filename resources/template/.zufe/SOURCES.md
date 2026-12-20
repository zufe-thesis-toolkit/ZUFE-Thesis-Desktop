# 来源与许可

模板代码采用 [Apache-2.0](../LICENSE)。本项目复用的 ZUFE-Thesis-Quarto 作者自有代码与案例，经著作权人另行授权以 Apache-2.0 提供。该授权仅涵盖作者有权授权的部分，原仓库已有版本及第三方资源的许可不变。

- 固定页面、版式与校徽依据 [ZUFE-Thesis](https://github.com/sqsssq/ZUFE-Thesis) 迁移，保留 [MIT 许可](../LICENSE-MIT)。
- 五类评阅表依据浙江财经大学原表排版，发布页、原件与摘要见[来源清单](assets/review/sources.json)。
- [GB/T 7714 引用样式](src/styles/gb7714-2015-numeric.csl)保留原作者署名及 CC BY-SA 3.0 声明。
- Docker 启动和字体下载脚本改编自同一 Quarto 扩展。字体来源与校验值见 `.docker/fonts/sources.json`，Core Fonts 许可见 `.docker/fonts/licenses/corefonts.txt`，Latin Modern 随 Debian 的 `fonts-lmodern` 提供。

字体许可独立于模板。写作包不含字体，请勿分发本地含字体镜像或构建缓存。
