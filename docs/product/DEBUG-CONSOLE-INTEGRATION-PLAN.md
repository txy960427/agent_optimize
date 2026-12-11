# 实操台接入 DEBUG 控制台：定位 → 修复 → 验证闭环计划

2026-12-10。目标：演示动线全程以实操台为宿主——S0–S4 定位（现状不动）→ 新增「修复」步骤（接入 191 DEBUG 控制台）→ 新增「对照验证」视图（before/after trace 并排 + 生效证据链）→ S5 记录沉淀（现状不动）。**不改 191 一行代码**，全部改动在本仓库（apps/web 前端 + services/api 后端）。

## 0. 背景与已核实前提

- 演示叙事 = 指南「问题驱动路径」：追踪记录 → 总纲定位 → 专项方法（GAP，指向第 2/3/4 章）→ 验证（第 5 章微缩）→ 回归样本（数据飞轮）。本计划把 GAP 中「Harness 层怎么改」的一步现场化。
- 191 DEBUG 控制台（`http://10.8.167.191:30423/ucopilot-debug`）已部署可用；REST API CORS `*`；`/testtool` SPA 与聊天页均未设 X-Frame-Options/CSP，**可跨域 iframe**（2026-12-10 实测）。
- 191 agent 的 trace 落 Langfuse 项目 `10.8.167.191`（实例 `http://10.8.167.16:30000`）；实操台 `.env` 已配该项目（PROJECT_5），live 只读可直接看到。
- agent 埋点只挂 `langfuse_session_id`(=thread_id) 与 `langfuse_user_id`，**mode 名不在 metadata**；新 mode 会话的 trace 靠 thread id / 时间 / prompt 标记串定位。
- 191 mode-catalog 已有先例：`troubleshoot` 模式 `base:null, override:applied, sync:synced`，即他人发布的 debug 覆盖模式，与内置模式并列、可选中——证明「自建 mode 不影响他人」这条路是通的。
- **物理约束**：DEBUG 的「事件模拟」只能在真聊天页（`/ucopilot-ui?debug`）里推进会话；iframe 里打开 testtool 时事件无法到达会话（standalone）。重放步骤需切聊天页窗口（或 iframe 聊天页，见风险表）。

## 1. 总体设计

```
实操台（宿主，一个页面走完全程）
├─ S0–S4 现状不动：选 trace → 拆解 → 三标准 → 决策图 → 候选对象
├─ 【新增 A】修复面板（S4 候选对象产出后出现）
│   ├─ 候选对象 → 修复路由映射（见 §2；可修的给入口，不可修的给边界提示+章节指引）
│   ├─ 「打开 DEBUG 控制台」→ Radix 抽屉 iframe 嵌 191 /testtool
│   ├─ 版本状态条：后端代理读 /api/console/state（草稿数/最新版本/发布时间）
│   └─ 修复动作落库：Investigation 新增 fixAction 字段（改动有依据）
├─ 【新增 B】对照验证视图（验证阶段增强）
│   ├─ before = 本排查主 trace；after = 新 trace 选择器（thread id 粘贴/最新列表/关键词）
│   ├─ 生效证据链：mode-catalog 的 override=applied + sync=synced → 「已生效」徽标
│   └─ 并排对比：复用 TraceTimeline/RecordReader 渲染两条 trace 关键 observation
├─ 【新增 C】后端代理层：/api/debug-console/*（模式照抄 langfuse 代理）
└─ S5 记录沉淀：现状不动（fixAction + verificationResult 自动进入记录）
```

设计原则：沿用现有 hash 路由、plugin.mjs 路由前缀、Radix 抽屉、浏览器 investigation-store 落库模式；不引入新依赖；DEBUG 侧只读它的标准接口（REST + iframe），零侵入。

## 2. 候选对象 → 修复路由映射（决策表实测标识）

