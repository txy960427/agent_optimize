# 验证记录（2026-12-22）

本文件只记录本次实际执行过的命令、检查与结果；未执行项不写入通过结论。

## 一、基线与恢复点

- 基线提交：`4c303aa`（已含 `Revert temporary taubench session filter`）。开工前真实单元基线：`npm run test:unit` **542 通过，0 失败**（日志 `tmp/baseline-test-unit-4c303aa.log`）。
- 恢复点：`backups/191-round-20261222-plan-4c303aa.zip`。
  - `sha256sum` = `71e0281c33664eebe4da4da9b028e99fd7519a93b512ddebd9fd7b1ca856bc09`，与 `.zip.sha256` 一致。
  - 隔离目录解压试还原：30 个文件（`snapshot.json` + 29 个改动文件）可读。恢复点不包含 `.env`、业务数据、浏览器记录。
  - 回退口径：先将服务端环境变量切回 `raw` 或移除 `LANGFUSE_191_TRACE_MODE` 并重启 API 服务、刷新页面；需要回滚代码时按恢复点叠加改动文件。禁止整仓重置或清空浏览器存储。

## 二、实现与测试（TDD）

- 新增/修改测试：
  - `tests/data/round-compose.test.mjs`：8 项通过（记录守恒、步骤连续、异常保留、连续主路径不重键、最终输出取最后有效回复、跨条记录号冲突拒绝合并、空成员/缺语义树拒绝与同名/异名段、根摘要耗时累计 2s+3s=5s 且全未知为未记录、`roundKindOf` 四形态、`groupRoundMembers` 轮头/碎片/孤儿/未知）。
  - `tests/data/round-view-switch.test.mjs`：2 项通过（默认/非法为 raw；仅 merged + 项目 ID 精确匹配 `10.8.167.191` 启用）。
  - `tests/data/round-view-store.test.mjs`：8 项通过（合并列表按轮计 1 条且无轮次字段、窗口/直达会话详情合并、detail 整轮 38 条/1 段/3 步/异常在 steps[1]/成员反查同指纹、关键词命中后段仅 1 条、跨 UTC+8 日界窗口仅含后段或前段时补齐整轮且不纳入窗口外无关问答、按轮筛选 1 条/1 条以上与分页不重不漏、孤儿独立、原始模式逐条无 memberIds）。
  - `tests/data/round-identity-scope.test.mjs`：5 项通过（范围漂移判定含模式/项目/指纹/旧记录缺范围；缓存槽位随材料/项目变化；复用时旧记录与其他项目/旧模式不复用，无范围参数保持兼容；v2 版本化键与 v1 共存、旧 v1 键值不被覆盖；v2 坏数据不影响旧记录读取）。
  - 旧 `tests/data/session-round-aggregation.test.mjs`、`tests/data/session-round-view.test.mjs` 已删除；`apps/web/package.json` 的 `test:unit` 清单同步更新。
- 全量单元：`cd apps/web && npm run test:unit` → **553 通过，0 失败**（归档后最终全量，日志 `tmp/phase5-unit-final2.log`；`round-compose.test.mjs` 单测 8 项通过）。
- 类型检查：`cd apps/web && npx tsc --noEmit` → 通过（无输出）。
- 生产构建：根目录 `npm run build` → 退出码 0，`✓ built in 9.47s`（日志 `tmp/phase5-build.log`；仅有 chunk 体积与上游 `use no memo` 提示，无错误）。

## 三、正式页面回归（隔离环境，不访问真实 Langfuse）

命令：`node tests/pages/round-merged-check.mjs`（`apps/web` 脚本 `npm run test:round:merged` 复跑通过）

脚本用 `tests/data/round-fixture.mjs` + `createLangfuseStore({ config:{roundView:{enabled:true}} })` 起临时 mock API，`VITE_USE_API_PLUGIN=0` + 独立临时 Vite 端口与缓存目录，Playwright msedge headless。结果 `passed: true`：

1. 合并视图：会话详情 1 个 `.pt-turn`、0 个 `.pt-frag`、正文无「续跑」「碎片」、`Trace 1 / 1`、输出含「33 个任务」、概览「1 条」；成员 ID `tf2` 进入反查选中轮头；点击「拆解这条 Trace」进入 `.tw`，3 个 `.tw-step`、异常提示存在、无「续跑」。
2. 排查身份隔离：预置 v1 旧单条记录（同主 ID，缺范围）与 v2 其他项目整轮记录；旧链接 `/work/inv-old` 在整轮视图下显示待复核提示（「旧记录缺少必要的证据范围」），不渲染工作区，内存记录未改绑；新旧存储键值与检测前逐字一致；从会话点击拆解新建整轮排查（`traceId=th`、`evidenceKind=round`、`sourceScope=source=live&project=p5`、指纹非旧值），不复用旧记录。
3. 排查身份隔离：预置范围/指纹完全一致的整轮排查，点击拆解复用原记录 `/work/inv-round`。

