# 浏览器验收修复记录

执行日期：2026-12-16。环境：Windows 10（win32 10.0.19044）、Git Bash、Node v24.22.0、分支 `dev_debug`。隔离验收环境：`_analysis/browser-acceptance/serve.mjs`（vite + cacheDir 按端口隔离），4183 端口（`ASSIST_LLM_MODE=mock DATA_SOURCE=export`）。

## 三条既有缺陷的根因与修复

### 1. `tests/pages/assist-settings-check.mjs`（GateAssist 已删除）

- 根因：`90ed3ab` 合并 10 个辅助面板为规格驱动的 `AssistJudgePanel` 时删除 `GateAssist.tsx`，脚本未同步。
- 修复：渲染段改为 `AssistJudgePanel` + `assistJudgeSpecs.D1`（props 按 D1 规格只读材料），后续断言（判定写入、localStorage `agent-tuning-assist-results-v1` 的 `configRevision`、改配置 reload 回填）不变。
- 验证：6/6 通过，退出码 0。

### 2. `assist-sources-check.mjs`（按钮正则匹配不上）

- 根因（两层）：
  - 文件本身 GBK 编码（12 月 8 日检查通过后、提交前被转码），Node 按 UTF-8 解析致全部中文字面量乱码——种子 brief 乱码被 `requireLocateIssue` 拒绝导致不发 POST，`waitForResponse` 的未处理 rejection 崩溃掩盖真错误。全代码树仅此一个非 UTF-8 文件。
  - 断言停留在 21b9de6 时代的 UI：`a57ad29` merge 把 0262bf3 已删除的旧断言（人工核对按钮、定位按钮、details/blockquote/mark 内联引用）恢复回来，与 0262bf3 起的表格化引用 + compact 证据弹窗不符。
- 修复：
  - 文件转回 UTF-8（HEAD 的 GBK 版本经 `TextDecoder('gbk')` 解码后写回），重放两处按钮正则（`/^辅助判断/` → `/^AI辅助判断/`）。
  - 断言适配现行 UI：`.assist-references` 内联区 → 「查看AI判断证据」compact 弹窗（`.pt-locate-evidence`）；details/summary/pre/blockquote/mark → `.citation-ref-table` 行、摘录列、核对徽标；提交弹窗先展开 `.pt-settle-archive` 外层；定位证据列表同样表格化。验收意图不变。
  - 七节点预期状态按产品现状：H2（装配）自 0262bf3 起 `specPending` 硬编码 true（装配规范待定稿）→ pending 且不写引用记录；E1（环境）材料已接入环境观察 → ready；级联路线图节点 14 → 17（afbbfdb 加 H1A/H4E 分支）。
  - 场景隔离：`open()` 种子时清 `agent-tuning-assist-results-v1`（判断结果持久化为后来新增，旧检查各场景共用 traceId+stepKey+nodeId 会互相串场）。
- 验证：15/15 通过（七节点单跑、quote 定位/导出/导入、步骤与会话定位、invalid 人工核对、过期响应、级联六宽度、手机 390），退出码 0，页面零错误。

### 3. `tests/pages/migration-browser-acceptance.mjs`（4.3 刷新后记录丢失）

- 根因：脚本用过时存储布局——排查草稿按产品设计只留会话内存（刷新不恢复），已生成记录（stage≥3）经 `saveTraceRecord` 落 `agent-tuning-settle-records-v1`。产品未丢数据，脚本读错位置。
- 修复：4.3 改为经产品函数 `saveTraceRecord` 写入 stage 3 记录后 reload 验证读回；8.1/8.4 改用现行导入导出与指纹路由。
- 验证：5/5 通过，退出码 0。

## 修复中发现并恢复的合同行为（0262bf3 误删，非本次迁移损失）

`specs/assist/contracts/node-contract.md`：「askUser 非空、引用缺失或引用未通过校验时不自动采纳；用户可人工核对后采用，接受方式写入引用记录」「原路径和指纹都可对应时，才允许查看原始记录位置」。0262bf3（12 月 8 日 UX 改版）删除了三处实现但未同步合同，检查断言只删了一半，随后 GBK 转码掩盖至今：

| 恢复项 | 位置 | 说明 |
|---|---|---|
| 未核实不自动采纳守卫 | `AssistJudgePanel.applyResult` | 照 21b9de6 原样：`!manual && !canApplyCitations(context)` 时不采纳；存档回填同样校验 |
| 「人工核对后采用」按钮 | `AssistJudgePanel` verdict 区 | needs_review 且未采纳时显示，人工采纳绕守卫并写 `acceptedBy: "manual"` |
| 「定位原材料」按钮 | `CitationEvidenceItems` 材料列 | 0262bf3 表格化时删了按钮渲染但整条链路（props、回调、`AssistSourceLocation` 弹窗、决策台与级联接线）全保留，属半成品删除；原路径可对应时显示 |

另修复一处状态不一致：`runJudge` 成功后 `persist` 的 `applied` 原无条件写 true，引用未核实时存档与实际采纳不符（回填回流 `setApplied(true)` 显示「已写入」）——改为按 `canApplyCitations` 如实记录。

未恢复项：0262bf3 把引用展示从 details/summary + blockquote/mark 高亮改为表格（摘录/核对徽标/材料三列），为明确的展示形式决策，引用内容与核对状态仍完整可见，检查断言按表格适配。

## 命令与退出码

| 命令 | 结果 |
|---|---|
| `node tests/pages/assist-settings-check.mjs`（4194 隔离配置环境） | 6/6 通过，退出码 0 |
| `ASSIST_TEST_BASE_URL=http://127.0.0.1:4183 node tests/pages/assist-sources-check.mjs` | 15/15 通过，退出码 0 |
| `WEB_ORIGIN=http://127.0.0.1:4281 node tests/pages/migration-browser-acceptance.mjs` | 5/5 通过，退出码 0 |

## 全电池回归

| 命令 | 结果 |
|---|---|
| `npm run test:unit`（根） | 526 通过 / 0 失败，退出码 0（结构断言更新后全量复跑） |
| `npm run test:assist:sources`（apps/web） | 45/45 通过，退出码 0 |
| `npm run test:home` / `test:reading` / `test:layout` / `test:data`（apps/web） | 全部通过，退出码 0 |
| `npm run test:guide` / `test:playback` / `test:e2e` / `test:semantic`（apps/web） | 退出码 1，失败点与迁移验收基线一致（guide 级联节点数、playback 拖拽选择、e2e/semantic 三栏标题超时），既有失败集合未扩大 |
| `npm run build`（apps/web） | 通过，退出码 0 |
