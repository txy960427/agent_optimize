# 生产部署

本目录是内网生产入口：**Nginx 提供静态页，Node 单独提供 `/api`**。不要再用 `vite preview` 当生产服务。

选型（步骤 7）：**方案 A**。页面没有登录。访问控制靠两层：

1. 站点只在内网（或公司 VPN / 网关）可达。
2. `GATEWAY_TOKEN` 由 Nginx 注入到上游。浏览器不保存这枚令牌。不带令牌直接打 API 会得到 401。令牌为空时（本机 `npm run start:api`）不启用这道闸，只监听 `127.0.0.1`。

排查记录仍在各自浏览器的 `localStorage`，不跟令牌、不跟账号走。换电脑用页面里的「导出 / 导入排查 JSON」。

## 本机分进程（不占用已经打开的 4173）

在 `apps/web` 目录：

```powershell
npm run start:api
```

默认 API 是 `http://127.0.0.1:4174`。若 4174 也被占用，换端口：

```powershell
$env:PORT=4280; $env:HOST='127.0.0.1'; npm run start:api
```

另一个终端把页面指到这个 API（下面用 4281，避开 4173）：

```powershell
$env:VITE_USE_API_PLUGIN='0'
$env:VITE_API_PROXY='http://127.0.0.1:4280'
npx vite --host 127.0.0.1 --port 4281 --strictPort
```

`npm run dev:split` 会同时起 API `4174` 和页面 `4173`。4173 上已经有服务时不要跑这条。

`npm run dev` 仍是原来的单进程（Vite 内嵌 API），方便对照。`npm run preview` 只出静态页，并把 `/api` 反代到 `4174`，需要先 `npm run start:api`。

## Docker

在仓库根准备 `.env`（可从 `.env.example` 抄），至少包括 `GATEWAY_TOKEN`，live 模式再加 `LANGFUSE_*`。镜像构建不会拷贝 `.env`。

```powershell
docker compose --env-file .env -f deploy/docker-compose.yml up --build
```

- 页面：http://127.0.0.1:8088/
- 经页面同源访问的 `/api` 由 Nginx 带上令牌。
- 直连 http://127.0.0.1:4280/api/local-data/manifest 应是 401。
- http://127.0.0.1:8088/health 应是 `{"ok":true,...}`。
- `/data/` 返回 403，导出目录不能被当静态文件下载。

关掉 API 容器后，页面仍能打开，接口会提示连不上数据服务。

TLS：这份 Compose 在 Nginx 上终结 HTTP，便于内网试跑。对公司网关，把 TLS 放在网关上，反代到 `web:8080` 即可，应用容器不必再挂证书。

## 发布时核对

- Node.js 22（镜像）或本机 20.19+ / 22.12+。
- live 模式建议 8GB 内存；导出 JSON 很大时第一次查询会把解析结果留在 API 进程里。
- 回滚：停掉新 Compose，按上一版镜像或上一版 `services/api/` + `apps/web/dist` 再起。密钥只改环境变量，不改前端。
- 辅助接口默认同一来源 60 秒 20 次，超出返回 429。阈值用 `ASSIST_RATE_LIMIT` 调整。
- 换 Langfuse 项目只改 `LANGFUSE_*` 或 `LANGFUSE_PROJECT_n_*`，不用改前端。

目录仍是 `apps/web/`、`services/api/`、`packages/shared/`。计划里的 `apps/`、`packages/` 搬迁还没做，避免挪动正在被 4173 开发服务占用的目录。
