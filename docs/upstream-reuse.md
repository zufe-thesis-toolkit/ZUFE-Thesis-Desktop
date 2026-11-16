# 上游复用

本项目是 Oleafly 源码派生的学校论文编辑器，保留其共享界面组件、工具栏布局、设置呈现和 PDF 查看器，删除不在论文 MVP 范围内的平台模块。

实际来源和路径以 [源码复用表](upstream-source-map.md) 为准；运行模块以 [架构](architecture.md) 为准。固定源码可用 `node scripts/sync-upstreams.mjs` 核对。该脚本不自动升级或覆盖当前应用。

剪枝不改变原文件的版权和许可归属；[NOTICE](../NOTICE)、[LICENSE](../LICENSE) 与第三方声明继续保留。
