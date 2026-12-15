# 代码清理计划（等级 0~1 执行版）

> 状态：已批准执行等级 0 + 等级 1 + 修复项。等级 2/3 本次不动，仅备查。
> 日期：2026-12-13　分支：dev_debug

## 一、背景与审查结论

全仓约 5.7 万行（apps/web 前端 + services/api 服务端 + packages/shared 共享层 + scripts 测试与工具）。审查手段：全仓导出交叉引用脚本（`scripts/audit-unused-exports.mjs`）、重复度测量（jscpd，`scripts/audit-jscpd-summary.mjs`）、五路人工探查复核。

量化结论：

| 维度 | 数值 |
| --- | --- |
| 零引用导出（全仓无人用、自身也不用） | 31 个 |
| 仅测试引用的导出（生产零引用） | 34 个 |
| 重复率 | 8.93%（303 个克隆块 / 6213 行） |
| 一跑就挂的僵尸测试（路径失效，未接入总入口所以没被发现） | 3 个文件 |
| 通过但未接入 test:unit 的测试 | 4 个文件 |
| 失效脚本 | dev:split（指向不存在的旧目录） |

重复热点（等级 2 备查）：服务端路由文件自重复 673 行、定位服务自重复 552 行、测量脚本族 516 行、前端定位客户端自重复 413 行、辅助面板两两重复 100~220 行、辅助定位·会话↔步骤 243 行。

## 二、执行范围

1. **等级 0**：零风险纯删除——删的全是「全仓零引用」的代码，不改变任何运行行为。
2. **等级 1**：死链整链删除——生产代码零引用、只剩测试在测的整条链路（本机提示词配置层、已下线的「工具选用」节点等）。
3. **修复项**：不是删减，是让验收基线可信（修僵尸测试路径、把 7 个测试文件接入总入口、修 dev:split 路径）。

**红线**：不截断任何材料文本（只删冗余副本，不做裁剪）；不动 12 个在用节点的提示词正文与路由；不动旧档迁移逻辑。

## 三、等级 0 清单（零风险删除）

| # | 位置 | 内容 | 约行数 |
| --- | --- | --- | --- |
| 0-1 | `pages/work/PracticeDrawer.tsx` | 历史列表组件（全仓零引用，抽屉壳保留） | 109 |
| 0-2 | `pages/work/` 11 个辅助面板 | autoStart 接线（prop 声明/默认值/自动跑 effect；无任何调用方传过该参数） | ~130 |
| 0-3 | `pages/home/HeroConcepts.tsx` | 不可达分支：概念/对照两个入口从未被传入（唯一渲染点只传 go）；书籍指南、章节归档、非地图视图、对照块等 | ~280 |
| 0-4 | `pages/learn/Course.tsx` + `App.tsx` | returnTo 死 prop 链（状态、持久化、透传全链） | ~25 |
| 0-5 | `pages/work/PracticeWorkbench.tsx` + `App.tsx` | onLearn 死 prop | ~6 |
| 0-6 | `pages/work/PracticeDecision.tsx` | go 死 prop（三处占位透传） | ~10 |
| 0-7 | `components/ObjectMapCore.tsx` | onReady 死 prop（声明/默认值/调用链） | ~10 |
| 0-8 | `pages/learn/DecisionExplorer.tsx` + `pages/work/LlmCascadeDesk.tsx` | selectionFault 死 prop | ~6 |
| 0-9 | `domain/data.ts` | 零引用导出：Message 类型、phaseNames、numerals | ~5 |
| 0-10 | `domain/decision-desk.ts` | 零引用导出：EMPTY_EXPECTED_RETRIEVAL、toolSelectionMaterialParts | ~25 |
| 0-11 | `domain/guidePositioning.ts` | 零引用导出 6 个（guideTitle/guideSummary/guideHeroDescription/improvementSteps/attributionLayers/readingPaths；在用的导出保留） | ~20 |
| 0-12 | `api/realData.ts` | 零引用导出：getDataSource、getLiveProject、recordLocation | ~5 |
| 0-13 | `api/debugConsole.ts` | 零引用导出：loadDebugState、loadDebugModeCatalog | ~10 |
| 0-14 | `pages/settings/AssistCodeEditor.tsx`、`pages/cases/SessionAssistLocate.tsx`、`pages/work/TraceAssistLocate.tsx` | 仅内部使用的导出去掉 export 关键字（promptTokens、两个面板回调类型） | 3 处 |
| 0-15 | `pages/cases/LocateEvidenceModal.tsx` | 桶文件死转发 2 行（LOCATE_ROLE_LABEL、LocateEvidenceCandidate；源头组件在用，保留源头） | 2 |
| 0-16 | `pages/work/PracticeDecision.tsx` | gateChoiceLabels 与 gateLabels 完全重复，合并为一份 | ~5 |
| 0-17 | `packages/shared/assist-step-background.mjs` | 零引用常量 STEP_BACKGROUND_USER_SECTION | 4 |
| 0-18 | `scripts/archive/` | 6 个归档文件，全仓零引用 | 412 |
| 0-19 | `scripts/pages/home-sop-check.mjs` + 2 处文档引用 | 2 行垫片脚本，文档改指真实脚本后删除 | ~6 |
| 0-20 | 根目录 `.tmp-cfg4173.json`、`.gitignore` | 删临时文件；.gitignore 补 scripts/jscpd-report/ 与审查日志 | ~3 |

