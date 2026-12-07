# 实操工作台接入内网 Langfuse（实时只读）

2026-11-27。实操工作台默认从内网 Langfuse 实时读取数据，替换原本地 `data/*.json` 离线导出为默认数据源。按 TDD 实施：每一步先写失败测试再实现。前端接口契约（`/api/local-data/*`）与浏览器保存机制不变。

## 实例与 API 形态（实测）

- 实例：`http://10.8.167.16:30000`，版本 **4.83.0**，项目 `10.8.166.7`（org: uCopilot）。
- v4 已移除 `GET /traces`、`/sessions`、`/observations`（404）。读取统一走 **`GET /api/public/v2/observations`**（observations-first），按 `traceId`/`sessionId` 分组重建 Trace 与 Session。
- cursor 翻页：跟随 `meta.cursor` 直到缺失；空 `data` 仍可能带 cursor。
- 字段组：`core,basic` 默认；`io` 才返回输入输出；`usage` 返回成本。**v4 的 input/output/metadata 是 JSON 字符串**，服务端归一化解析（`parseIo`），普通文本保留原文。
- `isRootObservation=true` ≈ 旧 Trace 列表；根记录提供 sessionId/name/latency 与顶层输入输出。
- **v4 禁止按 traceId 等高基数维度做 metrics 分组（400）**。逐 Trace 的记录数/模型数/循环锚点/ERROR 数改为拉取窗口内 `core,basic` 轻量行在服务端聚合。
- GENERATION 输出兼容两种真实形态：旧导出 `{tool_calls:[…]}` 与 v4 `{role:'assistant',content,tool_calls}`（`generationCalls`）。

## 配置（仓库根 `.env`，不进入 Git）

```text
LANGFUSE_BASE_URL="http://10.8.167.16:30000"
LANGFUSE_PROJECT_NAME="10.8.166.7"
LANGFUSE_PUBLIC_KEY="pk-lf-…"
LANGFUSE_SECRET_KEY="sk-lf-…"
# 额外项目。同名变量只会留下一组，不能重复粘贴上面三行。
LANGFUSE_PROJECT_2_NAME="10.8.166.79"
LANGFUSE_PROJECT_2_PUBLIC_KEY="pk-lf-…"
LANGFUSE_PROJECT_2_SECRET_KEY="sk-lf-…"
# 可选：
DATA_SOURCE=live            # live（默认）| export（本地离线导出）
LANGFUSE_TIMEOUT_MS=15000
LANGFUSE_CACHE_TTL_MS=60000
```

多个项目各自一条只读密钥，服务端按 `?project=` 分开查询、分开缓存。实操页数据源开关旁的下拉框一次只看一个项目，默认仍是第一组密钥。

凭据只在服务端进程；`.env` 已加入 `.gitignore` 与 Vite `fs.deny`；报错与 HTTP 响应不回显密钥（有测试兜底）。

## 服务端结构

| 文件 | 职责 |
| --- | --- |
| `server/config.mjs` | 读取 `.env`（Node 内置 `process.loadEnvFile`），校验数据源与凭据，缺失只报变量名 |
| `server/langfuse-client.mjs` | Basic Auth、cursor 翻页、字段组、超时/重试（429/5xx 退避）、错误分类（auth/not-found/bad-request/timeout/network/unavailable）、io 归一化、Trace 重建与摘要 |
| `server/langfuse-store.mjs` | 与 `createExportStore` 同接口的实时数据源；两阶段加载；单 Trace 详情复用 `mapTrace()` |
| `server/trace-queries.mjs` | 离线/实时共用的过滤、关键词命中、分页与会话聚合（从 export-store 抽出，行为不变） |
| `services/api/plugin.mjs` | `DATA_SOURCE` 决定默认数据源；每个请求可用 `?source=live\|export` 运行时切换（右上角开关），`?project=` 切换 Langfuse 项目；`GET /sources` 列出可选项与项目名；路由不变；Langfuse 错误映射 502（凭据）/504（超时）/503（网络） |

### 两阶段加载

1. 第一阶段：窗口内根记录（`core,basic,io,usage`）就绪即返回，列表/会话/关键词可用；此时逐 Trace 计数未就绪，`rootsOnly=true`，前端显示"记录数统计中"，不伪造错误数。
2. 第二阶段：后台拉取 `core,basic` 轻量行 + 全局 metrics 计数，补齐每条 Trace 的记录数/模型数/循环锚点/ERROR/WARNING。`store.statsReady` 可显式等待（验收脚本使用）。

### 查询窗口（2026-11-27 定向改造）

- **默认=最近 3 个有数据的日**（UTC+8 日界）：先取 1 条最新根记录锚定 `anchorDay`，窗口为 `[anchorDay-2天 00:00, anchorDay+1天 00:00)`。不再默认全量 90 天。
- 用户显式改筛选才扩大：`days=7|30|90`（仍锚定最新数据日）或 `from/to`（UTC+8 日期，任意历史区间，上限 `maxLookbackDays=365`）。
- 组合过滤：`sid`（Session 精确）、`user`（userId 精确）、`status=error`、`q/mode/scope` 关键词，可与时间窗任意组合；离线导出同构支持。
- 窗口按起止时间分键缓存（最多 8 个窗口），TTL 60s。过期后列表先返回上一份并在后台刷新，响应带 `coverage.stale=true`。打开单个会话不再等待整窗下载：窗口里已有该会话就直接用，否则按 Session ID 读取并单独缓存 60s。单 Trace 详情按需拉全量 observation（实测约 300ms），LRU 缓存 16 条。
- `coverage.window` 返回 `{fromStartTime,toStartTime,days,anchorDay}`，前端如实展示当前窗口。

