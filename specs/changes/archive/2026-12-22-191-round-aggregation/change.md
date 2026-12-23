# 191 项目会话轮次聚合（临时呈现层）

## 为什么改

- 191（调试环境）的 LangGraph 中断续跑（工具授权 HITL approve→resume）每次续跑都生成新 Trace，一轮问答被拆成多条：实测最近 623 条根记录里 111 条 RESUME 碎片、62/267 个会话受影响；碎片行 input 为空、output 重复开场白，而真正的最终答案在碎片上——会话详情与列表都在误导。
- HEAD/CONT/RESUME 启发式已在 191 真实数据上验证：100% 可分类、零孤儿碎片（探针 `tmp/probe-191-rounds.mjs`）。
- 用户拍板：按 TDD 执行，只改造 191 项目；其他项目与本地导出契约不变。

## 影响哪里

- 模块：trace-data（新增验收场景 6）。
- 服务端（仅 191 项目实例生效，按 `projectName === '10.8.167.191'` 开关，照 `hideProbeSessions` 先例）：
  - `services/api/langfuse-store.mjs`：新增 `roundKindOf`（根输入分类：head/resume/cont/null）；`loadWindow` 摘要补 `roundKind`；`pullSession` 逐条补 `roundKind`、碎片补 `roundHeadTraceId`、轮头补 `roundFragmentCount`。
  - `services/api/trace-queries.mjs` `groupSessions`（live/export 共用，向后兼容）：摘要带轮次标记时输出 `roundCount`，会话 `input` 取第一个轮头；无标记时输出不变。
- 前端：
  - `apps/web/src/api/realData.ts`：类型补 `roundKind`/`roundHeadTraceId`/`roundFragmentCount`/`roundCount`（可选字段）。
  - `apps/web/src/pages/cases/SessionCases.tsx`：会话行「N 条」→ 有轮次差时「N 轮 · M 条」。
  - `apps/web/src/pages/cases/SessionCasesDetail.tsx`：碎片行打「续跑」标记，轮头行显示「+N 续跑」。
- 测试：新增 `tests/data/session-round-aggregation.test.mjs`（TDD 先行），并入 `apps/web` test:unit 清单。
- 不合并、不伪造 trace_id；逐条 Trace 仍可下钻、引用、与 Langfuse 交叉核对。上游打点修复后聚合自然退化为无碎片场景。