页面无未捕获异常。`apps/web/test-results/round-merged/merged-timeline.png` 为本次截图产物。

## 四、真实 191 数据验证

- 阶段三/四真实样本冒烟（4273 临时 dev server，环境变量注入 `LANGFUSE_191_TRACE_MODE=merged LANGFUSE_191_PROJECT_ID=f42e37d3`）：会话 `01a29cec-ff07-7165-b81e-e63f5d4cd55f` 详情 1 条、拆解 38 条埋点/1 段/3 步/异常 1、输出含「33 个任务」、无「续跑」；成员 ID 反查同指纹；`.7` 对照 12 条无 `memberIds`；raw 模式 191 回逐条 3 条。`tmp/probe-round-store-real.mjs` 通过。
- 注：4273 临时进程已按要求停止；未改动用户 4173 dev server。

## 五、回退演练（真实 191 只读数据，独立 API 端口）

命令：`node tmp/rollback-drill-191.mjs`（证据 `tmp/rollback-drill-191.json`）

固定样本：甲 `01a29d30-7b8d-77c0-afb5-00e2d6853741`、乙 `01a29cec-ff07-7165-b81e-e63f5d4cd55f`、丙 `01a2775a-6fe9-72b1-9a9f-6e3a10c2f710`。每轮以独立端口启动 `services/api/main.mjs`，切换环境变量（原始=移除，合并=`merged`+`f42e37d3`）。

| 轮次 | 模式 | 甲 | 乙 | 丙 | 切换并验收耗时 | 进程就绪 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | raw | 2 | 3 | 5 | 1611 ms | 591 ms |
| 2 | merged | 1（成员 2） | 1（成员 3） | 2（成员 2+3） | 1956 ms | 539 ms |
| 3 | raw | 2 | 3 | 5 | 1515 ms | 532 ms |
| 4 | merged | 1（成员 2） | 1（成员 3） | 2（成员 2+3） | 1944 ms | 534 ms |
| 5 | raw | 2 | 3 | 5 | 1529 ms | 544 ms |

- 每轮均核对：乙详情 raw 为单条真实记录（18 条埋点、无 `memberIds`）；merged 为主 ID 整轮（3 成员、38 条埋点、3 步）。每轮热缓存二次读取与并发同键读取条数一致。
- 单实例停用至验证通过最长约 1.96 秒，满足 ≤5 分钟目标。
- 旧页签/旧链接：切换通过重启 API 进程生效；旧排查记录与旧页面链接在浏览器隔离用例中验证为待复核只读、不自动改绑；新旧存储键值保持不变。未单独注入跨进程在途请求故障（进程重启会终止旧连接）。

## 六、补充修复（2026-12-22，按真实样本反馈）