| 决策表候选 | 含义 | DEBUG 可修性 | 修复面板呈现 |
| --- | --- | --- | --- |
| `@prompt` | Prompt 装配不规范 | ✅ mode 的 system_prompt（`modes/<mode>/agent.yaml`） | 「在 DEBUG 中修复」入口 |
| `@skill` | Skill 选用/顺序不合理 | ✅ SKILL.md overlay（发布写 `/debug/skills/`） | 「在 DEBUG 中修复」入口 |
| `@tool` | 工具侧问题 | ✅ 工具描述（工具描述接口，仅描述） | 「在 DEBUG 中修复」入口 |
| `@memory` | 记忆/历史取回 | ⚠️ 无直接编辑 | 边界提示：经 mode/skill 间接影响，主路径见第 2 章「上下文与记忆」 |
| `@model` | 模型决策错误 | ❌ | 边界提示：DEBUG 不可修 → 第 3 章（选型/业务训练/量化） |
| `@environment` | 运行条件不支撑 | ❌ | 边界提示：DEBUG 不可修 → 第 4 章（归因边界与责任衔接） |
| `@architecture` | 架构设计 | ❌ | 边界提示：代码层 → 第 4 章/工程侧 |

边界提示本身是教学内容（第 0/4 章「归因边界」），不是缺陷；演示话术：「DEBUG 只覆盖 Harness 层——这正是责任边界」。

## 3. 实施步骤

### Step 0 踩点与素材准备（不改代码）

做什么：
- 在 191 项目（Langfuse `10.8.167.191`）选定或制造一条**可复现**异常 trace，根因落在 `@prompt`/`@skill`/`@tool` 之一（推荐 prompt：某 mode 的 system prompt 缺关键约束导致答非所问）。
- 确认同输入重放仍复现；记录 thread id。
- 在 DEBUG 控制台预建演示用 mode（如 `demo-fix`，从 default 继承，prompt 埋标记串 `DEMO-FIX-V1`），**不发布**（演示现场发）。
- 聊天页预登录（User1），开着 `?debug`。

验收标准：
- 实操台 live 模式按 sid/时间能找到该 trace；重放复现；`demo-fix` 草稿存在且未发布。

预期效果：演示素材与安全垫就绪。

### Step 1 后端 debug-console 代理（新增 C）

做什么：
- 新增 `services/api/debug-console.mjs`：fetch 封装（超时、错误分类 502 凭据/504 超时/503 网络，模式照抄 `langfuse-client.mjs`）。
- `plugin.mjs` 挂路由：`GET /api/debug-console/healthz`、`GET /api/debug-console/state`、`GET /api/debug-console/mode-catalog`，分别透传 191 的 `/api/console/healthz|state|mode-catalog`。
- `.env` / `.env.example` 新增 `DEBUG_CONSOLE_URL="http://10.8.167.191:30423/ucopilot-debug"`（不进 Git）。
- 单测：透传字段、错误映射、URL 缺失报变量名（沿用 `npm run test:unit` 既有模式）。

验收标准：
- 三个端点 curl 返回 200 且字段完整（state 含 release/drafts/versions；mode-catalog 含 override/sync）。
- 191 不可达时返回 502/504 JSON 错误体，服务不崩。
- 单测通过；密钥/内网地址不回显。

预期效果：实操台后端可读 DEBUG 状态，前端不直连内网。

### Step 2 修复面板（新增 A）

