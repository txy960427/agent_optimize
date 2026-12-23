# 诊断职责前后端边界审查（分析）

- 日期：2026-12-23
- 性质：只读审查，不改代码。承接 2026-12-17 评审稿 2.1「诊断能力与 Web UI 耦合」，回答「后端该承担而前端做了的到底是什么、依据是什么、怎么改、怎么验收」。
- 审查基线：`HEAD = 4c303aa` + 当前工作区未提交改动（39 个已改文件、30 个未跟踪条目），以 2026-12-23 磁盘上的实际代码为准。
- 交叉引用：`specs/changes/2026-12-17-assist-evolution-review/analysis.md` §2.1、§3.6、§4、§6。

---

## 〇、结论摘要

1. **问题成立，且集中在四类职责**：诊断**编排**（级联循环、状态机、旁挂触发）、**诊断规则/路由**（判断树、节点顺序、出口）、**材料拆解与组装**（Trace → 各节点材料、公共情境）、**结果采纳与持久化**（级联运行状态、定位结果、排查记录）。这些目前主要在前端；服务端只做「只读数据查询 + 单节点无状态推理 + 统一配置」。
2. **服务端现状是「单节点能力」，不是「诊断引擎」**：12 个辅助接口都是「一次请求 = 一个节点的一次推理」，没有编排、没有跨请求状态、不落盘（唯一写盘是 `data/assist-settings/config.json`）。级联是把 12 次调用拆成浏览器里的 `while` 循环逐步打 HTTP 完成的。
3. **判定不是一刀切**：
   - **明确错配（应下沉）**：级联编排、诊断路由表、材料组装、定位流程编排、级联/定位/判断运行状态的持有。依据是「能否脱离浏览器复用」（评审稿 2.1）与「单一事实源」。
   - **明确是前端本分（不动）**：人工判断表单、草稿/提交分离、引用展示与原文定位、滚动/选中/弹窗、工作台步骤交互、导出格式化。
   - **受现行冻结决策约束（先拍板再动）**：把**人工排查记录/定位结果**迁到服务端。`docs/product/PRODUCTION-MIGRATION-PLAN.md:7-10,264,270` 明确冻结了「服务端调查数据库 / 账号体系下的调查同步 / 完整 raw 默认落盘」，解冻条件是「同一调查多人接力」或「审计要留服务端底稿」。需要区分「引擎运行记录」与「人工排查记录」：前者给巡检/测评/Debug/IDE 复用，不违反冻结；后者属于冻结范围。
4. **改动分 3 个可独立上线的阶段 + 1 个需拍板阶段**：阶段 0 基线金样与契约；阶段 1 材料组装与路由表下沉；阶段 2 服务端级联编排接口；阶段 3（需解冻/拍板）运行记录与持久化。全部遵循「只搬不改」：不改判定口径、不改提示词正文、不以真实模型输出做搬迁验收（mock 金样 + 字节一致性）。

---

## 一、审查范围与方法

- **服务端**：`services/api` 全部模块（路由、单节点入口、配置 store、数据层、HTTP 层）。
- **前端**：`apps/web/src` 的 `domain/`、`api/`、`pages/work/`、`pages/cases/`、`components/`、`app/`。
- **共享层**：`packages/shared`（提示词与解析、材料摘要、引用协议、配置编译）。
- **依据文档**：`specs/`（现行规格、契约、有效决策）、`docs/product/`（现行部署/存储边界与沿革）、`specs/changes/2026-12-17-assist-evolution-review/`。
- 方法：逐文件读代码核对职责与行号；「应然」判断使用五条依据（见第三节 3.1），并区分「现行规格/冻结决策」与「历史设计描述」。
- 局限：真实模型输出不可作为迁移验收（非确定性）；本文不做性能/成本评测，也不修改提示词。

---

## 二、现状：谁在做什么（代码事实）

### 2.1 服务端实际承担的职责

| 职责 | 代码位置 | 说明 |
| --- | --- | --- |
| 只读 Trace 数据服务 | `services/api/plugin.mjs:307-329`；`langfuse-store.mjs`；`export-store.mjs`；`trace-queries.mjs`；`round-compose.mjs` | `/api/local-data/*` 全部 GET：manifest、Trace 列表/详情/原始、会话、案例、工具参数示例；凭据只在服务端；实时（Langfuse）与离线导出两种源；整轮视图组合是内部开关行为 |
| 单节点 AI 辅助推理（12 个接口） | `services/api/plugin.mjs:174-221, 295-299`；`assist-locate.mjs:145-186, 301-473` | 10 个判断路由 + 2 个定位路由。每个入口：校验入参 → 材料摘要 → 来源登记 `prepareSourceBundle` → 提示词构建（统一配置可覆盖）→ 调 LLM（或 mock）→ 解析 → 引用核验 → 返回结果 + `citationContext` + `prompt` + `raw` |
| 定位·会话取数 | `services/api/plugin.mjs:198-220` | 12 个接口中唯一由服务端按 `source/project/sessionId` 读数据源补材料的入口 |
| 统一 AI 配置持久化 | `services/api/assist-settings-store.mjs:10-15, 119-151` | `data/assist-settings/config.json`（可 `ASSIST_SETTINGS_PATH` 覆盖）：`active/draft` 双槽、草稿保存→重新加载生效、revision 指纹并发守卫（`plugin.mjs:119-125`）、schema v1/v2→v3 迁移（`packages/shared/assist-settings.mjs:191-278`）、密钥不回显 |
| 运行安全边界 | `services/api/http.mjs:46-138`；`plugin.mjs:331-345` | `GATEWAY_TOKEN`（保护 `/api/local-data` 与 `/api/assist`）、按客户端限流、请求超时、requestId 日志、错误信息脱敏 |
| 调试台只读代理 | `services/api/plugin.mjs:242-253`；`debug-console.mjs:17-65` | `/api/debug-console/{healthz,state,mode-catalog}` 透传到部署侧只读接口 |
| 只读进程内缓存 | `langfuse-store.mjs:150-159, 346, 469`；`export-store.mjs:45-51` | 窗口/会话/Trace/身份语料/文件签名缓存，重启即失效 |

