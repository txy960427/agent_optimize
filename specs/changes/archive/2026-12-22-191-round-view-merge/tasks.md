# 191 单条完整轨迹改造任务

本清单对应新版目标（一次问答一条完整 Trace）。此前的打标、子行展示及其冒烟结果只算现状，不算本次完成项。下列各项均已在 2026-12-22 实施并验证，证据见 [verification.md](verification.md)。

## 一、锁定对照和回退点

- [x] 核实项目范围、两条列表查询路径和当前工作区；保存修订计划前的本地差异快照 `backups/191-round-20261222-plan-4c303aa.zip` 与校验摘要，隔离目录试还原通过（30 个文件含 `snapshot.json`），见[回退方案](design.md)。
- [x] 开工前复核差异：Git 基线 `4c303aa`（含 `Revert temporary taubench session filter` 之后状态），模式未配置（原始）；恢复点 sha256 复核一致（`71e0281c…bc09`）。
- [x] 在隔离环境复跑当前单元测试、类型检查，记录真实基线：`npm run test:unit` **542 项通过，0 失败**（日志 `tmp/baseline-test-unit-4c303aa.log`）；TypeScript 检查通过。
- [x] 固定验收样本：真实 191 会话甲 `01a29d30-7b8d-77c0-afb5-00e2d6853741`（2→1）、乙 `01a29cec-ff07-7165-b81e-e63f5d4cd55f`（3→1，主 ID 前缀 `a325e6`，输出含「33 个任务」）、丙 `01a2775a-6fe9-72b1-9a9f-6e3a10c2f710`（5→2）；`tests/data/round-fixture.mjs` 提供同结构脱敏夹具（含单条、两轮、跨窗、孤儿），`.7` 与其他项目、本地导出走原始路径对照。

## 二、先证明拆解可行，再改页面

- [x] 在 `tests/data/` 新增整轮拆解测试 `round-compose.test.mjs`（先红后绿，8 项）：记录守恒/步骤连续/异常保留、`projectTrace` 连续主路径不重键、最终输出取最后有效回复、跨条记录号冲突拒绝合并、空成员/缺语义树拒绝/同名段合并与异名段独立、轮次根摘要耗时累计（2s+3s=5s，不含中间等待；全未知为未记录）、`roundKindOf` 四形态、`groupRoundMembers` 轮头/碎片/孤儿/未知。未修改既有 `semantic-compat.test.mjs`、`trace-workspace.test.mjs`。
- [x] 离线验证逐条派生再组合：真实样本甲（2 条 35 记录）、乙（3 条 38 记录）经 `deriveSemanticTree → mapTrace → composeRoundTrace → projectTrace`，观测去重后等于记录总数、缺失引用 0、投影 0 缺失；乙主路径 `input→3 step→output`，最终输出来源 84879b「33 个任务」；异常记录全部落在对应步骤。未进投影的仅各条根容器记录（与单条 Trace 原生行为一致，可在全部观测记录回查）。未见丢步骤/伪造父子/错引用。
- [x] 停止条件：真实样本未触发跨条记录号冲突；冲突用例选择「拒绝合并、保留原始逐条视图」，并已固化到轨迹规格 6.10 与实操规格 9.2 验收文本。

## 三、数据查询与停用开关

- [x] 配置开关测试先红后绿：`round-view-switch.test.mjs` 2 项；合并模式 store 测试 `round-view-store.test.mjs` 8 项（先红后绿：列表按轮计 1 条、详情窗口/直达两路合并、detail 组合与成员反查、搜索后段命中、跨时间窗补齐且不纳入窗口外无关问答、按轮 1 条/1 条以上筛选与分页不重不漏、孤儿独立、原始模式无字段）。旧 `session-round-aggregation.test.mjs`、`session-round-view.test.mjs` 已删除。
- [x] `services/api/config.mjs`、`plugin.mjs` 统一开关：默认 `raw`；仅 `mode=merged` 且项目 ID 绑定匹配 `10.8.167.191` 启用；`withProject` 为对应 store 注入 `roundView.enabled`。未启用时没有轮次字段，行为与改造前一致。
- [x] `services/api/langfuse-store.mjs`：旧两版打标/子行逻辑已撤；`groupEntriesIntoRuns` 统一接入 loadWindow、pullSession、collectIdentity（身份查询）、queryStore/hitsFor 深扫（fullScanEntry）、detail 组合（composeDetail）。跨时间窗按受影响会话有界补取完整根目录（边缘 5 分钟或含续跑信号，单窗口上限 12 个会话），仅回补与窗口命中相交的整轮；detail 以完整会话根目录确定成员，成员缺失/冲突返回 503 而不是残缺整轮；raw 保持真实单条读取；sessionForLocate toolNames 按成员合并。
- [x] `trace-queries.mjs` 增加跨窗命中放行标记（非枚举 `windowHit`，不进入序列化契约），筛选/分页仍按整轮摘要执行。
- [x] 组合拆解接入 detail：`round-compose.mjs`（composeRoundTrace 等）已接线；真实 191 样本会话详情 1 条/成员 3、拆解 38 埋点/1 段/3 步/异常 1、成员 ID 反查同指纹；`.7` 对照 12 条且无 memberIds。

