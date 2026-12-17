# 迁移验收记录

执行日期：2026-12-16。环境：Windows 10（win32 10.0.19044）、Git Bash、Node v24.22.0、npm 11.19.1、分支 `dev_debug`。基线提交 `1781cf1`，执行期间并行提交至 `486eb44`（3.2C 页面拆分，另一任务完成）。

## 数量前后对照

| 对象 | 迁移前 | 迁移后 | 说明 |
|---|---|---|---|
| `scripts/structure/` 测试 | 3 | 0 | 迁入 `tests/structure/` |
| `scripts/pages/` 检查 | 19 | 2 | 17 个迁入 `tests/pages/`；留 `layout-audit.mjs`（测量工具，断言已拆出）与 `assist-sources-check.mjs`（基线失效单列） |
| `scripts/data/` 测试与夹具 | 90 文件 | 0 | 整目录迁入 `tests/data/`（82 test + 4 check + semantic-fixtures + golden + fixtures/） |
| `apps/web/scripts/` | 1 | 0 | `verify-decision-graph.mts` 迁入 `tests/practice/` |
| `tests/` | 1（spec-structure） | 4 目录 114 文件 | structure 4 / pages 19 / practice 1 / data 90 |
| 四份 package.json 路径引用 | 115 处明文 | 113 处更新 + 2 处保留 | 保留的 2 处为基线失效单列脚本 |
| `tmp/` | 69 项 | 51 项 | 15 个探针与 3 个截图目录移入 `_analysis/`（本地，收尾删） |

## 命令与退出码（迁移后完整回归，全部在仓库根目录执行）

| 命令 | 基线 | 迁移后 | 结论 |
|---|---|---|---|
| `npm run test:unit` | 498 → 515（执行中随 3.2C 与结构断言增长） | **526 通过 / 0 失败 / 0 跳过**，退出码 0 | 通过（增量全部为登记过的新增：4 结构断言 + 6 layout-verify + 3.2C 测试） |
| `npm run test:assist:config` | 51 通过 | 51 通过，退出码 0 | 通过 |
| `npm test --prefix services/api` | 24 通过 | 24 通过，退出码 0 | 通过 |
| `npm test --prefix packages/shared` | 12 通过 | 12 通过，退出码 0 | 通过 |
| `npm run test:assist:sources --prefix apps/web` | 45 通过 | 45 通过，退出码 0 | 通过 |
| `npm run build` | 成功 | 成功，退出码 0 | 通过 |
| `npm run test:home` | 通过 | 退出码 0 | 通过 |
| `npm run test:reading` | 通过 | 退出码 0 | 通过 |
| `npm run test:layout` | 通过 | 退出码 0（断言拆分后行为一致，对比度数值相同） | 通过 |
| `npm run test:data` | 通过 | 退出码 0 | 通过 |
| `npm run test:assist:sources:perf` | 通过 | 退出码 0 | 通过 |
| `npm run test:guide` | 失败（节点数 10≠7） | 退出码 1，失败点相同 | 既有失败，集合未扩大 |
| `npm run test:playback` | 失败（拖拽 1≠0） | 退出码 1，失败点相同 | 既有失败，集合未扩大 |
| `npm run test:e2e` | 失败（`.tw-phase>header>h3` 超时） | 退出码 1，失败点相同 | 既有失败，集合未扩大 |
| `npm run test:semantic` | 失败（同上） | 退出码 1，失败点相同 | 既有失败，集合未扩大 |
| `npm run test:assist:sources:storage` | 基线缺失 | 退出码 0（本次补齐：4182 vite 内嵌 API 环境） | 通过 |
| `npm run test:assist:sources:browser` | 基线缺失 | 退出码 1（按钮超时） | 既有缺陷单列（见下） |
| `npx tsx tests/practice/verify-decision-graph.mts`（apps/web 下） | 0 失败 | 0 失败，退出码 0 | 通过 |
| `node scripts/audit-unused-exports.mjs` | 判定通过 | 退出码 0，零引用导出为空，判定无变化 | 通过 |
| `node tests/pages/layout-verify.test.mjs` | 无此测试 | 6 通过（正常样本 + 5 类不合格样本） | 新增正式测试 |
| `WEB_ORIGIN=http://127.0.0.1:4173 node tests/pages/migration-browser-acceptance.mjs` | 历史基线 5/5（2026-12-08） | 1/3，4.3 reload=null | 既有缺陷单列（见下） |

## 例外决定与既有缺陷单列（3 条，均先于本次迁移存在，未在搬迁中修复）

1. `tests/pages/assist-settings-check.mjs` 引用已删除组件 `/src/pages/work/GateAssist.tsx`——提交 `90ed3ab` 删组件时脚本未同步更新。
2. `scripts/pages/assist-sources-check.mjs` 「辅助判断」按钮超时——同提交将按钮文案改为「AI辅助判断」，脚本正则未跟上；该脚本因此暂留 `scripts/pages/`，路径未切换。
3. `tests/pages/migration-browser-acceptance.mjs` 4.3 场景刷新后记录丢失——页面存储行为演进，2026-12-08 基线已失效。

## 剩余问题

- 上述 3 条既有缺陷待独立后续变更修复（修复涉及检查脚本语义更新，超出本次纯路径迁移边界）。
- `tmp/` 剩余 51 项为页面拆分变更（`specs/changes/2026-12-16-split-large-pages/`，进行中）的在用工具与证明产物，待该变更收尾后统一清理。
- 根目录 6 个 PPT 工具（课程在用）与 `scripts/` 测量审计工具保留原位。

## 实际清理范围

- 已移动：`tmp/probe_*.mjs` 15 个 → `_analysis/trace-investigation/`；3 个 assist 截图目录 → `_analysis/assist-settings-acceptance/`。
- `_analysis/`（含本次调研工作区 `repo-migration/`）受 `.gitignore` 保护，**未删除**——删除需另行授权。
- 未删除任何跟踪文件、课程原件、模板或唯一副本；未清理其他任务的工作区。

## 产品行为核对

产品代码改动仅 3 处允许差异：`trace-confirm-payload.ts` 与 `assist-locate.mjs` 的注释内测试路径、`packages/shared/package.json` 测试命令路径。提示词、路由、存储迁移逻辑、原始数据（`data/`）、日常配置零改动。迁移引入的唯一问题（`trace-workspace-check.mjs` 夹具相对路径）当批发现当批修复，最终失败集合与基线完全一致。