**服务端明确没有承担的**：

- 没有级联编排接口/状态机/队列/续跑（`services/api` 中 `cascade` 仅出现在 `http.mjs:5-6` 注释与透传字段 `cascadePriorJson` 上；`assist-locate.mjs:127`）。
- 没有排查记录 / 定位结果 / 判断结果 / 级联运行的存储或接口（`plugin.mjs:139-149` 只返回本次响应，不保存）。
- 没有材料组装职责：10 个判断节点的 `materials` 与 `locate-step` 的 `steps` 全部由前端请求体传入（`plugin.mjs:152-197`）；服务端仅在未传 `materials` 时用 `summarize*` 兜底（`assist-locate.mjs:359-473`），H2 额外把配置里的 `assemblySpecText` 并入材料（`:397-402`）。
- 唯一写盘是 `assist-settings-store.mjs:52-65`（配置文件）；无数据库、无日志文件、无缓存文件。

### 2.2 前端实际承担的职责

| 职责 | 代码位置 | 说明 |
| --- | --- | --- |
| 诊断规则/路由表 | `apps/web/src/domain/data.ts:36-49, 100-113, 149-157, 163-188, 51-69` | `decisionNodes/decisionBranches`（9 题主路由）、`decisionTarget`、`deriveDecision`、`decisionQuestionIndex`、旁挂定义。级联、决策台、学习页图（`pages/learn/decision-explorer-data.ts:75-77`、`DecisionDiagram.tsx:386-388`）共用这一份 |
| 级联编排状态机 | `apps/web/src/domain/cascade-run.ts:97-125, 316-480, 482-490, 497-527, 205-214, 222-248, 185-198` | `createCascadeRun`（默认 `maxFindings:4`、`maxSteps:16`）、`applyCascadeVerdict`（askUser→unknown 暂停、no→对象/次要线程、yes/na→下一问）、`applyCascadeSideJudgment`、`cascadeActiveWork`、`cascadePriorReasons`、`cascadeRunKey`、`cascadeRecordDue`、`cascadeFindingSource` |
| 级联循环与副作用 | `apps/web/src/pages/work/LlmCascadeDesk.tsx:389-482, 326-349, 285-324, 351-387, 435-453, 519-574, 576-602` | 浏览器内 `while` 循环：取活跃线程 → 标 running → 调节点 HTTP → 应用判定 → 写本地缓存；D2 判否后串行跑一次旁挂；结束/停止后 `applyFindingsToInvestigation` 自动写记录、`deskSettleRecord` 构造记录视图 |
| 节点规格表（材料 + 调用 + 读决策） | `apps/web/src/domain/cascade-judge-nodes.ts:151-300, 304-321` | 9 个节点的 `run(common)`：现拼 `summarize*` 材料 + 调 `api/assistLocate.ts` 的客户端函数 + `readDecision`；无专用节点时 `stubNodeVerdict`（`:87-104`） |
| 单节点判断面板 | `apps/web/src/pages/work/assist-judge-specs.ts:142-182, 227-468`；`AssistJudgePanel.tsx:93-307`；`PracticeDecision.tsx:168-183, 307-390, 214-299` | 10 个面板规格（材料构造、调用、落库映射）；结果应用分 `gate/draft/secondary` 三通道；引用可采纳性判断；引用快照保存 |
| 材料拆解与构建（请求前） | `apps/web/src/domain/decision-desk-input.ts:75-90, 138-165, 208-228, 320-464`；`decision-desk-judge.ts:84-211, 338-737`；`decision-desk-evidence.ts:177-296`；`practice-judge-deps.ts:33-139`；`pages/work/trace-timeline-steps.ts:61-108` | 从 Trace 详情（observations/input/output）拆出 `inputBreakdown/historyBreakdown/decisionBreakdown/executionBreakdown/...`；公共情境 `traceStepsJson/sessionNeighborsJson/cascadePriorJson`（`LlmCascadeDesk.tsx:285-324`、`PracticeDecision.tsx:318-334`） |
| 定位流程编排 | `components/AssistLocatePanel.tsx:52-104, 141-205, 229-278, 309-387`；`pages/cases/SessionAssistLocate.tsx:40-98`；`pages/work/TraceAssistLocate.tsx:49-118`；`pages/work/TraceTimeline.tsx:99-113, 240-317, 670-700`；`pages/work/PracticeWorkbench.tsx:40-54`；`domain/trace-confirm-payload.ts:44-104` | 定位·会话只发 `sessionId/issue`（服务端取数），定位·步骤在前端构 steps 摘要后发；定位结果应用/候选切换/引用归档；`stage` 推进与「定位→排查」页间衔接 |
| 工作台阶段状态机 | `domain/data.ts:190-197`；`app/App.tsx:59-65, 118-119`；`domain/investigation-store.ts:19-34`；`domain/evidence-scope.ts:29-63, 102-106` | `stage 0-4`、`practice{reviewMode,drafts,cascadeAppliedKey,...}`、`timeline`；`stage>=3` 时每次 `update` 整份写入排查记录槽；旧记录复用要求三要素一致 |
| 浏览器持久化体系 | `domain/settle-record-storage.ts:11-13, 112-180`；`assist-result-storage.ts:46-71, 147-476`；`assist-locate-result-storage.ts:29-30, 115-224`；`assist-source-storage.ts:11-48, 135-245`；`local-cache-storage.ts:99-171`；`packages/shared/assist-locate-step.mjs:14, 307-336` | 主存 localStorage + 配额失败回退 IndexedDB，见 2.4 |

### 2.3 一条判断请求的实际链路（现状）

```text
Trace 详情（服务端只读）
  → 前端拆解/摘要（decision-desk-* / practice-judge-deps / shared summarize*）
  → 前端把 materials + 公共情境 + 问题 + 上游理由 JSON 放进每个节点的 HTTP 请求
  → 服务端单节点：配置标准覆盖 + 来源登记/编号 + 组装 system/user + 调 LLM（或 mock）+ 解析 + 引用核验
  → 前端展示 → 前端决定是否可采纳/写入草稿或答案（emitApply / applyResult）
  → 前端 localStorage/IndexedDB 缓存与落库
```

