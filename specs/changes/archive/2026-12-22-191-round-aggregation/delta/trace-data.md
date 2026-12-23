# trace-data

## 新增

### 6. 191 项目轮次聚合（临时）

仅 Langfuse 项目 10.8.167.191（调试环境）启用：LangGraph 中断续跑（工具授权 HITL）每次续跑生成新 Trace，同一轮问答被拆成多条。呈现层按根输入归类——含 human 消息=轮头（head）；resume 命令对象或仅有非 human 消息=续跑碎片（resume/cont）。会话列表输出轮次数 `roundCount`，会话 `input` 取第一个轮头；会话详情每条 Trace 带 `roundKind`，碎片带归属轮头 `roundHeadTraceId`（前面无轮头的孤儿碎片不归属），轮头带本轮碎片数 `roundFragmentCount`。不合并、不伪造 trace_id，逐条 Trace 仍可下钻与引用；其他项目与本地导出不带这些字段，契约不变。上游打点修复后本聚合自然退化为无碎片场景。（`services/api/langfuse-store.mjs`、`services/api/trace-queries.mjs`）