做什么：
- `domain/data.ts`：`Investigation` 增加 `fixAction?: { kind: 'prompt'|'skill'|'tool'; artifact: string; version: string; note: string; at: string }`（浏览器落库，沿用 investigation-store；旧记录无此字段兼容）。
- `pages/work/` 新增 `FixPanel.tsx`：候选对象确定后（`deriveDecision().candidate` 非空）渲染 §2 映射表对应卡片。
- 可修候选：显示「在 DEBUG 控制台打开」按钮 → 新增 `DebugConsoleDrawer.tsx`（Radix 抽屉，模式照抄 `TraceWorkspaceDrawer.tsx`）iframe 嵌 `${DEBUG_CONSOLE_URL}/testtool`（URL 经后端 `/api/debug-console/healthz` 同源下发，不硬编码前端）。
- 版本状态条：面板顶部显示最新发布版本号/时间/草稿数（`/api/debug-console/state`），iframe 内发布后手动刷新按钮 + 30s 轮询。
- 「记录修复动作」按钮：把当前 state 的最新版本写入 `fixAction`，进入排查记录历史。
- 不可修候选：渲染边界提示卡（§2 文案 + 章节指引链接 `/learn/model` 等）。

验收标准：
- 候选=`@prompt/@skill/@tool` → 出现入口与抽屉；iframe 加载 191 testtool 可正常操作（新建/编辑/Check/Publish）。
- 候选=`@model/@environment/@architecture/@memory` → 出现边界提示，无修复入口。
- 发布后刷新状态条，版本号更新；`fixAction` 写入后 S5 记录可见。
- e2e：候选路由三分支渲染断言；320px 无溢出（沿用 `test:e2e`/`test:layout`）。

预期效果：S4→修复交接可视化，「改动有依据」有落库凭证。

### Step 3 对照验证视图（新增 B）

做什么：
- 验证阶段（现有 `verification`/`verificationResult` 呈现处）增加「对照验证」入口：`pages/work/` 新增 `ContrastVerify.tsx`。
- after trace 选择器三种方式：粘贴 thread id（精确）/ 最新 trace 列表（live 拉取，按时间倒序前 10）/ 关键词（`DEMO-FIX-V1` 标记串，走现有 `/api/local-data` 关键词扫描）。
- 生效证据链：调 `/api/debug-console/mode-catalog`，目标 mode `override=applied && sync=synced` → 绿色「已生效」徽标；否则黄色「已写盘未生效」（对应 DEBUG 话术，不谎报）。
- 并排对比：左 before（主 trace）/ 右 after，复用 `TraceStepDetails`/`RecordReader` 渲染关键 observation（模型输入含 prompt 标记串高亮、模型输出 diff）；顶部显示两 trace 的时间/耗时/结论字段。
- 「写入验证结论」按钮：把对比摘要写入 `verificationResult`（沿用现有字段，不加新状态）。

验收标准：
- 选定 before/after 后并排渲染成功；标记串在 after 的模型输入中高亮可见。
- mode 未生效时显示黄色徽标而非绿色（负路径断言）。
- 结论写入后 S5 记录与 findings 页可见。
- e2e：选择器三分支、徽标两态、结论落库断言。

预期效果：验证从「口头/文本」升级为「证据并排」，第 5 章对照实验的微缩现场。

### Step 4 演示彩排与脚本定稿

做什么：
- 按 §4 动线全流程彩排 ≥2 遍；每步准备失败备份路径（见 §5）。
- 定稿演示脚本（时间轴、话术、窗口切换点）。

验收标准：全程无未处理报错；每步有备份路径且演练过一次；总时长落在目标区间。

预期效果：可交付演示。

## 4. 演示动线（脚本级，目标 12–15 分钟）

