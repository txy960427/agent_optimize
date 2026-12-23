# 级联编排与诊断路由表下沉服务端

## 为什么改

`specs/changes/2026-12-23-backend-responsibility-audit/analysis.md` 的结论：级联编排、诊断路由表属于后端该承担而由前端承担的职责。本次按其中阶段 1（路由表单一源）与阶段 2（服务端级联编排）先落地第一批：让服务端能独立跑完一轮级联，路由表/状态机前后端共用同一实现，前端只保留展示与人工采纳。

## 做了什么（TDD）

1. **共享路由表**：`packages/shared/decision-route.mjs`（+.d.mts）承载 9 题路由、分支、序号、短名、`decisionTarget`/`deriveDecision`、旁挂定义；`apps/web/src/domain/data.ts` 改为重导出，删除前端副本。
2. **共享级联状态机**：`packages/shared/cascade-run.mjs`（+.d.mts）承载 `createCascadeRun`/`applyCascadeVerdict`/`applyCascadeSideJudgment` 等全部纯函数；`apps/web/src/domain/cascade-run.ts` 改为重导出，原 `tests/data/cascade-run.test.mjs` 保持全绿。
3. **服务端编排**：新增 `services/api/cascade-orchestrator.mjs`（循环、运行管理、停止、事件）与 `services/api/cascade-nodes.mjs`（节点执行器，复用既有 10 个单节点入口与标准常量）。
4. **接口**（`services/api/plugin.mjs`）：
   - `POST /api/assist/cascade/start`：入队，返回 `{ ok, runId, status: "running" }`；
   - `GET /api/assist/cascade/:runId`：运行快照（`status/run/error/events`）；
   - `POST /api/assist/cascade/:runId/stop`：请求停止；
   - 沿用配置版本守卫（409 config_changed）、400（非法 entry）、404（未知 runId）。
5. **前端切换**：`LlmCascadeDesk.tsx` 默认调服务端编排并轮询快照（每 400ms），停止时调用 stop 接口；保留原本地循环 `runCascadeLocal` 作为旧服务/失败时的回退。`cascade-judge-nodes.ts` 抽出 `buildCascadeNodeInputs` 作为 nodeInputs 单一来源，`buildCascadeJudgeNodes` 复用同一构造。
6. **测试**：`tests/data/decision-route-shared.test.mjs`、`cascade-engine-shared.test.mjs`、`cascade-orchestration-api.test.mjs`、`cascade-orchestration-client.test.mjs`（均先红后绿）注册进 `apps/web` 的 `test:unit`。

## 影响范围

- `assist` 模块：新增级联编排接口；单节点接口与提示词/解析/引用协议不变。
- `practice` 模块：级联台的行为等价（同一状态机、同一节点材料输入、同一记录生成条件），仅执行位置从浏览器循环移到服务端。
- 兼容：旧服务无 `cascade/*` 路由时前端自动回退本地循环；旧 localStorage 级联缓存不受影响；不迁移、不覆盖人工排查记录。

## 不在本次

- 材料组装仍由前端构造 `nodeInputs` 发送（服务端按 traceId 自行拆解材料为后续 change）。
- 进度事件默认用轮询（400ms）；SSE/反代配置待评审稿待拍板 #2 确认后再做。
- 运行记录/人工排查记录持久化仍按冻结决策留在浏览器（阶段 3 需拍板）。