**复核后不删**（审查初判为死、复核发现在链路里活着）：
- 辅助定位·步骤结果里的 entryUsed 字段：服务端产出 → 输出合同校验 → 面板透传，全链在用，保留。
- ASSIST_ISSUE_STORAGE_KEY：定位问题落库在用，保留。

## 四、等级 1 清单（死链整链删除）

| # | 链路 | 内容 | 约行数 |
| --- | --- | --- | --- |
| 1-1 | **本机提示词配置层**（整链生产零引用） | 12 个共享模块各自的「读/写/恢复本机提示词」三件套 + PROMPT_KEY 常量；`assist-node-prompt.mjs` 整文件（唯一消费者就是这条链）；`assist-verdict.mjs` 里的版本化读写助手；各 `.d.mts` 里的对应声明与 PromptStorage 类型；约 11 个测试文件里的「提示词配置可读写并恢复默认」测试块；assist-checks.test.mjs 里直接测版本化助手的块。现行机制是服务端设置存储（统一 AI 配置页），本机 localStorage 层无人读、无人写 | ~800 |
| 1-2 | **已下线「工具选用」节点死链** | `packages/shared/assist-tool-selection.mjs` 整文件 + 同名 .d.mts；服务端 `assist-locate.mjs` 里的 judge/mock 两个函数与 import；`decision-desk.ts` 里仅测试引用的 deskDirectToolSelectionBreakdown 与 @deprecated 别名 deskSelectionBreakdown（在用的 deskSkillSelectionBreakdown 保留）；assist-locate-api.test.mjs 对应测试块；assist-material-contract.test.mjs 与 decision-desk.test.mjs 里的对应引用 | ~470 |
| 1-3 | **display-extract 仅测试函数** | userRequestText、finalReplyText、recordDigest、stepActionLabel 4 个函数（生产在用的 observationBreakdown 及其类型保留）；display-extract.test.mjs 对应测试块 | ~90 |
| 1-4 | **仅测试引用散件** | decision-desk.ts：expectedRetrievalLines、EMPTY_CONTRAST；practice.ts：contrastCandidates、decisionRoute；settle-record-storage.ts：readTraceRecord、removeTraceRecord；连同 decision-desk.test.mjs、sop-semantic.test.mjs、settle-record-storage.test.mjs 里的对应测试块（在用的批量读写与保存函数保留） | ~200 |

## 五、修复项（让验收基线可信）