| # | 环节 | 页面 | 动作 | 讲述点（对应指南） |
| --- | --- | --- | --- | --- |
| 0 | 开场立题 | 实操台首页/前言 | 展示「四个不统一」 | 第 0 章：为什么统一调优 |
| 1 | 定位 | 实操台（项目=10.8.167.191） | 筛异常 trace → 开始排查 → S0 对齐预期 → S1 拆解 → S2/S3 三标准 → S4 决策图走位 | 第 1 章：从证据定位候选对象 |
| 2 | 候选产出 | 实操台 S4 | 决策图落点 `@prompt` → 修复面板出现 | GAP：「怎么改提示词是第二讲/第 2 章的内容——现场先用 DEBUG 控制台改」 |
| 3 | 修复 | 实操台修复面板 → iframe 191 testtool | 打开抽屉 → 编辑 `demo-fix`（prompt 已埋 `DEMO-FIX-V1`）→ Check → Publish → 状态条 v000N + 已生效徽标 | 第 2 章 Harness：草稿→发布→下一回合生效；「不发布不生效」 |
| 4 | 重放 | **切窗口**：191 聊天页（预登录，`?debug`） | 模式下拉切 `demo-fix` → 事件模拟重放同一事件（或同一问题再问）→ 复制 thread id | 运行证据再生 |
| 5 | 验证 | 回实操台 → 对照验证视图 | 粘贴 thread id → before/after 并排 → after 模型输入见 `DEMO-FIX-V1`（新 prompt 生效铁证）→ 输出符合预期 → 写入结论 | 第 5 章微缩：控制变量、对照、证据 |
| 6 | 沉淀 | 实操台 S5/findings | 记录全链路：判断依据+候选+修复版本+验证结果 | 第 5 章数据飞轮 + 第 6 章「经验可复用」 |
| 7 | 彩蛋（可选） | iframe DEBUG | rollback / Original 一键回出厂 | 「改动有依据、可恢复」 |

窗口切换仅第 4 步一次（事件模拟的物理约束）；其余全程实操台单页。

## 5. 风险与备份路径

| 风险 | 影响 | 备份路径 |
| --- | --- | --- |
| 191 共享环境被他人改动/条目冲突 | 演示素材失效 | 只用自建 `demo-fix`；彩排当天早上核对；mode-catalog 先例（troubleshoot）证明共存无冲突 |
| 事件模拟在 iframe 不可用 | 第 4 步无法重放 | 动线已设计为切聊天页；备份：同一问题文字重问（不依赖事件模拟） |
| Langfuse 60s 缓存 | 第 5 步 after trace 未出现 | 等待+刷新提示文案；备份：Langfuse 平台页按 thread id 直达（DEBUG 顶栏按钮） |
| 191 不可达（网络/环境重启） | 全部远程步骤失败 | Step 1 代理返回明确错误态；备份：提前录屏 + 离线导出 trace 讲定位段 |
| live 首屏慢（2–3s） | 演示节奏 | 提前打开实操台完成首载；窗口预热 |
| 发布被拒（runtime.ok=false） | 第 3 步失败 | Check 先行；备份：预演过的草稿直接发布；话术「写了盘未生效」如实报告 |
| 第 2/4/5/6 章待补充 | 观众问深 | 话术设计：GAP 即后续讲次预告（第一讲 P17 现收尾「候选优化对象」→ 本动线延伸为「下一讲见」） |

## 6. 工作量与顺序

| 步骤 | 内容 | 估时 |
| --- | --- | --- |
| Step 0 | 踩点+素材 | 0.5 天 |
| Step 1 | 后端代理+单测 | 0.5 天 |
| Step 2 | 修复面板+抽屉+落库 | 1 天 |
| Step 3 | 对照验证视图 | 1–1.5 天 |
| Step 4 | 彩排+脚本 | 0.5–1 天 |
| 合计 | | **约 3–4 人日** |

依赖：Step 2/3 依赖 Step 1；Step 0 与 Step 1 可并行；Step 4 依赖全部。

## 7. 明确不做

- 不改 191 任何配置/代码/共享条目（只用自建 `demo-fix`，不动 default 与他人条目）。
- 不在实操台内置 LLM 辅助修复（现有 assist 机制不动；DEBUG 侧 MCP/ucd-verify 作为可选彩蛋，不入主线）。
- 不做多人协作/服务端调查持久化（沿用浏览器存储现状）。
- 不把 DEBUG 的「状态 Schema」页纳入动线（它立即影响运行中的状态感知，演示风险高）。