- 级联把上面前三步重复最多 9 次 + 旁挂 1 次；每个节点重复传公共情境与材料（评审稿 §1.2 已指出）。
- 只有 `locate-trace` 由服务端从数据源重新取会话 traces（`plugin.mjs:198-220`），`locate-step` 的 `steps` 也是前端先构造（`trace-timeline-steps.ts:61-108`），服务端再走一次 `summarizeStepsForAssist`（`assist-locate.mjs:341`）。

### 2.4 数据与持久化归属（现状）

| 数据 | 位置 | 代码 |
| --- | --- | --- |
| 统一 AI 配置（提示词/模型/标准） | 服务端 `data/assist-settings/config.json` | `assist-settings-store.mjs:10-15` |
| 原始 Trace/会话/案例 | 服务端只读（Langfuse 或 `data/*.json`），不写回 | `plugin.mjs:307-329` |
| 排查记录（人工判断、依据、候选、结案） | 浏览器 localStorage `agent-tuning-settle-records-v1/v2` + IDB 回退 | `settle-record-storage.ts:11-13, 153-180` |
| 判断/级联结果缓存 | `agent-tuning-assist-results-v1` + 回退 | `assist-result-storage.ts:46, 429-476` |
| 定位结果缓存 | `agent-tuning-assist-locate-results-v1` + 回退 | `assist-locate-result-storage.ts:29, 201-224` |
| 定位引用索引 | `agent-assist-locator-source-indices-v1` + IDB `agent-assist-locator-archives` | `assist-source-storage.ts:11-48, 91-114` |
| 引用材料正文快照 | IDB `agent-assist-source-snapshots` | `assist-source-storage.ts:172-211` |
| 通用配额回退库 | IDB `agent-tuning-local-cache-fallback` | `local-cache-storage.ts:99-171` |
| 问题与预期（最近一次） | `agent-tuning-assist-issue` | `packages/shared/assist-locate-step.mjs:14, 307-336` |
| 级联过程（逐步决策、模型 raw） | 页面内存（刷新即丢，只有写入排查记录后保留结论） | `LlmCascadeDesk.tsx:111-162`；`DEMO-STORAGE.md:38-45` |

- 跨设备唯一手段：引用 bundle 导出/导入 JSON（`assist-source-storage.ts:213-245`、`SettleRecordModal.tsx:115-136`）与排查摘要 Markdown 下载（`decision-desk-settle.ts:522-574`）。排查记录本身不可跨设备。
- `local-cache-storage.ts` 仅做「localStorage 优先 / IDB 回退」，无 TTL、无容量上限。

### 2.5 审查中发现的边界相关附带问题

1. **双份材料管线**：`LlmCascadeDesk.tsx:171-262` 内联构造 breakdown，与 `practice-judge-deps.ts:33-139` 重复，且 H4 上游理由来源不同（级联取 run 步骤理由，决策台取草稿/记录）。两处需同步演进，是「组装应单一来源」的直接证据。
2. **级联缓存键未带材料 scope**：单节点面板与定位缓存用 `scopedDataScope(scope)`（`usePersistedAssistPanel.ts:49-84`、`usePersistedLocateResult.ts:38-74`），但 `LlmCascadeDesk.tsx:126-131` 写缓存未传 dataScope，退回 `sourceQuery()`（`assist-result-storage.ts:441-442`）——材料/问题变化后级联槽会复用/覆盖。
3. **服务端材料并非完全透传**：判断标准（criteriaText）被服务端配置覆盖（`assist-locate.mjs:149-151`）、H2 装配标准被并入材料（`:397-402`）、`locate-step` 摘要二次归一（`:341`）；「材料构造」现在实为前后端共担。
4. **两处早期文档与冻结决策冲突**：`docs/product/SOP.md:164`「服务器保存调查状态与人工答案」、`specs/trace-data/contracts/data-contract.md:98`「服务端仍需保存调查、事件/版本、证据引用和访问权限」——均为早期设计表述，与现行 `PRODUCTION-MIGRATION-PLAN.md:7-10,264,270` 的冻结决策不符，审查与后续规格应以冻结决策为准。

---

## 三、判断：到底谁负责，依据是什么

### 3.1 判定使用的五条依据

| 代号 | 依据 | 说明 |
| --- | --- | --- |
| A 复用入口 | 给定能力能否脱离浏览器/单页被 Debug、测评、IDE、巡检、CLI 复用 | 评审稿 §2.1、§3.6；`specs/docs/module-overview.md` 的模块分工 |
| B 状态生命周期 | 该状态是否需要跨页面、跨刷新、跨设备、跨入口 | 评审稿 §1.2、§2.1；`specs/practice/spec.md:45-54`、`specs/assist/spec.md:41-42` |
| C 数据所有权与安全 | 原始数据/凭据/配置归谁持有；谁只能只读 | `specs/trace-data/spec.md:5,19,23`；`specs/assist/spec.md:23`；`node-contract.md:310-318` |
| D 单一事实源 | 规则/口径是否必须由一处定义、多处引用，禁止两套实现 | `specs/AI_DEV_SPEC.md:55`「同一份信息只维护一处」；双份管线事实（2.5.1）；`module-overview.md:16-17` |
| E 现行规格/冻结决策 | 是否与现行 `spec.md`/契约/有效决策/冻结项冲突；冲突须先改决策 | `specs/**`；`docs/product/PRODUCTION-MIGRATION-PLAN.md`；`DEMO-STORAGE.md`；`assist/decisions/` |

### 3.2 职责归属判定表

