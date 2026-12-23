# 验证记录

## 类型检查

- `cd apps/web && npx tsc --noEmit`：通过，无报错（2026-12-22）。

## 单元测试电池

- 根目录 `npm run test:unit`：530 项全部通过，0 失败（2026-12-22）。

## 浏览器冒烟（对 127.0.0.1:4173 既有 dev server，脚本 `%TEMP%/zcode-repro/source-bar-smoke.mjs`，Playwright msedge 无头）

- `#/cases` 页：
  - 「实时数据」「本地导出」单选：0 个（已删除）；
  - 「打开调试台」按钮可见；
  - Langfuse 项目下拉 1 个（live + 6 项目时显示）；
  - AI 配置入口可见。
- 点击「打开调试台」：新标签页打开 `http://10.8.167.191:30423/ucopilot-ui?debug`（healthz 返回的真实 chatUrl）。
- `#/assist-settings` 页：数据源栏同样渲染，「打开调试台」按钮 1 个。
- 页面无 JS 报错；截图存 `%TEMP%/zcode-repro/source-bar-smoke.png`。

## 未执行项说明

- `npm run test:e2e`（trace-workspace-check.mjs）未整体跑：该套件在 `.tw-phase>header>h3` 处有既有失效点（页面已改阶段标签页结构，测试仍按旧三段结构查），与本次改动无关。本次已同步删去该文件里对实时/本地单选的点击步骤，默认实时语义不变。
