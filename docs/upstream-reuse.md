# 上游源码复用

当前应用已基于 **完整 Oleafly 源码**运行，旧的 DOM 工作区移植说明不再描述当前实现。

请参阅 [实际源码映射与固定提交](upstream-source-map.md)、[当前架构](architecture.md) 和 [上游原应用架构](upstream-oleafly-architecture.md)。源码核对脚本仍为 `node scripts/sync-upstreams.mjs`；它只读取固定克隆或取得临时副本，不自动覆盖当前 fork。