### 关键词全量扫描（scope=all）

v4 无服务端全文检索。关键词不限时间，共用最近最多 2000 条根记录原文（`maxIdentityRoots`），换词不重新下载；过期先返回上一份并带 `coverage.stale=true`。根记录未命中的词再按时间倒序补读子记录，默认上限 3000 条 observation（`maxObservationScan`），最多 4 路并行，预算仍按从新到旧入账，装不下下一条即停止并声明 `coverage.truncated=true`。Session ID / 用户 ID 只为根记录拉取输入输出，子记录取 `core,basic`。不宣称检索了内网全库。

### 案例与 guide-example

`cases`/`guide-example` 的附带分析（summary/sop_conclusion）只存在于本地异常 JSON，继续从 `data/` 读取（标注本地参考材料）；轨迹本体按 Trace ID 实时回查。

## 前端变化

- 来源文案按 `manifest.mode` / `source.platform` 动态显示（列表、会话详情、拆解抽屉、findings、导出 Markdown）。
- `TraceSummary.rootsOnly/userId`、`coverage.truncated/window` 类型扩展；统计未就绪显示"记录数统计中"。
- 判断/映射修正仍存浏览器 `agent-tuning-real-export-v1`，源指纹变化触发待复核，机制不变。

### 2026-11-27 定向 UI 改造（6 点）

1. **品牌一致**：实操页左上角保持"AIC智能体优化技术指南"，副标题"调优定位实操 · langfuse"。
2. **目录固定**：`/cases`、`/work`、`/findings` 不再用抽屉/peek，左侧目录与指南页同构常显（≥1100px）；小屏走移动端抽屉。首页仍保留抽屉。
3. **组合筛选栏**（Langfuse Traces 风格）：时间预设（最近3天/近7天/近30天/近90天/自定义日期）优先，其次关键词、Session ID、用户 ID、状态（全部/包含ERROR）；已生效条件以可移除的 chips 展示，一键重置。
4. **右上角数据源开关**：`实时数据 ⇄ 本地导出`（radiogroup），选择存 `agent-tuning-data-source`，逐请求 `?source=` 带给服务端，切换即清空 Trace 缓存并重读，无需重启。配置了多个 Langfuse 项目时，开关旁的下拉框用 `?project=` 切换，选择存 `agent-tuning-live-project`，一次只看一个项目。
5. **默认最近 3 天有数据**：见上文查询窗口；实测首屏列表约 2–3s（原 90 天全量约 10s）。
6. **去掉子 TAB**：删除"会话/选中状态案例/工具参数案例/未关联Session"切分，单一混合列表（会话+独立 Trace 同表，`group` 缺省=all）；行内展示 ERROR 徽标；`?case=` 深链仍兼容（首页案例入口）。

## 测试与验收（全部通过）

- `npm run test:unit`：66 项（config 7、client 13、store 18、plugin 8 等；新增默认 3 天窗口/days 扩窗/from-to 自定义/sid/user 过滤/运行时 source 切换）。
- `npm run test:data`：export 模式 100 Trace / 2,151 Observation 回归不变（HTTP 断言显式 `?source=export`）。
- `npm run test:e2e`：export 夹具完整动线 + 品牌/固定目录/组合筛选/数据源开关/时间预设断言，1440→320px 无溢出。
- `npm run test:layout`：实操页目录常显（practiceDirectoryPinned），首页抽屉焦点行为不变。
- `npm run build`：类型检查 + 生产构建。
- `npm run test:live`（真实内网只读验收）：默认 3 天窗口 204 Trace / 151 Session / 7,314 Observation，首屏约 2.2s、统计补齐约 1.7s、单 Trace 详情约 290ms；映射守恒、io 归一化、指纹稳定；`days=90` 扩窗与 `sid` 过滤同构；`test:live:http` 额外校验 `?source=export` 切换、非法 source 400、405/404 与密钥不泄漏。
- 浏览器冒烟：实时首屏列表约 2.9s → 近7天 → ERROR 筛选 13 组 → 切本地导出 100 Trace，均正常。

## 已知边界

- 首屏加载随窗口内 Trace 数增长；默认 3 天窗口约 2–3s，用户扩到 90 天会回到约 10s（如实提示）。
- 内网实例当前未记录 userId（实测为空），用户 ID 筛选在实时模式下可能无命中；离线导出含 userId 可正常过滤。
- 列表阶段的循环数/错误数为服务端聚合近似，打开详情后以完整映射为准。
- 根记录 input 为 `thread_context` 包装结构时摘要可能提取不到用户文本，页面如实提示"未提取到回复，请核对原始输出"。
- 仍无登录/多人协作/服务端调查持久化/LLM 辅助；接口仅 GET、仅监听 127.0.0.1。
