# 验证记录（阶段 3 收尾补录）

- 归档日期：2026-12-23（代码步骤完成于 2026-12-16，本次做收尾验证并归档）。
- 范围：阶段 3 九步（会话案例页 3.1A–3.1C、实操决策页 3.3A–3.3C、时间线页 3.2A–3.2C）；级联台按结论不动。
- 约束：等级 4「只移动不改写」，唯一改写类步骤 3.2A 以金样钉死行为。

## 本次归档前执行（2026-12-23）

| 检查 | 结果 |
| --- | --- |
| `npm run test:unit`（仓库根，纯委托 apps/web） | **561 通过，0 失败**（`tests 561 / pass 561 / fail 0`） |
| `npx tsc --noEmit`（apps/web） | 退出码 0，0 错 |
| 零引用扫描 | 活动代码、测试、规格不引用本变更的未归档路径或已拆出的旧文件；仅 `specs/changes/archive/2026-12-16-repo-migration/` 历史记录保留旧路径文本 |
| 结构测试（含在 test:unit 内） | `tests/data/trace-check-card-split.test.mjs`、`tests/data/trace-timeline-split.test.mjs`、金样 `tests/data/trace-confirm-payload-golden.json` 等全部通过 |
| `scripts/` 现状 | 仅 `dev-split.mjs`、`pages/layout-audit.mjs` |

## 历史步骤

九步逐项完成项与对应提交见 `tasks.md`。各步骤原有结构测试/块级还原证明/页面冒烟按当时验收链执行。

## 未做与移交

- 会话案例页删两处重复实现（右键菜单「在新窗口打开」约 80 行、双击填示例 Session ID 的隐藏菜单约 40 行）：**未批准**，已移交 `specs/changes/2026-12-23-cases-redundancy-followup/change.md`。
- jscpd 复测对比基线（187 克隆 / 3.99%）：**未执行**——基线报告是本地 `tmp/` 产物，2026-12-23 随 `tmp/` 清理移除且口径未留文档，无法同口径复测；拆分验收以结构测试与金样为准。
- 过程产物（生成器、证明、冒烟、金样）：2026-12-23 随本地 `tmp/` 清理移除（原计划归类到 `_analysis/split-large-pages/`，因 `_analysis/` 同样收尾删除，改为直接清理）；正式行为钉死以 `tests/` 下的结构测试与金样为准。