## 四、界面、排查和辅助定位

- [x] 正式浏览器断言：`tests/pages/round-merged-check.mjs`（隔离 mock 数据 + 独立临时 Vite 端口与缓存，不访问真实 Langfuse）3 组通过：会话详情 1 条/无「续跑」「碎片」/`Trace 1 / 1`/输出含「33 个任务」/成员 ID 反查选中；拆解 3 步含异常；旧单条排查在整轮视图下只读待复核、旧 v1/v2 键值不变、不复用旧记录或其他项目记录、新建排查带 `sourceScope` 与 `evidenceKind='round'`；材料一致时复用原整轮排查。
- [x] 前端去临时 UI：`realData.ts` 移除旧轮次字段并加 `memberIds`；`SessionCases.tsx` 恢复「N 条」；`SessionCasesDetail.tsx` 改回单一真实运行渲染并支持 `memberIds` 反查选中；`session-cases-format.tsx` 删除 `groupSessionRounds`；`practice.css` 删除 `.pt-round/.pt-frag/.pt-turn-resume` 样式。
- [x] 排查身份隔离：新增 `apps/web/src/domain/evidence-scope.ts`（来源/单条或整轮/指纹范围、漂移判定、待复核文案、范围槽位哈希）；`Investigation` 增加 `sourceScope`、`evidenceKind`；`pickExistingInvestigation` 仅在范围三项完全一致时复用；`settle-record-storage.ts` 新记录写入独立 v2 版本化槽位 `[sourceScope, evidenceKind, traceId, sourceFingerprint]`，旧 v1 槽位保留读取不迁移不覆盖；`PracticeWorkbench`/`TraceTimeline` 按漂移原因提示只读待复核并可显式「保留历史，重新核对」；`App.start` 从缓存 Trace 读取成员范围。`tests/data/round-identity-scope.test.mjs` 5 项通过。
- [x] 辅助定位与判断缓存按范围隔离：`usePersistedLocateResult`、`usePersistedAssistPanel` 将「数据源+项目」与当前问题/材料范围哈希组合为缓存槽位，旧模式/旧材料结果保留但不复用、不会互相覆盖；`sessionForLocate` 已按成员合并工具名。

## 五、验证、回退演练和交付

- [x] 全量单元测试：`npm run test:unit`（归档后最终全量）**553 项通过，0 失败**（日志 `tmp/phase5-unit-final2.log`）；`npx tsc --noEmit` 通过；`npm run build` 退出码 0（`tmp/phase5-build.log`）。
- [x] 正式 `tests/pages/round-merged-check.mjs` 通过（`npm run test:round:merged` 复跑通过）；4273 临时 dev server（环境变量注入 merged+f42e37d3）真实 191 数据冒烟通过。
- [x] 回退演练通过：`node tmp/rollback-drill-191.mjs` 以独立 API 端口真实 191 数据执行「原始→合并→原始→合并→原始」5 轮，甲 **2→1→2→1→2**、乙 **3→1→3→1→3**、丙 **5→2→5→2→5**；每轮切换并验收约 1.5–2.0 秒（重启约 0.53–0.59 秒），远低于 5 分钟目标；热缓存与并发同键读取一致；乙详情原始 18 条无 memberIds、合并 38 条/3 步/3 成员；证据 `tmp/rollback-drill-191.json`。
- [x] 恢复点核验：`backups/191-round-20261222-plan-4c303aa.zip` sha256 一致，隔离目录试还原 30 文件通过（snapshot.json + 29 个改动文件）；旧排查记录经浏览器用例验证保持待复核与键值不变。
- [x] 规格合并与归档：三份 delta 已合并入 `specs/trace-data/spec.md`（场景 1 修订、场景 6 替换为整轮合并）、`specs/practice/spec.md`（新增场景 9）、`specs/assist/spec.md`（新增场景 7）；`specs/trace-data/contracts/data-contract.md` 增补 v0.10 契约（`memberIds`、整轮指纹、开关与回退、身份与缓存槽位）；实际命令、结果与回退证据已写入 `verification.md`，change 目录归档到 `specs/changes/archive/`。
