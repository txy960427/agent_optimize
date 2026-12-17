# 轨迹数据（trace-data）模块规格

职责：实时（内网 Langfuse v4）与离线（本地导出 JSON）两种只读数据源、会话与轨迹的查询聚合、对外数据契约。代码位置见[模块分工导读](../docs/module-overview.md)。

边界：本模块负责数据获取、筛选与 schema；页面操作顺序与人工判断归 `practice`。两种数据源都不改写原始数据。

## 验收场景

### 1. 会话与轨迹精确查询

输入真实 Session ID 列出该会话实际 Trace；直接给出 Trace ID 时定位该条并保留所属会话，不强制从全部会话重找。选中后能查到模型调用的原始输入输出，来源 ID 可回查。无 Session 的 Trace 独立返回，不伪造共同会话。（PRD 场景 1）

### 2. 关键词查询与覆盖范围

关键词查询显示实际覆盖字段和范围；部分记录不可读时不会显示成「全量无结果」。关键词可能命中 Observation 输入输出，实际支持范围由部署版本和应用适配层决定，不能把仅检索 Trace 名称的结果表述为「搜索全部内容」。（PRD 场景 2）

### 3. 双数据源切换

默认实时只读查询内网 Langfuse（凭据仅在服务端，不回显）；右上角开关随时切换实时 ⇄ 本地导出，`DATA_SOURCE` 只决定默认。列表默认显示最近 3 天有数据的运行，支持时间/关键词/Session ID/用户 ID/ERROR 组合筛选与分页。（`services/api/README.md`、`docs/product/LANGFUSE-LIVE-INTEGRATION.md`）

### 4. 数据目录与安全边界

离线导出固定读取仓库根 `data/` 顶层 `*.json`，不扫描子目录；导出文件不进入 Git，不能通过网址直接下载。设置 `GATEWAY_TOKEN` 后不带令牌的 `/api/local-data` 与 `/api/assist` 返回 401。接口默认只监听 `127.0.0.1`。（`data/README.md`、根 `README.md`）

### 5. 实时加载行为

实时模式两阶段加载：根记录先返回，逐 Trace 统计后台补齐；列表显示「记录数统计中」不影响打开详情。换了 JSON 再请求会重新加载；文件不变时首次读取后留在内存。（`services/api/README.md`）

## 依据

- `docs/product/PRD.md` §6 O1、§8 场景 1/2。
- `specs/trace-data/contracts/data-contract.md`、`docs/product/LANGFUSE-LIVE-INTEGRATION.md`、`services/api/README.md`。
- 对外字段契约实现：`packages/shared/local-data-fields.mjs`、`apps/web/src/api/contract.ts`（编译期断言）。