| # | 职责 | 现在谁做（依据位置） | 应该谁做 | 判定 | 主要依据 |
| --- | --- | --- | --- | --- | --- |
| 1 | **级联编排**（循环、节点顺序、状态机、停/续、旁挂触发、finding 归因、是否生成记录） | 前端：`cascade-run.ts` 全套 + `LlmCascadeDesk.tsx:389-482` | 服务端诊断引擎 | **错配（核心）** | A：只能在浏览器里跑，Debug/测评/IDE/巡检无法调用（评审稿 §2.1）；B：运行状态页内存，刷新丢（`DEMO-STORAGE.md:30`）；E：`specs/practice/spec.md:41` 级联是产品行为，应服务端可验证 |
| 2 | **诊断路由表/规则**（9 题路径、三选分支、候选对象出口、旁挂条件） | 前端 `domain/data.ts:36-49, 149-157`；服务端只有路由名清单 `plugin.mjs:174-184` | 服务端/共享层单一源 | **错配（核心）** | A + D：编排下沉后若路由仍在前端，会形成两套路由；`plugin.mjs` 的节点清单与 `data.ts` 节点清单也需同源 |
| 3 | **材料拆解与组装**（breakdown → 每节点 materials、traceStepsJson/sessionNeighborsJson/cascadePriorJson、step 摘要） | 前端 `decision-desk-*`、`practice-judge-deps.ts`、`cascade-judge-nodes.ts:151-300`、`assist-judge-specs.ts`、`trace-timeline-steps.ts`；服务端只在缺 materials 时兜底 | 服务端按 traceId + 范围/上下文生成 | **错配（核心）** | A + D：材料是模型输入的核心，必须与引擎同处；现状双份管线（2.5.1）+ 每节点重复传输（评审稿 §1.2）；C：Trace 原文本就在服务端，前端只是重新拆解 |
| 4 | **定位流程编排**（定位→确认→进入排查的衔接、范围/指纹校验、候选重放） | 前端 `AssistLocatePanel`/`SessionAssistLocate`/`TraceAssistLocate`/`TraceTimeline`/`trace-confirm-payload.ts`；定位结果存 localStorage | 服务端（编排与状态）+ 前端（表单/展示） | **部分错配（中）** | A + B：定位结果换页/换入口即丢（`analysis.md:51`）；`locate-step` 步骤摘要可服务端按 traceId 生成；但「人工确认关键位置」是用户动作，留前端 |
| 5 | 单节点判断/定位推理（提示词装配、模型调用、解析、引用核验） | **服务端**：`assist-locate.mjs:145-186, 301-473`；`plugin.mjs:174-221` | 服务端（维持） | **正确，不动** | C：凭据只在服务端；E：`node-contract.md:310-318` 规定服务端登记来源、校验引用 |
| 6 | 统一 AI 配置与提示词版本 | **服务端** `assist-settings-store.mjs`、`packages/shared/assist-settings.mjs` | 服务端（维持） | **正确，不动** | E：`specs/assist/spec.md:23` |
| 7 | 原始数据读取/聚合/整轮视图 | **服务端** `/api/local-data/*` | 服务端（维持） | **正确，不动** | E：`specs/trace-data/spec.md:3-5, 19-27`；凭据只在服务端 |
| 8 | 结果采纳语义（LLM 建议→草稿/答案、引用可采纳性、旁挂对象写入） | 前端 `AssistJudgePanel.tsx:175-233`、`PracticeDecision.tsx:214-299`、`LlmCascadeDesk.tsx:519-574` | 采纳动作与人工判断留前端；**运行产物结构化输出归服务端** | **部分错配（轻）** | E：`specs/assist/spec.md:5, 9-11`「辅助只供参考、用户主导判断」「显式提交」→ 采纳必须在前端；但「引擎每次 run 的步骤/证据/结论」应服务端产出并可选持久化（供多入口） |
| 9 | 排查记录/定位结果/判断缓存的持久化 | 前端 localStorage + IndexedDB（2.4） | **需先拍板**：人工记录受冻结决策保护；引擎运行记录可服务端存 | **受冻结约束，不算直接错配** | E：`PRODUCTION-MIGRATION-PLAN.md:7-10, 264, 270` 冻结「服务端调查数据库」；`DEMO-STORAGE.md:24, 32, 107`。评审稿 §2.1 将其列为多入口阻塞项 → 需按解冻条件另立专题 |
| 10 | 工作台阶段/草稿/时间线交互状态 | 前端 `PracticeWorkbench.tsx`、`PracticeJudgePane.tsx`、`PracticeDecision.tsx`、`trace-timeline` 等 | 前端（维持） | **前端本分，不动** | B：交互态、未提交草稿、选中/滚动属于页面生命周期 |
| 11 | UI 展示、导出的格式化、引用展开高亮 | 前端各组件、`decision-desk-settle.ts:522-574`、`assist-source-location.ts` | 前端（维持） | **前端本分，不动** | — |
| 12 | 业务口径（人工优先、显式提交、不自动改配置） | 前后端共同遵守 | 规格约束，不随进程边界变化 | **约束项** | E：`specs/assist/spec.md:9-11`、§5 与评审稿 §5 |

### 3.3 依据展开（为什么这些算「后端该做」）

