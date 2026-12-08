# 本地导出

把 Langfuse 导出的 JSON 放在本目录**顶层**。这些文件不进入 Git。

- `traces.json`
- `anomaly-1-selection-state-mismatch.json`
- `anomaly-2-tool-arg-mismatch.json`

接口只读取 `data/` 顶层的 `*.json`，**不会扫描子目录**（例如 `user/`）。不要把 JSON 复制进 `web/public`。
