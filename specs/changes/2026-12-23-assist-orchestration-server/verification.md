# 验证记录

- 日期：2026-12-23
- 分支：`feat/assist-orchestration-server`
- 范围：路由表与级联状态机下沉共享层、服务端级联编排接口、前端切换与本地回退

## 执行结果

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 全量单元测试 | `npm run test:unit`（仓库根，委托 `apps/web`） | **581 通过，0 失败**（`tests 581 / pass 581 / fail 0`） |
| 前端类型检查 | `npx tsc --noEmit`（`apps/web`） | 退出码 0，0 错 |
| 前端构建 | `npm run build`（仓库根，委托 `apps/web`） | 退出码 0（`✓ built in 10.99s`） |

## 新增测试（先红后绿）

- `tests/data/decision-route-shared.test.mjs`：共享路由表、`decisionTarget`、短名/旁挂/`gateFromVerdicts`、`deriveDecision`、`data.ts` 重导出与源码单一源断言。
- `tests/data/cascade-engine-shared.test.mjs`：共享状态机路径/`askUser` 暂停/停止/旁挂一次、`cascade-run.ts` 重导出来源。
- `tests/data/cascade-orchestration-api.test.mjs`：编排器路径与 prior、D2→D2S 旁挂、停止、异常暂停；插件 `start → 轮询 GET → done`、400/409/404。
- `tests/data/cascade-orchestration-client.test.mjs`：客户端三函数与端点、级联台走服务端+回退+停止、`buildCascadeNodeInputs` 10 节点。

## 既有测试适配

`tests/data/decision.test.mjs`、`tests/data/decision-gate.test.mjs` 原先将 `data.ts` 经 `transformWithOxc` 编译后从 data URL 导入；`data.ts` 改为按包名重导出 `@agent-optimize/shared/decision-route.mjs` 后裸说明符无法解析。两处加载头部改为 Vite `ssrLoadModule`（与 `cascade-run.test.mjs` 既有模式一致），断言未改，加载后关闭 server 避免进程挂起。

## 试用中发现并修复

- 现象：级联台点击"查看AI核对证据"时，弹窗显示"证据不足 / 辅助AI未给出单独理由"，但原始输出里实际有 `decision:"no"` 与 `reason`。
- 根因：`createDefaultCascadeExecutor` 直接调用单节点入口 `judge*Input`，成功结果放在 `response.value`；编排器误读 `response.result`（HTTP 外壳字段），导致 `result` 恒为空对象、决策归 `unknown`、理由为空并触发暂停。
- 修复：`services/api/cascade-nodes.mjs` 改读 `response.value ?? response.result ?? {}`；新增测试"默认节点执行器：读取单节点入口返回的 value"（先红后绿，全量 581 绿）。此前已缓存的旧级联结果仍显示为空理由，点击"重新排查"即走修复后的路径。

## 行为验证要点

- 服务端编排与前端本地循环共用同一份状态机纯函数与路由表，固定输入下路径、findings、旁挂、`cascadeRunKey` 一致。
- 单节点接口、提示词、解析与引用核验协议未改；`nodeInputs` 由 `buildCascadeNodeInputs` 构造，本地与服务端共用来源。
- 旧服务无 `cascade/*` 路由或启动失败时，级联台回退 `runCascadeLocal`；旧 localStorage 缓存不做迁移/覆盖。

## 未做与移交

- 材料组装完全下沉（服务端按 traceId/范围自行拆解 `nodeInputs`）：后续 change。
- SSE 进度与 Nginx 反代缓冲/超时配置：当前用 400ms 轮询，待评审稿待拍板项确认后再做。
- `services/api` 新模块的 `// @ts-check` 纳入类型检查：后续补齐。
- 运行记录持久化（阶段 3）：受冻结决策约束，需另开拍板。
