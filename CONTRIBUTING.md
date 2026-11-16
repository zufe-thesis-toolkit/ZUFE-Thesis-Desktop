# 开发协作

请先阅读 [开发说明](docs/development.md) 与 [模块边界](docs/architecture.md)。应用只提供当前学校论文工作区；界面复用 Oleafly，编辑核心参考 typst-wysiwyg。

修改应同时包含相关行为验证；运行 `pnpm typecheck`、`pnpm test`、`pnpm build`，原生改动还需运行 Cargo 格式、Clippy 与单元测试。真实排版回归使用本机授权字体，不将字体或真实论文提交到仓库。

当前属于未发布的 MVP，不维护旧试验格式迁移。提交遵循 Conventional Commits；功能变更、对应测试与文档按同一逻辑组织。保留上游许可证与来源记录。