- 问题：甲样本 `01a29d30…`（主 ID `7224c2b8…`）中，轮头第 2 步调用 `mcp__job__query_jobs` 后等待授权（tools 批次 `output=null`），真实工具报错在续跑记录开头；组合时续跑把前置工具结果挂在自己的决策步骤上，造成步骤 2 显示「返回为空」、步骤 3 顶工具名与异常。
- 修复（`services/api/round-compose.mjs` 的 `reconcileCrossMemberCalls`）：按真实 `tool_call_id` 将后段成员开头（含 TOOL 记录或内联 tools 结果、以及段级/顶层散记录）的工具结果归回前段发起动作；发起动作改指向真实结果记录、原待授权批次保留为 wrapper；阶段记录、`errorIds`、步骤/循环结束时间与旧循环④同步归位，清理已归位的未分类记录与旧未分类警告；不改记录号、父链与观测对象。新增 2 项组合单测（`round-compose.test.mjs` 共 10 项）。
- 复验：真实样本甲步骤 2 `mcp__job__query_jobs` 报错（真实 TOOL 记录 `3c6c6ae6`，wrapper `ea0e6fba`+`22f9feba`，3.03s）、步骤 3 无动作无异常（1.84s）；乙步骤 1 报错、步骤 2 工具、步骤 3 最终回复；丙第二轮步骤 2 内联工具结果 `3d91ce2e` 归位，未分类 0，旧警告清除。Playwright 实测步骤 2「这一步的决定」显示 `mcp__job__query_jobs 报错` 及真实错误报文。
- 回归：相关子集 25 项通过；正式页面回归 `npm run test:round:merged` 通过；全量 `npm run test:unit` **555 通过，0 失败**（日志 `tmp/final-after-reconcile.log`）；`npx tsc --noEmit` 通过。已重启的 4173 合并模式服务已加载该修复。
- 补充修复：左侧步骤列表原先对相邻步骤的相同工具名去重，导致乙步骤 2 调用同一 `mcp__job__query_jobs` 时不显示工具名（右侧仍显示工具与返回状态）；现改为每步独立显示工具名。正式页面回归新增「所有步骤都显示工具名」断言并通过，实测乙左侧步骤 1、2 均显示 `mcp__job__query_jobs`；时间线拆分结构测试 6 项通过，`npx tsc --noEmit` 通过。
- 补充修复：AI 辅助定位 Trace 时若浏览器 localStorage 配额耗尽，引用索引写入报 `agent-assist-locator-source-indices-v1 exceeded the quota`。现 `archiveLocatorCitation` 在 localStorage 写入失败时回退写入 IndexedDB（`agent-assist-locator-archives` 的 `records` 库，按数据源+项目与 Trace 隔离），回退成功仍标记 `saved` 且不阻断定位；开始排查时通过 `readLocatorCitationsAsync` 合并 localStorage 与回退索引。浏览器检查 `tests/pages/assist-source-storage-check.mjs` 新增配额回退用例（模拟 `QuotaExceededError` 后 `persistence=saved`、可读回、localStorage 无记录）通过；引用存储与定位存储单测 5 项通过；合并视图正式页面回归通过；`tsc --noEmit` 通过。
- 补充修复（通用缓存配额治理）：新增 `apps/web/src/domain/local-cache-storage.ts`，统一「localStorage 优先，配额/权限失败回退 IndexedDB（`agent-tuning-local-cache-fallback` 的 `entries` 库）」，读取时合并本地与回退数据，写入返回实际落点 `local | idb | failed`，连续异步写入串行排队。覆盖定位结果（`agent-tuning-assist-locate-results-v1`）、判断/级联结果（`agent-tuning-assist-results-v1`）、排查记录（`agent-tuning-settle-records-v1` / `v2`）；`usePersistedAssistPanel`、`usePersistedLocateResult`、`LlmCascadeDesk` 改为异步回填（带取消与令牌防晚到覆盖），`AssistJudgePanel`、`AssistLocatePanel`、`LlmCascadeDesk` 及 `App` 保存失败时明确提示刷新后可能丢失。数据来源说明弹窗新增「清理 AI 辅助缓存」入口，只清理定位结果、判断/级联缓存与定位引用索引（含两类 IndexedDB 回退），不删除排查记录与材料快照。
  - 新增单测 `tests/data/local-cache-storage.test.mjs` 6 项通过（本地写入/清理、合并、异步读写、配额+回退不可用返回 failed、并发排队、清理保留排查记录）。
  - 新增浏览器用例 `tests/pages/assist-cache-quota-check.mjs`（`npm run test:assist:sources:quota`）通过：模拟四类键 `QuotaExceededError` 后定位/判断/级联/排查记录均返回 `idb` 且读回正确；恢复本地写入后合并进本地并清理同键回退；清理后三类辅助缓存与定位引用回退为空、排查记录仍在。
  - 回归：全量 `npm run test:unit` **561 通过，0 失败**（日志 `tmp/unit-after-cache.log`）；`npm run test:round:merged` 3 项通过；`tests/pages/assist-source-storage-check.mjs` 与 `tests/pages/assist-cache-quota-check.mjs` 通过；`npm run build` 成功（`✓ built in 8.28s`）；弹窗清理入口实测通过（清理三类键、保留排查记录、页面无异常）。

## 七、规格合并与归档

- 已合并：`specs/trace-data/spec.md`（场景 1 修订、场景 6 替换，含 6.10 冲突拒绝合并/回退逐条口径）、`specs/practice/spec.md`（场景 9）、`specs/assist/spec.md`（场景 7）、`specs/trace-data/contracts/data-contract.md`（v0.10 节）。
- 本变更目录随后整体移入 `specs/changes/archive/2026-12-22-191-round-view-merge/`。

## 八、已知边界

- 跨时间窗补取为有界启发式：仅在窗口内出现续跑/连续碎片，或根记录位于窗口边界 5 分钟内时，对最多 12 个受影响会话补取完整根目录；detail 始终以完整会话根目录确定成员，不依赖该启发式。未补齐时不生成残缺整轮。
- 6.12 的“请求数上限/并发不超过 4”未做逐请求计数自动化断言，现有验证覆盖单条/整轮查询路径、detail 成员补读与同键并发结果一致；该量化统计未在本次记录中给出实测数字。
- 6.4/6.5 中关键词、用户 ID、异常过滤与分页的完整组合矩阵以 store 单元与页面用例覆盖主路径（后段关键词、成员 ID、1 条/1 条以上、翻页不重不漏）；跨页命中同一问的专门浏览器用例未单列。