- **A 复用入口（最硬依据）**：评审稿 §2.1 原话——「Debug 一键诊断、测评批量归因、IDE 调用、巡检，都不可能要求打开浏览器模拟点击」；§3.6 明确「诊断编排下沉服务端（级联循环、材料组装、结果聚合从前端移入 `services/api`，前端只做展示与采纳）是巡检与一切外部接入的共同前提」。当前前端结构（`LlmCascadeDesk.tsx` 的循环 + `cascade-run.ts` 状态机 + `cascade-judge-nodes.ts` 装材料）不满足这一点。
- **B 状态生命周期**：级联运行只在页面内存（`DEMO-STORAGE.md:38-45`），刷新即丢，要重跑只能再点一次「重新排查」；定位结果存 localStorage（`assist-locate-result-storage.ts:29`），定位与排查两个阶段靠人工切页衔接（`analysis.md:51`）；换浏览器/换人不共享（`DEMO-STORAGE.md:26-30`）。若引擎在服务端持 run 状态，这些可自然变成可查询、可续、可复用的服务端状态。
- **C 数据所有权与安全**：Trace 原文与凭据已在服务端（`specs/trace-data/spec.md:19, 23`）；提示词与模型调用已在服务端（`assist-locate.mjs:227-299`）。唯一没搬的是「读 Trace → 拆材料 → 决定下一步问谁 → 汇总结果」这一层，导致服务端 API 形状被动：每个节点都要求前端把完整材料再传一遍，服务端再用 `summarize*` 兜底重算（2.3、2.5.3）。
- **D 单一事实源**：路由表只在前端 `data.ts`；服务端路由名清单在 `plugin.mjs:174-184`；提示词/解析在 `packages/shared`。一旦引擎下沉，节点顺序与分支规则必须随之下沉（或放 shared 被两端引用），否则又会出现两份。当前材料管线已经存在两份实现（2.5.1），是这条依据的现实证据。
- **E 现行规格/冻结决策边界**：
  - `specs/assist/spec.md:5`：用户最终判断与记录落库归 `practice`；`:9-11`：辅助请求由用户主动触发、一次点击对应一次请求、失败不自动重试；`:23`：配置在服务端文件。→ 编排下沉不改这些：仍由用户点击触发一次级联 run，run 内逐节点调用是既有产品行为（`specs/practice/spec.md:41` 级联模式逐节点自动核对、支持中止）。
  - `specs/practice/spec.md:41`：级联逐节点自动核对、支持中止、旁挂不占步骤上限。→ 服务端编排要保留「停止」与「不重试」语义。
  - `specs/trace-data/contracts/data-contract.md:164-166`：排查记录 v1/v2 的槽位与 `sourceScope+evidenceKind+traceId+sourceFingerprint` 证据范围；`specs/practice/spec.md:45-54`、`specs/assist/spec.md:41-42`：旧记录不复用、旧响应不覆盖新记录、旧链接不静默改绑。→ 若引入服务端 run 记录，也必须遵守同样的范围隔离。
  - 冻结决策：`PRODUCTION-MIGRATION-PLAN.md:7-10, 264, 270`、`DEMO-STORAGE.md:24, 32, 107`。→ 人工排查记录落服务端**不在本计划默认范围**；只有「引擎运行记录」可按新范围讨论，且需在规格层新增决策记录。

### 3.4 明确是前端本分、不要动的部分

1. 判断作答 UI 与草稿（`PracticeJudgePane.tsx`：单选/文本域只写草稿，提交才推进）。
2. 辅助面板的展示、引用卡片展开/高亮、人工核对后采用（`AssistJudgePanel.tsx:210-233`、`AssistReferences` 等）。
3. 选中、滚动、阅读视图、决策图布局（路由边仍来自路由表，但布局是 UI）。
4. 请求竞态控制与配置版本提示（`useAssistRequestScope.ts:6-28`、`assistSettings.ts:130-155` 的 409 提示）。
5. 导出 Markdown 的版式（`decision-desk-settle.ts:522-574`）——数据可改由服务端提供，排版仍可留前端。
6. 工作台阶段与时间线导航交互（`PracticeWorkbench.tsx:40-54`）——阶段语义可服务端化，交互状态留前端。

---

## 四、改动计划

### 4.1 总体原则

1. **只搬不改**：不改判定口径、不改提示词正文、不改用户可见行为；搬迁以金样/字节一致性证明。
2. **单一事实源**：节点顺序、分支规则、材料组装、编排状态机收敛到服务端（或 `packages/shared` 被两端共用同一实现），前端只留展示与人工交互。
3. **分阶段可上线、可回退**：每阶段独立 change、独立验收、独立开关；旧客户端/旧 localStorage 记录兼容。
4. **不越过冻结边界**：本计划的 0–2 阶段不触碰人工排查记录存储；阶段 3 需拍板。
5. **维持现行安全与人工优先口径**：不新增账号/数据库；新接口沿用 `GATEWAY_TOKEN`、限流、只读数据边界；每次 run 由用户显式触发，run 内不自动重试。

### 4.2 阶段 0：基线与契约冻结（前置，不改代码行为）

**内容**

1. 用现有 mock 模式录制完整基线金样（固定一份真实 Trace 样本 + 固定问题 + 固定配置）：
   - 12 个入口的单次结果、`prompt.system/user` 的 SHA-256、`citationContext`；
   - 完整级联路径的步骤序列、每步 `nodeId/decision/reason/askUser/findings/primary/sideJudgment/status/maxSteps/maxFindings` 与 `cascadeRunKey`。
2. 把「诊断规则/编排口径」整理成可执行规格：节点表、分支表、旁挂触发条件、`askUser/unknown/error` 语义、终止条件（`maxSteps`/`maxFindings`/无活跃线程）、记录生成判定（`cascadeRecordDue`）、finding 来源规则（`cascadeFindingSource`）。
3. 在规格中登记边界决策：新增 `specs/assist/architecture.md`（首次建，按 `AI_DEV_SPEC.md:77-79`）或在实施 change 的 `delta/` + `decisions/` 里写明「诊断编排、材料组装、路由表归服务端引擎；前端保留展示与人工采纳」。

**验收标准**

- 金样可在 `ASSIST_LLM_MODE=mock` 下重复生成且逐字节一致（输入固定）；覆盖：全路径、各分支对象出口、旁挂判否/判是、`askUser`、`unknown/error`、达到 `maxSteps`、手动停止。
- 基线 `npm run test:unit` 全绿（当前 561 项，0 失败）、`npx tsc --noEmit` 0 错，记录在实施 change 的 `verification.md`。
- 评审拍板本计划（见第七节）。

### 4.3 阶段 1：材料组装 + 路由表下沉

**内容**

