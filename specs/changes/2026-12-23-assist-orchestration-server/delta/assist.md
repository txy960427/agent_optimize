## 新增

### 8. 服务端级联编排

级联核对由服务端按共享状态机（`packages/shared/cascade-run.mjs`）与共享路由表（`packages/shared/decision-route.mjs`）执行，前端只负责展示与人工采纳。

| 编号 | 操作或输入 | 通过标准 |
| --- | --- | --- |
| 8.1 | `POST /api/assist/cascade/start`（带合法 `entry`、`context`、`nodeInputs`） | 返回 `{ ok: true, runId, status: "running" }`；非 `D1/H4` 的 entry 返回 400；`configRevision` 过期返回 409 `config_changed`。 |
| 8.2 | `GET /api/assist/cascade/:runId` 轮询 | 返回运行快照（`status/run/error/events`）；未知 runId 返回 404。 |
| 8.3 | `POST /api/assist/cascade/:runId/stop` | 停止标记生效：不再发起新节点调用，运行中步骤被剔除，run 终态为 `stopped`；未知 runId 返回 404。 |
| 8.4 | 固定输入与 mock 配置下对比服务端编排与前端状态机输出 | 步骤序列、决策、findings（含 primary）、旁挂结论、`cascadeRunKey` 与前端金样一致；D2 判否且非 askUser 时串行旁挂一次且失败不阻断主路；节点异常产生 error 步骤并暂停；达到 `maxSteps` 或无活跃线程即 `done`。 |
| 8.5 | 服务端编排接口不可用（旧服务 404/网络失败） | 前端回退本地循环，行为与改造前一致；旧 localStorage 级联缓存仍可读取，不被覆盖。 |
