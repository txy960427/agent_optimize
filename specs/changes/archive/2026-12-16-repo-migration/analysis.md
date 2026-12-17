# 迁移基线与清单分析

记录日期：2026-12-16。原始命令日志与机器生成清单在 `_analysis/repo-migration/`（本地调研工作区，收尾删除）。

## 环境与工作区

- 分支 `dev_debug`，基线提交 `1781cf1`（页面拆分已提交，工作区无其他任务在编辑的文件，无重叠批次）。
- Node v24.22.0、npm 11.19.1。
- 工作区改动：`.gitignore`（本次新增 `_analysis/` 忽略规则）；未跟踪项均为本地材料（`.vscode/`、`.zcode/`、`AGENTS.md`、根目录 PPT 工具、`specs/`）。

## 默认回归与构建基线（全部通过）

| 命令 | 结果 | 退出码 |
|---|---|---|
| `npm run test:unit` | 498 通过 / 0 失败 / 0 跳过（126s） | 0 |
| `npm run test:assist:config` | 51 通过 / 0 失败 | 0 |
| `npm test --prefix services/api` | 24 通过 / 0 失败 | 0 |
| `npm test --prefix packages/shared` | 12 通过 / 0 失败 | 0 |
| `npm run test:assist:sources --prefix apps/web` | 45 通过 / 0 失败 | 0 |
| `npm run build` | tsc 0 错误，vite 构建 12.6s | 0 |

## 页面检查基线

| 命令 | 结果 | 判定 |
|---|---|---|
| `test:home` | 通过 | 基线 |
| `test:reading` | 通过 | 基线 |
| `test:layout` | 通过 | 基线 |
| `test:data` | 通过 | 基线 |
| `test:assist:sources:perf` | 通过 | 基线 |
| `test:guide` | 失败：总纲节点数 10≠7（`outline-core-check.mjs:27`） | 既有失败，检查脚本未随页面演进更新 |
| `test:playback` | 失败：拖拽选择 1≠0（`playback-lifecycle-check.mjs:25`） | 既有失败 |
| `test:e2e` | 失败：`.tw-phase>header>h3` 标题断言超时 | 既有失败 |
| `test:semantic` | 失败：同上同类定位器失效 | 既有失败 |
| `test:assist:sources:browser` | 失败：导出 Trace 断言 / `.pt-decision` 不可见 | 需专用环境复验（4182 dev server + 导出数据含目标 trace），第六步 pages 批次前补基线 |
| `test:assist:sources:storage` | 失败：4182 页面导航失败 | 同上，需环境复验 |

既有失败 4 条与需环境 2 条均为迁移前状态，迁移后对比以"失败集合不变"为验收口径，不在本次迁移中修复。

## 文件清单与计划盘点表差异解释

机器清单见 `_analysis/repo-migration/inventory.md`（scan.mjs 生成，以执行日实际扫描为准）。

| 对象 | 计划快照 | 执行日实测 | 差异原因 |
|---|---:|---:|---|
| `docs/` | 53 | 53 | 一致 |
| 正式测试与夹具 | 105+3 | 108 | 一致（含 `verify-decision-graph.mts` 的计法差异） |
| 混合工具 | 1 | 1 | 一致 |
| `scripts/` 保留项 | 30 | 31 | `scripts/data/trace-confirm-payload-golden.json` 为 `trace-timeline-split.test.mjs` 运行生成的 golden 产物，出现在基线测试之后；**分类修正：归测试伴生产物，第六步随测试迁移** |
| `tmp/` | 69 | 72 | 页面拆分工作新增 `golden-run1.json`、`tt-golden-capture.mjs`、`tt-probe.mjs` 等 3 个文件 |
| 根目录 PPT 工具 | 6 | 6 | 一致 |
| 命令引用验证文件 | 93 | 94 | 计数口径含 `layout-audit.mjs`（混合工具，第七步拆分） |

## 清单分类修正记录

1. `scripts/data/trace-confirm-payload-golden.json`：原归"保留 scripts/"，修正为"随测试迁移"（测试伴生 golden）。
2. `tmp/` 新增的 `tt-golden-capture.mjs`、`tt-probe.mjs`、`golden-run1.json`：归页面拆分在途工作的调研产物，第五步随该批次归类。

## 在途计划状态核对（第二步产出）

