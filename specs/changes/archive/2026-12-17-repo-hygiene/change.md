# 2026-12-17 仓库卫生收尾

全项目审查（规范/清晰/简单/易开发四维度）后的收尾变更。审查结论：骨架健康，债务集中在测试双清单、README 过期、scripts/ 残留与 work/ 命名混用。

## 做了什么

1. **统一测试清单**：8 个只在根 package.json 注册的测试文件（decision-desk-split、cascade-desk-split、assist-locate-mocks-split、session-cases-split、assist-preview-route、assist-settings-page-count、assist-panel-status、spec-structure）并入 apps/web 的 `test:unit`；根 `test:unit` 改为纯委托 `npm run test:unit --prefix apps/web`。消除「apps/web 内直接跑只得 498、根跑 526」的假绿风险。结构测试 `tests/structure/spec-structure.test.mjs` 新增断言钉死：根必须纯委托、8 文件必须在 apps/web 清单。
2. **README 更新**：目录树补 `tests/`、`specs/`，拆开 docs/ 与 scripts/；新增开发规范入口（specs/AI_DEV_SPEC.md、AGENTS.md、specs/docs/module-overview.md、specs/changes/）；开发检查节注明根 `test:unit` 与 apps/web 等价。
3. **scripts/ 清理**：删除本地残留（13 个 *.log、jscpd-report/、audit-baseline/，均未进 Git）；9 个一次性度量审计工具归档到本目录 `tools/`（audit-jscpd-summary、audit-unused-exports、measure-assembly-breakdown、measure-common、measure-input-space、measure-judge-catalog、measure-node-inputs、probe-giant-result、serve-prod-like）。scripts/ 仅保留活工具 dev-split.mjs 与 pages/layout-audit.mjs（均有 package.json 引用）。
4. **work/ 命名统一**：五个 kebab-case 组件文件转 PascalCase（PracticeMaterialsInput、PracticeMaterialsJudge、TraceStepCards、TraceStepHistory、TraceStepValues），规则固化为「.tsx 组件文件 PascalCase、.ts 纯逻辑 kebab-case」；纯重命名，内容与行为零变化。

## 不做什么（审查后决定）

- **不合并 message-text.mjs 与 read-message.mjs**：`tests/data/message-text.test.mjs` 明确钉死两套解析行为有意分歧（服务端摘要解析紧凑过滤、前端阅读解析宽松带兜底），测试标题即「不并进摘要解析」。合并任一方向都会改现有行为，违反「不能改动现有的功能」红线。
- **不继续拆大文件**：时间线页与级联台两个 800+ 行单组件维持现状，留待后续需要时再拆。

## 验收

- `npm run test:unit`（apps/web 内与仓库根两处）均 527 绿（526 基线 + 新增 1 条清单断言）。
- `npx tsc --noEmit` 0 错。
- scripts/ 仅剩 dev-split.mjs、pages/layout-audit.mjs，package.json 引用无断链。
