# AI 辅助验收

## 新增

无。

## 修改

- `apps/web/src/pages/work/AssistJudgePanel.tsx`：恢复节点合同（`specs/assist/contracts/node-contract.md`「引用未通过校验时不自动采纳；用户可人工核对后采用」）的两处行为——`applyResult` 自动采纳前经 `canApplyCitations` 校验引用为 ready（manual 人工采纳不受限）；存档回填同样校验。0262bf3 改版时误删该守卫，needs_review 结果会被直接写入表单。
- `apps/web/src/pages/work/AssistJudgePanel.tsx`：恢复「人工核对后采用」按钮（needs_review 且未采纳时显示，人工采纳后接受方式写入引用记录）。合同同上，0262bf3 误删。
- `apps/web/src/components/CitationEvidenceItems.tsx`：引用表格材料列恢复「定位原材料」按钮（原路径可对应时），打开「原始记录位置」弹窗。0262bf3 表格化时删了按钮渲染但整条链路（props、回调、`AssistSourceLocation` 弹窗、决策台与级联接线）都保留，属半成品删除。
- `apps/web/src/styles/assist-references.css`：表格材料列内定位按钮样式。
- `scripts/pages/assist-sources-check.mjs`：文件由 GBK 转回 UTF-8（12 月 8 日提交前被转码，中文断言全部乱码失效）；按钮正则适配现行「AI辅助判断」单按钮；引用断言适配 compact 证据弹窗与引用表格（`.assist-references` 内联区 → 「查看AI判断证据」弹窗；details/summary/pre/blockquote/mark → `.citation-ref-table` 行、摘录列、核对徽标）。验收意图不变：引用可回查、核对状态可见、定位原始记录、持久化 saved、导出含材料正文。
- `scripts/pages/assist-sources-check.mjs`：七节点预期状态按产品现状更新——H2（装配）自 0262bf3 起 `deskAssemblyStructure` 的 `specPending` 硬编码为 true（装配规范文本待定稿），mock 判定如实返回「证据不足、建议不清楚」，引用状态 pending 且不写引用记录；E1（环境）材料已接入环境观察记录，状态由 pending 变 ready。两者均为 0262bf3/a105f47 的产品变化，非本次迁移损失。

## 删除

无。