1. **路由/规则单一源**：把 `decisionNodes/decisionBranches/decisionTarget/deriveDecision/decisionQuestionIndex` 及旁挂定义迁入 `packages/shared`（服务端与前端都从同一模块导入）；`plugin.mjs:174-184` 的节点清单与路由表对齐，删除重复清单。
2. **材料构建服务端化**：
   - 服务端新增「按 `traceId + location + issueBrief + 调查上下文` 生成节点材料」的入口（可挂在现有 `judge-*` 路由的可选 `context` 入参上）：服务端从数据源取 Trace 详情 → 调与前端同一套纯函数（迁到 shared 的 breakdown/summarize 逻辑）→ 生成 `materials`；
   - 新增/扩展接口契约：`POST /api/assist/judge-*` 支持 `context` 或 `materials` 二选一（兼容期两者都收；优先 `context`）；
   - 前端删除/收敛重复管线（`LlmCascadeDesk.tsx:171-262` 与 `practice-judge-deps.ts:33-139` 收敛到一处，最终前端只传 context，不再本地拼 materials）。
3. **公共情境服务端生成**：`traceStepsJson`、`sessionNeighborsJson`、`cascadePriorJson`（上游理由）按 context 在服务端生成；`locate-step` 的 `steps` 摘要由服务端按 `traceId` 生成（替代 `trace-timeline-steps.ts` 的前端构造）。
4. **不改的部分**：`assist-locate.mjs` 的单节点 `runAssistNode` 流程、提示词模板、解析器、引用协议、配置存储保持不变。

**验收标准**

- **字节级/深度一致**：对阶段 0 的固定样本，服务端组装路径产出的 `materials`（JSON 规范化）、每节点 `prompt.system`/`prompt.user` SHA-256 与基线一致；`citationContext` 一致；`result` 在 mock 下一致。
- 新增合同测试：每节点「context 模式 vs 旧 materials 模式」结果一致；缺 `traceId`/`location`/`issueBrief` 返回 400 且说明缺口（不偷偷扩大读取范围）；`locate-step` 服务端 steps 与前端旧 steps 摘要一致。
- 兼容：旧请求体（直接传 materials）继续可用；现有 561 项测试全绿；`npx tsc --noEmit` 0 错；`npm run build` 成功。
- 前端材料构造函数收敛为一处或 0 处（无第二套实现），差量可在评审中核对；浏览器 mock 冒烟走通「决策台单节点判断 + 级联单步」。

### 4.4 阶段 2：服务端级联编排（引擎化核心）

**内容**

1. **编排状态机下沉**：把 `cascade-run.ts` 全套纯函数（`createCascadeRun/applyCascadeVerdict/applyCascadeSideJudgment/cascadeActiveWork/cascadePriorReasons/cascadeRunKey/cascadeRecordDue/cascadeFindingSource/stopCascadeRun`）迁到 `packages/shared` 或 `services/api`，服务端与（过渡期）前端共用同一份实现；现有 `tests/data/cascade-run.test.mjs` 迁为共享/服务端测试。
2. **新增编排接口**（建议并入现有 `services/api`，评审稿第六节 #2 建议）：
   - `POST /api/assist/cascade/start`：入参为诊断范围与上下文（`source/project/sessionId/traceId`、`location`、`issueBrief`、`entry`、`reviewMode`、`configRevision`、`requestId`），返回 `runId` 并提供逐步事件（SSE 或分段轮询——见待拍板）。
   - `POST /api/assist/cascade/:runId/stop`：中止后续节点，已完成步骤保留；语义对齐 `stopCascadeRun`。
   - `GET /api/assist/cascade/:runId`：查询当前 run 状态（供刷新恢复与多入口读取）。
   - 事件形状：`step_start / step_done / side_start / side_done / finding / error / done`；字段与现有 `CascadeStepRecord` 对齐。
3. **服务端循环**：按阶段 1 的单一路由表逐节点调用现有 `judge*Input` 入口（复用 `runAssistNode`，不复制推理逻辑）；旁挂在 D2 判否且主因落模型时触发一次；`maxSteps/maxFindings` 与 `askUser/unknown/error` 语义逐字对齐 `cascade-run.ts`；失败不自动重试、不自动重跑。
4. **前端切换**：
   - `LlmCascadeDesk.tsx` 的 `runCascade` 改为调用 `start` 并消费事件（保留旧本地循环作为回退开关，一版后可删）；
   - 展示、暂停/继续按钮、错误展示、`applyFindingsToInvestigation`、`deskSettleRecord` 保持现状；
   - 旧 localStorage 的级联缓存仍可读取展示（不迁移覆盖，遵守 `data-contract.md:164-166`）。
5. **不改的部分**：模型提示词/解析/引用核验、判定口径、级联 UI 布局、人工采纳与记录落浏览器（本阶段先不改持久化）。

**验收标准（可执行）**

- **等价性**：同一固定样本 + mock 配置下，服务端编排产出的 run 与「现状前端编排」金样深度相等（排除 runId/时间戳/耗时等非确定性字段）；覆盖场景：
  1. 全路径（含多条次要线程）；
  2. 各候选对象出口（Prompt/Skill/工具/记忆/模型/环境/架构）；
  3. 旁挂：判否不记、判是记 `secondary`、异常不阻断主路；
  4. `askUser` 暂停、`unknown`/接口错误暂停、达到 `maxSteps` 终止；
  5. 用户 stop：停止后不再发起新节点调用，已完成步骤保留；
  6. 入口为 H4 的分支（`entry:"H4"`）。
- **接口/合同测试**：`start/stop/GET` 的状态码与错误映射（disabled 503、bad_request 400、config_changed 409、not_found 404）与现有 `plugin.mjs:126-137` 一致；`GATEWAY_TOKEN`/限流生效；一个 `runId` 不能并发重复启动；停止后无残留后台调用。
- **回归**：`npm run test:unit` 全绿（561 + 新增）；`npx tsc --noEmit` 0 错；`npm run build` 成功；浏览器 mock 冒烟完整走通「级联 → 自动写记录 → 查看排查记录」路径，页面无错误、无横向溢出。
- **硬约束**：对 Langfuse 写请求 0；不修改原始数据；单节点接口行为与阶段 1 金样一致；旧 localStorage 记录不影响、不覆盖。
- **可观测**：按 `runId` 可汇总 LLM 调用次数/用量（供后续成本统计与巡检复用）。

