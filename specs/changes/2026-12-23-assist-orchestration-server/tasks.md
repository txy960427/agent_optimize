# 级联编排与诊断路由表下沉服务端任务

[变更说明](change.md) · [设计](design.md) · [边界审查分析](../2026-12-23-backend-responsibility-audit/analysis.md)

## TDD 步骤

- [x] 红灯：共享路由表测试失败（模块缺失）
- [x] 实现 `packages/shared/decision-route.mjs` + `.d.mts`；`data.ts` 重导出（5 绿）
- [x] 红灯：共享级联状态机测试失败（模块缺失）
- [x] 实现 `packages/shared/cascade-run.mjs` + `.d.mts`；`cascade-run.ts` 重导出（34 绿，含既定测试）
- [x] 红灯：服务端编排器/路由测试失败（模块与路由缺失）
- [x] 实现 `cascade-orchestrator.mjs`、`cascade-nodes.mjs`、`plugin.mjs` 路由与 `cascadeManager`（5 绿）
- [x] 前端客户端 `startCascadeRun`/`fetchCascadeRun`/`stopCascadeRunRequest` + 级联台切换 + 本地回退
- [x] 节点材料输入构造抽为 `buildCascadeNodeInputs`（`buildCascadeJudgeNodes` 复用）
- [x] 新测试注册进 `apps/web` 的 `test:unit`
- [x] 全量 `npm run test:unit`（580 绿）、`npx tsc --noEmit`（0 错）、`npm run build`（成功）、`verification.md`

## 后续（另开 change）

- 材料组装下沉：服务端按 traceId/范围自行拆解材料（当前 nodeInputs 由前端构造）。
- 进度传输：SSE 与 Nginx 反代缓冲/超时配置。
- 运行记录持久化（阶段 3，需先拍板）。