- `.zcode/plans/phase3-page-split-plan.md`（阶段 3 拆分）：**进行中，9 步完成 8 步，3.2C 在途**。3.1A/3.1B/3.1C/3.3A/3.3B/3.3C/3.2A/3.2B 均有提交（967b519…a37d971，全部 2026-12-16）；3.2C（TraceCheckCard 拆分）为**未提交的并行工作**：`apps/web/src/pages/work/TraceCheckCard.tsx`（未跟踪）、`scripts/data/trace-check-card-split.test.mjs`（未跟踪，TDD 红灯设计，已注册进 `apps/web/package.json`）、`TraceTimeline.tsx` 修改中、`tmp/tcc-proof.mjs`/`tcc-smoke.mjs` 工具在用。第五步执行时据此修正：`tcc-*`、`tt-*`、`golden-run1.json` 保留 `tmp/` 原位不动。「删两处重复」待用户拍板。已补建规范归属 `specs/changes/2026-12-16-split-large-pages/`，原计划文件保留 `.zcode/`（工具产物）。
- `.zcode/plans/plan-sess_cfc61163-*.md`（旁挂节点「harness 优化空间」）：**四阶段全部实现**——共享层（`assist-harness-space.mjs` + 测试 + 提交 cdb9fb5）、旁挂面板（并入 `AssistJudgePanel.tsx`，非计划中的独立文件，功能等价）、级联自动跑（`cascade-run.ts` / `LlmCascadeDesk.tsx` 的 sideJudgment）、图示与校验（`verify-decision-graph.mts` 第 5 节）。有效内容第三步提炼进 `assist` 模块（口径取舍进 `decisions/`），原计划文件保留原位。
- 并行冲突检查：`repo-migration` 与 `split-large-pages` 两个变更均不修改模块规格行为条款（前者纯路径调整与规格新建，后者行为零变化），无规格并行冲突。

## docs/ 53 个文件的逐份分类（第三步产出）

口径：**提炼**＝现行内容已进模块 spec.md 或第四步迁往 specs/ 对应位置，原文件保留为历史依据；**保留**＝原稿、历史版本或档案，原位不动。首版不建各模块 `architecture.md`：结构信息已由各子项目 README 与专项文档承载（`services/api/README.md`、`ASSIST-NODE-CONTRACT.md` 等），spec.md 的「依据」节链接，避免同一信息两处维护；待对应模块下次实质变更时再沉淀。

| 分类 | 文件 |
|---|---|
| 迁往 specs/（第四步移动） | `ASSIST-NODE-CONTRACT.md` → `specs/assist/contracts/node-contract.md`；`DATA-CONTRACT.md` → `specs/trace-data/contracts/data-contract.md`；`POSITIONING.md` → `specs/docs/positioning.md` |
| 内容已提炼进 spec.md，原文件保留为依据 | `PRD.md`（18 场景全部归属四模块）、`HOME3-PREVIEW.md`、`SOP.md`、`COLLABORATION-FLOW.md`、`GUIDE-STRUCTURE.md`、`GUIDE-POLISH.md`、`COMPONENTS.md`、`OUTLINE-CORE-V13.md`、`REFACTOR-FOLLOWUP.md`、`LANGFUSE-LIVE-INTEGRATION.md`、`REAL-DATA-WORKSPACE.md`、`TRACE-WORKSPACE.md`、`PRACTICE-INTEGRATION-V3.md`、`DEMO-STORAGE.md`、`ASSIST-SOURCE-REFERENCES-PLAN.md`、`DEBUG-CONSOLE-INTEGRATION-PLAN.md`、`GENERAL-INVESTIGATION-METHOD.md` |
| 历史方案/验证/基线，保留原位 | `CODE-CLEANUP-PLAN.md`、`CODE-OPTIMIZE-PLAN.md`、`CODE-SPLIT-PLAN.md`（阶段 3 进行中部分已建 `specs/changes/2026-12-16-split-large-pages/`）、`INVESTIGATION-FOUR-PAGE-DESIGN.md`、`INVESTIGATION-IMPLEMENTATION-PLAN.md`、`PRODUCTION-MIGRATION-PLAN.md`、`MIGRATION-BASELINE.md`、`ASSIST-SOURCE-REFERENCES-VERIFICATION.md`、`LAYOUT-AUDIT.md`、`OPTIMIZATION-ROADMAP.md`、`PREFACE-REBUILD.md`、`UX-REVIEW.md`、`VISUAL-RESET.md`、`PROTOTYPE.md`（`cleanup-hygiene` 测试硬读，第四步处理）、`PAGES.md`（已被 `HOME3-PREVIEW.md` 接替）、`HERO-CONCEPTS.md`、`HOME-V12.md`（已被 v0.12+ 覆盖）、`PREFACE-READING-NOTES.md`、`product/README.md`（第四步更新指向） |
| 原稿与档案，保留原位 | `docs/` 根 3 份 PDF 与 PPT 大纲（课程原稿）；`docs/archive/` 5 份旧首页版本；`investigation-method-review-20261130/` 4 份（长期证据，暂留原位）；`platform-architecture.svg` |

