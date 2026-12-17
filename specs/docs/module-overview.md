# 模块分工导读

[开发规范](../AI_DEV_SPEC.md) · 制定日期：2026-12-16。判断一次工作复用还是新建模块时，先读本文。

## 模块与职责

| 模块 | 职责 | 主要代码位置 |
|---|---|---|
| `guide` 技术指南 | 首页、前言与章节阅读、总纲地图、交互讲解、课程导航 | `apps/web/src/pages/{home,preface,guide,learn,reading}` |
| `trace-data` 轨迹数据 | 实时（内网 Langfuse）与离线（本地导出）两种数据源、会话/轨迹查询与聚合、对外数据契约 | `services/api/`（client/store/queries/plugin）、`apps/web/src/pages/cases` |
| `practice` 调优实操 | 实操工作台：选会话与轨迹、步骤定位、人工判断与决策路线、级联核对、结果沉淀与导出、调试台入口 | `apps/web/src/pages/work`、`apps/web/src/domain` |
| `assist` AI 辅助 | LLM 定位与核对、旁挂判断、级联辅助、材料引用、提示词与模型配置、能力清单 | `packages/shared/assist-*`、`services/api/assist-locate*`、`apps/web/src/pages/settings` |

## 交界归属

- 数据契约（`/api/local-data/*` 的 schema 与字段）归 `trace-data`；页面操作顺序与人工判断归 `practice`；两者通过 `packages/shared/local-data-fields` 等共享类型衔接。
- AI 辅助的提示词正文、节点口径、配置草稿/生效机制归 `assist`；用户最终判断与记录落库归 `practice`。
- 调试台（`services/api/debug-console.mjs`、实操台调试跳转）暂归 `practice`：入口从实操台进入、共享实操材料与判断记录，尚无独立演进迹象。若后续出现独立长期职责（独立入口、独立数据流），再按规范三条件新建 `debug` 模块。
- 全站共用的界面规范（配色、字体、排版约定）拟沉淀到 `specs/_shared/docs/`，被至少两个模块引用时才建。

## 阅读顺序

1. [开发规范](../AI_DEV_SPEC.md)——目录组织与变更流程。
2. 本文——模块分工。
3. 目标模块的 `spec.md`——当前行为与验收场景。
4. 进行中的工作看 `specs/changes/`，已合并的看 `specs/changes/archive/`。

## 复用判断

- 同一问题域或能力域的迭代（如新增一个判断节点、扩展一种数据筛选）复用现有模块。
- 新建模块须同时满足：新的长期问题域、现有模块无法自然承载、后续持续演进。一次性任务、单页微调、Bug 修复不建模块。
