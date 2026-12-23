# 设计：服务端级联编排接口

## 模块边界

- 共享层 `packages/shared/decision-route.mjs`：路由表 / 分支 / 标签 / 序号 / 推导（前后端单一事实源）。
- 共享层 `packages/shared/cascade-run.mjs`：级联状态机纯函数（前后端单一事实源）。
- 服务端 `services/api/cascade-orchestrator.mjs`：编排循环、内存运行表、停止标记、事件序列（与前端 `runCascade` 同语义）。
- 服务端 `services/api/cascade-nodes.mjs`：节点执行器；把 `{ context, nodeInputs[nodeId], prior, criteriaText }` 合并为既有 `judge*Input` 入参，并读取对应默认标准常量。
- 前端 `apps/web/src/api/assistLocate.ts`：`startCascadeRun` / `fetchCascadeRun` / `stopCascadeRunRequest`。
- 前端 `LlmCascadeDesk.tsx`：默认服务端编排；保留 `runCascadeLocal` 回退。
- 前端 `cascade-judge-nodes.ts`：`buildCascadeNodeInputs(deps)` 同时供本地节点调用与服务端 nodeInputs。

## 接口

`POST /api/assist/cascade/start`

```json
{
  "requestId": "可选",
  "configRevision": "可选（与当前配置 revision 不一致 → 409 config_changed）",
  "entry": "D1 | H4（缺省 D1，其它 → 400）",
  "continueAfterFinding": false,
  "maxFindings": 4,
  "maxSteps": 16,
  "context": {
    "issueBrief": "…", "sessionId": "…", "traceId": "…",
    "stepLabel": "…", "stepIndex": 1, "stepCount": 3, "observationName": "…",
    "sourceContext": {}, "traceStepsJson": [], "sessionNeighborsJson": [], "source": "live|export", "project": "…"
  },
  "nodeInputs": {
    "D1": { "materials": {} }, "H1": { "materials": {} }, "H1A": { "materials": {}, "historyActionBreakdown": {} },
    "H2": {}, "H3": {}, "D2": {}, "H4": {}, "H4E": { "materials": {}, "toolRuntimeBreakdown": {} },
    "E1": {}, "D2S": { "materials": {} }
  }
}
```

返回 `{ "ok": true, "runId": "crun-…", "status": "running" }`。运行在服务端内存表推进；节点执行器按节点把 `context + nodeInputs[nodeId] + prior（上游理由） + 默认标准` 送入既有单节点入口（提示词构建、模型调用、解析、引用核验不变）。

`GET /api/assist/cascade/:runId` → `{ ok, runId, status, run, error, events, createdAt, updatedAt }`；`run` 即共享状态机的 `CascadeRun`。

`POST /api/assist/cascade/:runId/stop` → 置停止标记；循环在节点边界退出，已运行中步骤由 `stopCascadeRun` 剔除。

## 与前端循环对齐的行为

- 每步先 `formatCascadePriorJson(cascadePriorReasons(run, threadId))` 生成 prior，再 `cascadeMarkRunning`。
- `applyCascadeVerdict` 语义完全复用共享实现（askUser → unknown 暂停、no → finding/次要线程、yes/na → 前进、error → paused）。
- D2 判否且非 askUser 且无 sideJudgment → 串行跑一次 `D2S`（异常吞掉不阻断主路）。
- 节点抛错 → error 步骤、`paused`、记录 `error`。
- 达到 `maxSteps` 或无活跃线程 → `done`。
- `current.answers`/`findings`/`sideJudgment` 与前端金样一致（由共享状态机保证）。

## 安装与注入

`localDataPlugin` 新增可选 `cascadeRunNode`（测试注入脚本化执行器）与 `cascadeOrchestrator`；默认使用 `createDefaultCascadeExecutor`，每次节点调用取最新 `assistSettings.getSnapshot().config`（配置重载后新节点生效；请求带 configRevision 且已变化 → 节点抛错、运行暂停）。