PRD §8 的 18 条场景归属：`trace-data` 1/2；`practice` 3/4/5/7/10/17/18；`assist` 6/12/13；`guide` 8/9/11/14/15/16。旁挂口径沉淀为 `specs/assist/decisions/2026-12-16-harness-space-side-judgment.md`。

## 遗留事项

- `test:assist:sources:browser` 基线判定为**既有缺陷**：2026-12-16 两次复验（3.2C 提交前后各一次）均失败于「辅助判断」按钮等待超时（`assist-sources-check.mjs:73`，正则 `/^辅助判断/`）。根因：提交 `90ed3ab`（代码优化等级 0-3）将按钮文案改为「AI辅助判断」（`assist-judge-specs.ts` 的 `buttonLabel`），检查脚本正则未随页面演进更新——与 `test:guide` 同类的既有失败。按迁移边界单列不修（修复属独立后续变更）；该脚本暂留 `scripts/pages/`，路径不切换。
- `test:assist:sources:storage` 基线已补齐：2026-12-16 通过（`{"snapshotImmutable":true,"refreshReadable":true}`，4182 环境）。
- 既有失败 4 条（guide/playback/e2e/semantic）单列，不阻塞迁移，迁移后失败集合不得扩大。

## 第五步归类结果（2026-12-16 执行）

引用验证先行：三个 assist 页面检查脚本（`assist-node-editor-check.mjs` 等）的输出目录用 `mkdir recursive` 自动重建，移动旧截图安全；`jscpd-before-cleanup.json` / `jscpd-report.json` 中的 `assist-preview-v3/` 为历史扫描快照数据，非活引用。

| 动作 | 对象 | 去向 |
|---|---|---|
| 已移动 | `tmp/probe_*.mjs` 15 个（trace 数据调研探针） | `_analysis/trace-investigation/` |
| 已移动 | `tmp/{assist-node-editor,assist-preview-v3,assist-settings-v2-acceptance}/` 截图目录 | `_analysis/assist-settings-acceptance/` |
| 保留 `tmp/` 原位 | `tcc-proof.mjs`、`tcc-smoke.mjs`、`tt-probe.mjs`、`tt-golden-capture.mjs`、`golden-run1.json` | 3.2C 在途工作在用（见上节状态核对） |
| 保留 `tmp/` 原位 | `split-*`、`*-proof`、`*-smoke`、`dd-*`、`scd/scf/pd/pdh/pjd/pjp/alm/cd/srm/tts` 系列、`jscpd-*`、`settle-*`、`drop-cases-redundancy.mjs`、`fix-golden-inputs.mjs` | 拆分工作在用工具与证明产物（阶段 3 整体在途，可能复测） |

冒烟脚本判断（第五步第 2 项）：8 个 `*-smoke.mjs` 与 `scripts/data/` 下 8 个 `*-split.test.mjs` 正式结构测试一一对应（alm→assist-locate-mocks、cd→cascade-desk、dd→decision-desk、pd/pdh→practice-decision、scf→session-cases、tcc→trace-check-card（3.2C 在途）、tts→trace-timeline-steps），正式覆盖已存在，冒烟脚本为拆分期一次性还原证明工具，**不转正式测试**，保留 `tmp/` 至拆分收尾统一清理。
| 保留根目录 | `_build_ppt.py` 等 6 个 PPT 工具 | 课程在用 |
| 保留 `scripts/` | 日志与报告（`audit-baseline/`、`jscpd-report/` 等） | 基线在用 |

`tmp/` 由 69 项降为 51 项。`_analysis/` 已在 `.gitignore` 忽略，收尾时整目录删除。

## 第六步批次执行记录（2026-12-16）

TDD 纪律：每批先在 `tests/structure/spec-structure.test.mjs` 加"旧位置不存在"断言跑红，迁移后跑绿。

