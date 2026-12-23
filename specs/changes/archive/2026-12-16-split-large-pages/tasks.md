# 四大页面拆解任务（阶段 3）

[变更说明](change.md)。执行顺序：3.1A → 3.1B → 3.1C → 3.3A → 3.3B → 3.3C → 3.2A → 3.2B → 3.2C。

## 会话案例页 SessionCases（原 1340 行）

- [x] 3.1A 展示辅助函数下沉 `session-cases-format.tsx`（提交 967b519）
- [x] 3.1B 原始数据速览弹窗分家 `TraceRawDataModal.tsx`（提交 f6daf20）
- [x] 3.1C 详情视图分家 `SessionCasesDetail.tsx`（提交 0eb2a23）

## 实操决策页 PracticeDecision（原 1067 行）

- [x] 3.3A 材料管线下沉 `domain/practice-judge-deps.ts`（提交 91c98cc）
- [x] 3.3B 刷新清草稿与调试跳转效应搬出 `practice-decision-hooks.ts`（提交 ce93fc9）
- [x] 3.3C 判断作答区分家 `PracticeJudgePane.tsx`（提交 1781cf1）

## 时间线页 TraceTimeline（原 1140 行）

- [x] 3.2A 提交载荷去重（改写类，金样 `trace-confirm-payload-golden.json` 钉死，提交 a37d971）
- [x] 3.2B 纯函数下沉 `trace-timeline-steps.ts`
- [x] 3.2C 确认卡视图分家 `TraceCheckCard.tsx`（提交 486eb44；结构测试 `scripts/data/trace-check-card-split.test.mjs` 随迁，原 978 行已低于 1200 验收线，不再继续按 ~800 目标拆）

## 级联台 LlmCascadeDesk（916 行）

- 结论：本阶段不动（2.4A 已拆走材料构造族与详情视图，剩余为共享运行状态的编排本体，硬拆收益小风险大）。

## 待用户拍板（未批准不做，已移交后续）

- [ ] 会话案例页删两处重复造轮子（右键菜单「在新窗口打开」约 80 行；双击填示例 Session ID 隐藏菜单约 40 行）——行为变化，单独提交；**未批准，已移交** `specs/changes/2026-12-23-cases-redundancy-followup/change.md`（前期分析脚本 `tmp/drop-cases-redundancy.mjs` 随 2026-12-23 `tmp/` 清理移除）。

## 收尾（全部步骤完成后）

- jscpd 复测对比基线（187 克隆 / 3.99%）：**未执行**——基线报告是本地 `tmp/` 产物，2026-12-23 随 `tmp/` 清理移除且口径未留文档，无法同口径复测；拆分验收以结构测试与金样为准。
- [x] 零引用扫描、`npx tsc --noEmit`、全电池
- [x] 写 verification.md 并归档到 `specs/changes/archive/`
