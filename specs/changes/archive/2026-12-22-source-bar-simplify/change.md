# 数据源栏简化：去掉实时/本地切换，加打开调试台入口

## 为什么改

- 实操操作区默认就是实时数据，实时 ⇄ 本地导出的切换开关日常几乎不用，占顶栏位置。
- 调试台目前只能从级联台的「去调试台修复」进入，且仅候选结论可修复时才出现；需要一个随时可点的直接入口。

## 影响哪里

- 模块：trace-data（第 3 节「双数据源切换」）。
- 代码：
  - `apps/web/src/app/DataSourceSwitch.tsx`：删实时/本地单选切换；保留 Langfuse 项目下拉、AI 配置入口与「服务端不可用时自动回退默认来源」的效应；新增「打开调试台」按钮（预取 `chatUrl` + `window.open` 兜底，复用 `useDebugChatUrl` 的跳转模式）。
  - `apps/web/src/styles/practice.css`：删 `.pt-source-switch` 相关规则，新增 `.pt-debug-entry`。
  - `apps/web/src/styles/trace-timeline.css`：按钮复位选择器里清理 `:not(.pt-source-switch)`。
  - `apps/web/src/app/App.tsx`：顶栏「数据来源说明」弹窗文案同步（不再说可在实操操作区切换实时/本地）。
  - `tests/pages/trace-workspace-check.mjs`：去掉单选切换点击步骤（默认即实时，语义不变）。
- 服务端 `?source=` 契约不变：本地导出仍可经 API `?source=export` 访问，前端不再提供切换 UI；实时不可用时仍自动回退默认来源。