| # | 内容 |
| --- | --- |
| R-1 | 修 3 个僵尸测试的失效路径：assist-step-background.test.mjs（旧相对路径 → 包名引用）；assist-result-storage.test.mjs、assist-locate-result-storage.test.mjs（vite root 指向不存在的旧目录 `../../web/` → `../../apps/web/`） |
| R-2 | 7 个测试文件接入 test:unit（apps/web/package.json 显式清单）：3 个修好的僵尸 + assist-harness-space、decision-desk-h1a-h4e、decision-diagram-handles、h1a-h4e-routes（后 4 个已在跑但从未接入，基线 415 → 预计 ~440+） |
| R-3 | dev-split.mjs 第 8 行指向不存在的旧目录 `web` → 改为 `apps/web` |

## 六、TDD 验收标准

**删前基线（先固定，再动手）**：
- 提示词快照：12 个节点各用固定夹具构建 system/user 提示词，落盘存档（删前/删后逐字节 diff 必须为空）。
- 配置清单：`GET /api/assist/config` 响应落盘存档（删前/删后 12 项逐项 diff 必须不变）。
- 测试基线：接线修复后跑 `npm run test:unit`，记录全绿数量。

**等级 0 验收**：
1. `npm run test:unit` 全绿，数量不低于接线后基线；
2. `npx tsc --noEmit` 0 错；
3. 每个被删标识符全仓 grep 0 命中（逐个列出核对）；
4. 冒烟：7 个页面可开、12 个辅助面板可跑（mock 模式）、级联台跑一轮、统一 AI 配置预览正常；
5. `git diff --stat` 与本清单一致，无清单外文件被改。

**等级 1 验收（在等级 0 全部通过后追加）**：
1. `npm run test:unit` 全绿；数量下降部分 = 被删测试块，逐条列出对账；
2. `GET /api/assist/config` 12 项与删前逐项一致；
3. 旧版配置迁移测试全绿（v1/v2 旧档 → 现行结构）；
4. 12 个判断路由 mock 响应不变（API 合同测试覆盖）；
5. 提示词快照删前/删后 diff 为空（逐字节）；
6. 被删标识符（含 assist-node-prompt、assist-tool-selection、readVersionedPromptConfig 等）全仓 grep 0 命中；
7. `npx tsc --noEmit` 0 错（.d.mts 同步删干净）。

**服务端重启**：等级 1 触及 packages/shared 与 services/api，改完需重启 4173 开发服务再冒烟。

## 七、等级 2 备查（本次不执行）

去重重构（改结构不改行为，需逐项单独验收）：服务端 13 个 judge 函数抽公共十步骨架（省 550~650 行）；前端 10 个 judge 客户端函数抽通用骨架（省 ~500 行）；服务端路由表驱动化（省 400~450 行）；辅助面板 10→1 通用面板（省 2500~2800 行）；辅助定位·会话↔步骤合并（243 行）；实操台/级联台共享构造抽取（448 行）；小工具函数合并（JSON 提取×5、截断×3 等）；测量脚本族公共件（省 200~250 行）。

> 2026-12-14 更新：本节的「8.93%」为清理前旧口径（303 块/6213 行，含测试与工具）。清理后重测口径为**生产内部 356 块/6338 行 = 11.7%**（生产 5.4 万行），全口径 413 块/7162 行 = 10.4%——旧数不可与新数直接比较（范围与文件数都变了）。去重目标按重测口径为**生产 11.7% → <4%**。分级执行方案与进度见 CODE-OPTIMIZE-PLAN.md（等级 0+1 已执行完毕：测量脚本族公共件已抽出并逐字节验收，JSON 提取/截断合并复核后不适用、残余并入服务端骨架项）。

## 八、等级 3 备查

- ~~疑似真 bug~~ → 已于 2026-12-14 处理完毕（见执行日志）：级联台恒等三元、级联域恒等三元、agent-lab 死条件表达式、核对弹窗死三元，共 4 处。
- ~~autoStart 做成真功能~~ → 定案：不做（接线已在等级 0 删除）。
- ~~176 处「仅内部使用」的 export 关键字~~ → 已于 2026-12-14 清理完毕（见执行日志）：确定性重扫后实际去 export 175 处 + 删死代码 3 处；残留 4 处为有意保留。

