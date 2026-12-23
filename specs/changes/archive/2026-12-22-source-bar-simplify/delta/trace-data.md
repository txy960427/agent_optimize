# trace-data

## 修改

### 3. 双数据源切换

默认实时只读查询内网 Langfuse（凭据仅在服务端，不回显）；实操操作区不再提供实时 ⇄ 本地导出的切换开关，`DATA_SOURCE` 只决定默认，服务端不可用实时时自动回退默认来源，本地导出仅经 API `?source=export` 访问。实时侧配置了多个 Langfuse 项目时，用旁边下拉框一次只看一个项目。列表默认显示最近 3 天有数据的运行，支持时间/关键词/Session ID/用户 ID/ERROR 组合筛选与分页。实操操作区提供「打开调试台」按钮：预取 `/api/debug-console/healthz` 返回的 `chatUrl`，点击直接在新标签页打开调试台聊天页；未配置或连不上时先开空白页再重试，仍失败则关闭空白页。（`services/api/README.md`、`docs/product/LANGFUSE-LIVE-INTEGRATION.md`）
