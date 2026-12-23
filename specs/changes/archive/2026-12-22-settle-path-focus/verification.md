# 验证记录

- `cd apps/web && npx tsc --noEmit`：通过，无类型错误。
- `cd apps/web && node --test ../../tests/data/settle-record.test.mjs`：6/6 通过。
- `cd apps/web && npm run test:unit`：561/561 通过。
- `cd apps/web && npm run build`：构建通过。
- 浏览器验证（在跑的 4173 dev 服务 + 种子排查记录，人工排查与 AI 辅助两种入口）：
  - 弹窗内不再渲染判定路径说明段（`.pt-settle-tier-hint` 数量 0）。
  - 判定路径渲染 4 个节点：3 个线索步（源头「模型输入 → 否」、中间判否「工具侧 → 否」、落点「工具运行条件 → 是 ⇒ 工具」）+ 1 行「已排除 3 步：历史相关、Prompt 装配、Skill 选用」；点开已排除行可见各步理由与「依据」按钮。
  - AI 辅助入口展示 6 个「依据」按钮，顶部核对方式标签为「AI 辅助」；步骤行不再逐个重复 LLM 辅助标签。
  - 计算样式：步骤标题 13px、源头/落点标题 14px、理由 13px/1.65 且带左侧竖线，不再被默认 15px 正文规则覆盖。
