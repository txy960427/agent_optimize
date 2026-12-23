# 验证记录

## TDD 过程

- 先写 `tests/data/session-round-aggregation.test.mjs` 跑红（`roundKindOf` 未导出，SyntaxError），再实现跑绿。
- 冒烟发现窗口缓存路径缺归属字段，补红用例「191 会话详情（窗口缓存路径）」复现后修复（`assignRoundOwnership` 共用），再跑绿。

## 单元测试

- `node --test tests/data/session-round-aggregation.test.mjs`：7 项全过（分类四形态 / 详情归属 / 孤儿碎片 / 列表轮次与轮头输入 / 窗口缓存路径 / 非 191 契约不变 / groupSessions 无标记不变）。
- 根目录 `npm run test:unit`：538 项全部通过，0 失败（2026-12-22）。
- `cd apps/web && npx tsc --noEmit`：通过。

## 线上 API 复验（对 127.0.0.1:4173 既有 dev server，191 项目 f42e37d3）

- 会话列表 `GET /api/local-data/sessions?group=sessions&project=f42e37d3`：受影响会话带 `roundCount`（样例 01a29cec：roundCount=1、traceCount=3、input=轮头输入「我现在有多少个任务 啊」，不再是空）。
- 会话详情 `GET /api/local-data/sessions/01a29cec-…?project=f42e37d3`：轮头 a325e6 `roundKind=head`+`roundFragmentCount=2`；碎片 5a5440/84879b `roundKind=resume`+`roundHeadTraceId=a325e6…`。

## 浏览器冒烟（Playwright msedge 无头，脚本 `%TEMP%/zcode-repro/round-agg-smoke.mjs`）

- 会话列表出现「1 轮 · 2 条」等轮次文案。
- 会话 01a29cec 详情 3 行：轮头行「我现在有多少个任务 啊 +2 续跑」；两条碎片行带「续跑」标（其中一条同时带「异常」标）；最终答案「当前总共有 33 个任务」在最后一条碎片行上且带续跑标。
- 页面无 JS 报错；截图 `%TEMP%/zcode-repro/round-agg-list.png`、`round-agg-session.png`。

## 非 191 回归

- 单测覆盖：非 191 项目（10.8.166.7）会话详情与列表均不带轮次字段，`groupSessions` 对无标记摘要输出不变（无 `roundCount` 字段、input 沿用原口径）。