| 批次 | 旧位置 → 新位置 | 引用更新 | 验证结果 |
|---|---|---|---|
| structure | `scripts/structure/` 3 个测试 → `tests/structure/` | apps/web `test:unit` 3 处 | 断言红→绿；3 测试 12 用例通过 |
| pages | `scripts/pages/` 17 个检查 → `tests/pages/`（`layout-audit.mjs` 留待第七步拆分；`assist-sources-check.mjs` 基线失效暂留） | apps/web 7 处命令、根 README、ASSIST-SOURCE-REFERENCES-VERIFICATION 链接 | home/reading/layout/data/perf 退出码 0；guide/playback/e2e/semantic 退出码 1 且失败点与基线一致 |
| 决策图 | `apps/web/scripts/verify-decision-graph.mts` → `tests/practice/` | import 路径、`specs/practice/spec.md`、`specs/assist/decisions/` 实现位置 | 迁移前后均 0 失败、退出码 0 |
| data | `scripts/data/` 整目录 90 文件（82 test + 4 check + semantic-fixtures + golden + fixtures/）→ `tests/data/` | 四份 package.json 106 处、`tests/pages/trace-workspace-check.mjs` 夹具引用、`audit-unused-exports.mjs` 5 处（扫描加 `tests/`、分类前缀扩展）、4 处现行注释、验证文档链接 | test:unit 519 全绿（基线 515 + 4 新结构断言）；assist:config 51、api 24、shared 12、assist:sources 45 全过；audit 判定无变化；test:data 通过 |

执行日增减说明：`scripts/data/` 由快照 79 test 增至 82 test——3.2C 提交（486eb44）新增 `trace-check-card-split.test.mjs`，阶段 3 拆分新增 `trace-timeline-steps-split.test.mjs`、`practice-decision-split.test.mjs`（基线扫描后落地）。

迁移引入并已修复的问题：`trace-workspace-check.mjs` 多行 import 尾部 `../data/semantic-fixtures.mjs`（单行 grep 未匹配），迁移后 e2e/semantic 一度报 `ERR_MODULE_NOT_FOUND`，改为 `../../scripts/data/` 修复；data 批次后统一改回 `../data/`。失败集合最终与基线完全一致。

`test:assist:sources:browser` 既有缺陷（按钮文案演进、脚本正则未跟上）单列不修，`assist-sources-check.mjs` 暂留 `scripts/pages/`。

## 第七步执行记录（2026-12-16）

**layout-audit 混合工具拆分**：`--verify` 断言（原 52-257 行）逐字搬移到 `tests/pages/layout-verify.mjs`，分两层——`verifyReports(reports)` 纯数据断言、`verifyInteractions({page, browser, output})` 浏览器交互断言；`scripts/pages/layout-audit.mjs` 保留测量与截图，`--verify` 时调用拆出模块，命令与参数不变。配正式测试 `tests/pages/layout-verify.test.mjs`（正常样本全过 + 5 类不合格样本逐字段断言抛错：溢出/密度档/行长/跨页左缘/侧栏折叠），注册进 apps/web `test:unit`。拆分后 `test:layout` 通过且对比度数值与拆分前一致（teal 5.64 / amber 7.29）。

**既有缺陷单列（3 条，均非本次迁移造成，不在搬迁中修复）**：

| 脚本 | 失效点 | 根因 |
|---|---|---|
| `tests/pages/assist-settings-check.mjs` | 引用 `/src/pages/work/GateAssist.tsx`（组件文件不存在） | 提交 `90ed3ab` 删除 GateAssist 组件（并入 spec 驱动辅助面板），脚本未同步更新 |
| `scripts/pages/assist-sources-check.mjs` | 「辅助判断」按钮等待超时（`:73`） | 同提交 `90ed3ab` 将按钮文案改为「AI辅助判断」，脚本正则 `/^辅助判断/` 未跟上 |
| `tests/pages/migration-browser-acceptance.mjs` | 4.3 reload=null（1/3 通过） | 2026-12-08 基线 5/5 已失效：页面存储行为演进后刷新记录丢失，脚本与场景数（5→3）均演进过 |

**独立验收复跑**：`verify-decision-graph.mts` 0 失败；`audit-unused-exports.mjs` 判定无变化（零引用导出为空）；`migration-browser-acceptance` 见上表单列。

**最终文件差异**：产品代码仅 3 处允许的差异——`trace-confirm-payload.ts` 与 `assist-locate.mjs` 注释里的测试路径、`packages/shared/package.json` 测试命令路径；提示词、路由、存储迁移逻辑、原始数据（`data/`）、日常配置零改动。

**完整回归（全部退出码 0）**：`test:unit` 526 全绿（基线 515 + 4 结构断言 + 6 layout-verify + 1 拆分断言）；`test:assist:config` 51；api 24；shared 12；`assist:sources` 45；`build` 成功；页面检查 home/reading/layout/data/perf 通过，guide/playback/e2e/semantic 既有失败点与基线一致。