### 4.5 阶段 3（需拍板）：运行记录与持久化

**内容（方案 A，推荐）**

- 服务端新增「诊断运行记录」存储（如 `data/cascade-runs/<runId>.json`，不引入数据库）：保存每次 run 的上下文范围、步骤结果、证据引用、状态、创建时间、用量；供巡检/测评/Debug/IDE 按 `runId` 读取与复跑对比。
- 人工排查记录（`Investigation`/settle records）**继续留浏览器**，与现有冻结决策一致；跨设备仍走已有导出/导入。
- 若产品要求把人工排查记录放到服务端（方案 B），必须先走解冻流程：在 `docs/product/PRODUCTION-MIGRATION-PLAN.md` 记新决策、按 `AI_DEV_SPEC.md` 写新专题 change，本文不展开。

**验收标准（方案 A）**

- `runId` 跨设备可按接口读取；同一范围重复 run 不相互覆盖（按 `runId` + 范围指纹隔离，遵守 `data-contract.md:164-166` 的思路）；不保存整包原始 Trace 与完整 LLM raw 默认落盘（沿用 `DEMO-STORAGE.md:49` 的「刻意不存」原则），只存结论、引用索引与必要元数据。
- 磁盘有上限/TTL 与清理入口（测试覆盖清理不删除人工排查记录与引用快照，对齐 `DEMO-STORAGE.md:20`）。
- 关闭开关可回退到现状（不写服务端运行记录），旧记录仍可读。
- 不引入账号/权限；新接口同样受 `GATEWAY_TOKEN` 与限流保护。

### 4.6 实施顺序与变更拆分

| 顺序 | 变更（另开 change） | 内容 | 依赖 |
| --- | --- | --- | --- |
| 1 | `2026-12-XX-assist-orchestration-baseline` | 阶段 0 金样与规格/决策登记 | 拍板 #1 |
| 2 | `2026-12-XX-assist-material-server` | 阶段 1：路由表 + 材料组装下沉 | 阶段 0 |
| 3 | `2026-12-XX-assist-cascade-server` | 阶段 2：服务端级联编排接口 + 前端切换 | 阶段 1 |
| 4 | （待拍板/解冻）`2026-12-XX-assist-run-store` | 阶段 3 方案 A 运行记录 | 阶段 2 + 拍板 #3 |

- 每项按 `specs/AI_DEV_SPEC.md` 写 delta、测试、verification 后归档。
- 如需先验证「引擎」价值，可与评审稿 2.2 的「诊断测评基准」并行：基准用于真实模型质量回归，金样用于搬迁行为等价，两者不互相替代。

### 4.7 随实施带入的技术准备（不换技术栈）

技术选型确认不变：前端 React + TS + Vite；后端 Node 原生 ESM + `localDataPlugin` 双入口；共享层 `.mjs` + 平行 `.d.mts`；JSON 文件存储，不引数据库与 Web 框架。随阶段 1–2 顺带补两项：

1. **共享/服务端新增逻辑的类型约束**（阶段 1 起）：迁入 `packages/shared` 的状态机、路由表与材料构建模块沿用 `.mjs` + 平行 `.d.mts` 约定并补齐类型声明；`services/api` 新增编排模块加 `// @ts-check` 与 JSDoc，并纳入类型检查（`npx tsc --noEmit` 或独立的 checkJs 脚本）。验收：新增/改动模块类型检查 0 错。
2. **事件流与反代配置**（阶段 2）：`services/api/http.mjs` 的请求超时与请求日志区分普通 JSON 与 SSE 长连接（超时不掐断事件流，连接关闭时清理订阅）；Nginx 对 `/api/assist/cascade/*` 关闭缓冲（`proxy_buffering off`）并放宽读超时；断线重连按 `runId` 续订且不重复调用模型。

---

## 五、验收标准总表

| 阶段 | 验收项 | 判定方式 | 证据/命令 |
| --- | --- | --- | --- |
| 0 | mock 金样可重复 | 固定样本重录逐字节一致 | 金样文件 + 生成记录 |
| 0 | 基线绿 | 561 通过 0 失败；tsc 0 错 | `npm run test:unit`、`npx tsc --noEmit` |
| 1 | 材料/提示词字节一致 | `materials` JSON 规范化深度相等；每节点 `prompt.system/user` SHA-256 与金样一致 | 对比脚本 + 测试 |
| 1 | 双模式兼容 | `context` 模式与旧 `materials` 模式结果一致；旧客户端仍可用 | 合同测试 |
| 1 | 单事实源 | 前端无第二套材料管线；路由表只有一份实现 | 代码核查 + 结构测试 |
| 1 | 回归 | 561 + 新增全绿；tsc 0；build 通过；mock 冒烟 | 测试日志、构建日志 |
| 2 | 编排等价 | 服务端 run 与前端金样深度相等（排除非确定字段）；覆盖 6 类场景 | 对照测试 |
| 2 | 中止与失败语义 | stop 后无新调用；askUser/unknown/error 暂停；不自动重试 | 集成测试 + mock |
| 2 | 接口边界 | 状态码与错误映射同现有；鉴权/限流生效；无并发重复 run | 接口测试 |
| 2 | 回归 | 561 + 新增全绿；tsc 0；build 通过；浏览器 mock 走通「级联→记录→查看」 | 测试/构建/冒烟日志 |
| 2 | 数据纪律 | Langfuse 写请求 0；原始数据不变；旧 localStorage 记录不受影响 | 测试 + 代码核查 |
| 1–2 | 类型约束 | 迁入 shared 的模块有 `.d.mts` 声明；services/api 新模块 `// @ts-check` 通过 | `npx tsc --noEmit` / checkJs |
| 2 | SSE 与反代 | 长连接不被超时切断；Nginx 不缓冲；断线重连不重复调用模型 | 集成测试 + 部署配置检查 |
| 3（A） | 运行记录可读/隔离 | runId 跨设备可读；同范围不覆盖；默认不落 raw | 接口测试 + 清理测试 |

