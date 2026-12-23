# 任务

1. [x] delta/trace-data.md 新增场景 6（191 轮次聚合口径）
2. [x] TDD 先行：tests/data/session-round-aggregation.test.mjs（分类四形态 / 详情归属 / 列表轮次 / 非 191 契约不变），并入 test:unit 清单，先跑红
3. [x] 服务端实现：roundKindOf + loadWindow/pullSession 打标记与归属 + groupSessions roundCount 与轮头输入，跑绿
4. [x] 前端：会话列表「N 轮 · M 条」、会话详情碎片「续跑」标记与轮头「+N 续跑」
5. [x] test:unit 全绿 + 对 4173 冒烟（切 191 项目验证呈现）
6. [x] 收尾：合并 delta、verification.md、归档

## 过程记录

- 冒烟时发现并修复一个真缺陷：`session()` 优先复用窗口缓存摘要（列表路径只打 `roundKind` 不打归属），导致详情缺 `roundHeadTraceId`/`roundFragmentCount`。补红用例「窗口缓存路径」后抽 `assignRoundOwnership` 共用（浅拷贝，不污染窗口缓存），两条路径统一。