## 九、执行日志

### 2026-12-13 等级 0 + 等级 1 全部执行完毕，TDD 验收通过

**删前基线（先固定再动手）**
- 提示词：2627 条样本 sha256 哈希 + 每节点前 3 条全文（`scripts/audit-baseline/prompts-before.json`，measure 脚本新增 `--dump` 模式）
- 配置：`GET /api/assist/config` 12 项（`config-before.json`）
- 测试：修复 3 个僵尸测试 + 接线 7 个未跑文件后 438/438 全绿（415 → 438）

**等级 0（零风险，20 项）**：全部执行。抽屉死组件、10 个面板 autoStart、首页概念对比区、5 处死 prop、零引用导出、scripts/archive 等。验收：tsc 0 错 + 438/438 全绿。

**等级 1-1 本机提示词层（localStorage 提示词配置，生产已死）**
- 12 个共享模块：删 read/write/restore 三件套 + PROMPT_KEY 常量 + 版本化助手 import（共约 300 行）
- 删 `assist-node-prompt.mjs` + `.d.mts`（整文件）；`assist-verdict.mjs` 删两个版本化助手函数（43 行）
- 13 个 `.d.mts` 同步删声明（12 模块 + verdict；locate-step 的 PromptStorage 类型保留——writeAssistIssue 还在用）
- 11 个测试文件删「提示词配置可读写并恢复默认」用例；合同测试删「单点配置可供级联读取」用例（8 节点 × 1）

**等级 1-2 工具选用死链（HT 节点已死）**
- 删 `assist-tool-selection.mjs` + `.d.mts`（整文件）
- 服务端 `assist-locate.mjs` 删 mockToolSelectionCompletion + judgeToolSelectionInput（148 行）
- 前端 `decision-desk.ts` 删 deskDirectToolSelectionBreakdown + deskSelectionBreakdown + partition 的 directCalls/directToolCatalog 死字段（lane 类型收窄）
- 3 个测试文件同步（API 测试删 1 用例；材料合同删 1 断言；decision-desk 删 1 断言段）

**等级 1-3 展示提取死函数**
- `display-extract.ts` 161 → 47 行：只留埋点构成分组（observationBreakdown + BreakdownRow）；删 userRequestText/finalReplyText/recordDigest/stepActionLabel/ExtractedText/readableContent 等 9 个死导出与内部函数
- 测试 107 → 44 行：只留埋点构成用例（删 9 个死函数用例）

**等级 1-4 仅测试散件**
- `decision-desk.ts`：删 expectedRetrievalLines + EMPTY_CONTRAST
- `practice.ts`：删 contrastCandidates + decisionRoute + StepTarget 类型
- `settle-record-storage.ts`：删 readTraceRecord（单条）+ removeTraceRecord；测试改用 readTraceRecords + find 辅助重写断言，删 removeTraceRecord 用例
- sop-semantic 测试删 3 个用例（规则2 ×2、跨trace对照 ×1）

**TDD 验收（全部通过）**
| 验收项 | 结果 |
| --- | --- |
| `npm run test:unit` | ✅ 405/405 全绿（438 − 33 个被删用例，逐项对账一致） |
| `npx tsc --noEmit` | ✅ 0 错 |
| 死标识符全仓 grep | ✅ 清零（仅剩 jscpd 旧报告快照与页面检查结果字段名，非代码） |
| 服务端重启后 `GET /api/assist/config` | ✅ 12 项，与删前逐字节一致 |
| 提示词 dump 对比 | ✅ 2627/2627 条哈希 + 全文逐字节一致（12 节点含两个定位节点） |
| vite 冒烟（首页/实操台/案例/设置/全部改动模块） | ✅ 全部 200 |

**总量**：113 个文件改动，+663 / −3395（净删 2732 行）；整文件删除 8 个（node-prompt ×2、tool-selection ×2、scripts/archive ×6 中已含）。

