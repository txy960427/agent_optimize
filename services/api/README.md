# 数据接口

只读数据接口。开发时可以嵌在 Vite 里（`web` 的 `npm run dev`）；生产和分进程开发由 `main.mjs` 单独监听，默认 `127.0.0.1:4174`。数据源由仓库根 `.env` 的 `DATA_SOURCE` 决定：

- `live`（默认）：实时读取内网 Langfuse v4 API（`langfuse-client.mjs` + `langfuse-store.mjs`），凭据只在服务端。
- `export`：读取项目根目录 `data/` 里的 Langfuse JSON 导出（`export-store.mjs`）。

模块：

- `config.mjs`：读取 `.env` 并校验数据源/凭据。
- `langfuse-client.mjs`：v4 observations-first API 适配（cursor 翻页、字段组、io 归一化、错误分类）。
- `langfuse-store.mjs`：实时数据源，两阶段加载（根记录先返回，逐 Trace 统计后台补齐）。
- `trace-queries.mjs`：两种数据源共用的过滤/分页/会话聚合。
- `export-store.mjs`：离线导出，按 Trace ID 去重，生成列表和详情。
- `plugin.mjs`：`/api/local-data/` 与 `/api/assist/` 的路由。Vite 插件只是开发态兼容层。
- `main.mjs`：独立进程入口。`PORT`、`HOST`、`DATA_SOURCE` 可配；`GET /health` 供探活。

生产与反代见 [deploy/README.md](../../deploy/README.md)。

v3 增加 `GET /api/local-data/sessions` 和 `GET /api/local-data/sessions/:id`：默认先选会话，再选 Trace。筛选命中会话时仍保留其全部导出轮次；缺失 Session 的 Trace 独立返回，完整 ID 可精确查找。既有 Trace 详情接口保持不变。

数据目录固定为仓库根的 `data/`。这三个导出文件不进入 Git，换机器时自行放到该目录：

- `traces.json`
- `anomaly-1-selection-state-mismatch.json`
- `anomaly-2-tool-arg-mismatch.json`

接口同时提供 GET（数据）和 POST（`/api/assist/`）。默认只监听 `127.0.0.1`。启动方式见仓库根目录 [README.md](../../README.md) 和 [deploy/README.md](../../deploy/README.md)。