---

## 六、风险与边界

1. **真实模型非确定性**：搬迁等价只能用 mock 金样证明；真实模型质量变化由评审稿 2.2 的诊断测评基准负责，不在本计划验收范围。
2. **级联总时长**：单节点超时默认 300 秒（`assist-locate.mjs:233-235`），一轮最多 12 次调用可能数分钟；同步 HTTP 不可行，需 SSE/分段轮询，并检查 `http.mjs:136-138` 的超时与代理缓冲。进度事件需要幂等（断线重连不重复调用模型）。
3. **重复启动/并发**：一个范围重复点「开始排查」需复用或拒绝（对 API 要求 `requestId` 去重，对齐 `data-contract.md:119-120` 的请求去重语义）。
4. **旧记录兼容**：不迁移覆盖 localStorage 旧记录；引擎化后 run 的身份键需带上 `sourceScope+evidenceKind+sourceFingerprint`，否则会重演整轮/原始记录相互覆盖的问题（`data-contract.md:164-166`、`practice/spec.md:45-54`）。
5. **冻结决策**：阶段 3 方案 A 不触碰「人工排查记录」；方案 B 需解冻并写新决策。冻结原文见 `PRODUCTION-MIGRATION-PLAN.md:264, 270`。
6. **文件清单与依赖**：`packages/shared` 目前是 `.mjs` + 平行 `.d.mts` 兼容层（`packages/shared/README.md`，删除期限 2027-01-31），迁入 shared 的代码须沿用这一约定，并补对应 `.d.mts` 与测试。
7. **测试宿主**：前端测试经 Vite SSR 加载 `apps/web`，服务端入口测试用 `node:test` 直接加载；新增测试统一注册进 `apps/web/package.json` 的 `test:unit`（根 `test:unit` 是纯委托，结构测试会断言）。
8. **范围外**：不改判定口径/提示词/引用协议；不做账号/多租户；不做生产 Prompt/Skill/模型写回；不做实时巡检（评审稿 3.3 的巡检 v1 另立项）。

---

## 七、待拍板问题

| # | 问题 | 选项与建议 |
| --- | --- | --- |
| 1 | 是否现在启动本计划（与 2026-12-17 评审稿第六节 #2 合并） | 建议：是；技术形态先并入现有 `services/api`（复用配置、限流与鉴权），量大再拆 |
| 2 | 阶段 2 编排接口的进度传输形态 | 建议：SSE 或分段轮询（单次 HTTP 同步会超时）；需一并定义断线重连/去重语义 |
| 3 | 阶段 3 的范围 | 建议：只做方案 A「服务端诊断运行记录」；人工排查记录保持浏览器（维持 `PRODUCTION-MIGRATION-PLAN` 冻结）；若要方案 B 需另行走解冻决策 |
| 4 | 是否同时启动「诊断测评基准」（评审稿 §2.2，P0）作为阶段 2 的上线门槛 | 建议：与阶段 0 并行启动，阶段 2 上线前至少有首批标准案例可用 |
| 5 | 前端旧级联本地循环保留多久 | 建议：阶段 2 上线时保留一个开关；一版迭代验证后删除，避免双实现长期并存 |

---

## 附：关键代码证据索引

| 结论 | 代码位置 |
| --- | --- |
| 服务端路由只有单节点推理 + 配置 + 只读数据 | `services/api/plugin.mjs:174-221, 258-299, 307-329` |
| 单节点统一流程（无循环、无持久化） | `services/api/assist-locate.mjs:145-186` |
| 10 判断接口的材料由前端传入（materials/breakdown） | `services/api/plugin.mjs:152-197`；`assist-locate.mjs:359-473` |
| 定位·会话由服务端取数 | `services/api/plugin.mjs:198-220` |
| 服务端唯一写盘（配置） | `services/api/assist-settings-store.mjs:52-65` |
| 前端级联循环 | `apps/web/src/pages/work/LlmCascadeDesk.tsx:389-482` |
| 前端级联状态机与判定 | `apps/web/src/domain/cascade-run.ts:97-125, 316-480, 497-527, 205-214` |
| 前端节点规格表（材料 + 调用 + 读决策） | `apps/web/src/domain/cascade-judge-nodes.ts:151-300, 304-321` |
| 前端面板规格表（10 面板） | `apps/web/src/pages/work/assist-judge-specs.ts:142-182, 227-468` |
| 前端诊断路由表 | `apps/web/src/domain/data.ts:36-49, 149-157, 163-188` |
| 双份材料管线 | `apps/web/src/pages/work/LlmCascadeDesk.tsx:171-262`；`apps/web/src/domain/practice-judge-deps.ts:33-139` |
| 级联缓存未带材料 scope | `apps/web/src/pages/work/LlmCascadeDesk.tsx:126-131`；`apps/web/src/domain/assist-result-storage.ts:441-442` |
| 浏览器持久化体系 | `settle-record-storage.ts:11-13`；`assist-result-storage.ts:46`；`assist-locate-result-storage.ts:29`；`assist-source-storage.ts:11-48`；`local-cache-storage.ts:99-171` |
| 结果采纳语义在前端 | `apps/web/src/pages/work/AssistJudgePanel.tsx:175-233`；`PracticeDecision.tsx:214-299`；`LlmCascadeDesk.tsx:519-574` |
| 规格边界（现行） | `specs/docs/module-overview.md:16-17`；`specs/assist/spec.md:5, 9-11, 23`；`specs/practice/spec.md:5, 41`；`specs/trace-data/spec.md:5, 19, 23` |
| 冻结决策（持久化） | `docs/product/PRODUCTION-MIGRATION-PLAN.md:7-10, 264, 270`；`docs/product/DEMO-STORAGE.md:24, 32, 107` |
| 早期设计冲突文本 | `docs/product/SOP.md:164`；`specs/trace-data/contracts/data-contract.md:98` |
| 评审稿方向 | `specs/changes/2026-12-17-assist-evolution-review/analysis.md:61-74, 185, 214, 237` |