**红线遵守**：未截断任何材料文本；未动 12 个在用节点的提示词正文与路由（哈希逐字节验证）；未动旧档迁移逻辑。

### 2026-12-14 等级 3 疑似真 bug 4 处处理完毕（含设计决策）

**设计决策（定案）**：级联跑完但零结论（= 中途「证据不足/需要补充」暂停被收尾为完成）时，状态仍显示「排查完成」，另加「需要补充材料」提示；是否缺材料从步骤记录推导（decision=unknown），不靠状态字段区分。

| # | 位置 | 改动 | 行为变化 |
| --- | --- | --- | --- |
| 1 | `pages/work/LlmCascadeDesk.tsx` | 恒等三元删死条件，一律 `status: "done"`；状态行零结论且有 unknown 步骤时追加「 · 需要补充材料」 | 显示层：零结论从「排查完成」变为「排查完成 · 需要补充材料」 |
| 2 | `domain/cascade-run.ts` | 恒等三元简化为 `active.length > 0 ? "running" : "done"`（原两分支同值且条件恒真） | 无 |
| 3 | `pages/runtime/agent-lab/lib/simulate.ts` | 四分支同值的三元写死为 `'e-go-ans'`（图谱定义证实四架构该边同名） | 无 |
| 4 | `components/JudgeEvidenceModal.tsx` | 删 `(mode === "off" ? "" : "")` 死三元（恒落兜底文案） | 无 |

**验收**：`npm run test:unit` 405/405 全绿；`npx tsc --noEmit` 0 错；4 个改动文件经 vite 编译 200。域逻辑「证据不足→暂停」的既有测试零改动（提示在显示层推导）。

### 2026-12-14 等级 3 export 关键字清理 + 死代码删除（零功能变化验收通过）

**方法修正**：旧审查脚本两次运行列表不一致（不稳定，曾把有测试引用的常量误判为「仅内部」），改用确定性全量扫描（254 文件 / 712 个导出名，内存单遍比对）重新定清单。

**执行**：
- 去 export 175 处 / 54 文件：函数/常量 41 处、类型声明 132 处（大头为共享层手写 .d.mts）、测试文件 1 处、编译期合同断言 1 处（contract.ts 改判：删了会失去字段清单↔类型的编译期守卫，故只去 export 保留断言）
- 删死代码 3 处：调查记录替换函数（replaceInvestigations）、测试夹具聚合对象（allFixtures）、等级 0 漏删的 .d.mts 声明行（STEP_BACKGROUND_USER_SECTION，声明文件谎报已删常量）
- **执行中抓到并修复 1 处误删**：统一配置模块（assist-settings）用命名空间 import + 计算属性取 3 个节点的默认用户模板（`mod[`DEFAULT_${prefix}_USER_TEMPLATE`]`，标识符从不字面出现，任何静态扫描都是盲区）→ 恢复这 3 个 export，并全仓复查计算属性成员访问（确认仅此一处）；该误删曾致 defaultAssistSettings 抛错、API 路由 500、测试套件连带失败——由提示词快照脚本在验收阶段第一时间暴露

**验收（全部通过）**
| 验收项 | 结果 |
| --- | --- |
| `npm run test:unit` | ✅ 405/405 全绿（53.5s，无卡点） |
| `npx tsc --noEmit` | ✅ 0 错 |
| 提示词快照对比 | ✅ 12 节点 2627/2627 条哈希 + 全文样本逐字节一致 |
| `GET /api/assist/config` | ✅ 12 项与删前逐字节一致 |
| 冒烟 | ✅ 首页 + 23 个改动模块经 vite 编译全 200 |
| 确定性复扫 | ✅ 零引用 0；残留「仅内部」4 处均为有意保留（3 处计算属性访问 + 1 处字符串里的假 export） |

**顺带发现（未动，备查）**：vite 配置的 API 中间件对畸形 URL（如 `//`）无保护，`new URL` 会崩掉整个开发服务——仅影响开发服务，与本次清理无关；旧审查脚本（audit-unused-exports）不稳定，后续审查建议改用确定性扫描法。

