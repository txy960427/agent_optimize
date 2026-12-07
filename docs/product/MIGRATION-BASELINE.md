# 迁移基线与验收摘录（dev）

日期：2026-12-08  
分支：`dev`  
执行人：Cursor Agent

## 基线命令（步骤 0）

在 `apps/web`：

| 命令 | 结果 | 时间 |
|------|------|------|
| `npm run build`（`tsc --noEmit && vite build`） | 通过 | 2026-12-08 |
| `npm run test:unit` | 212 / 212 通过 | 2026-12-08 |
| `WEB_ORIGIN=http://127.0.0.1:4281 npm run test:home` | 通过 | 2026-12-08 |
| `node scripts/data/migration-acceptance.mjs` | 17 / 17 通过 | 2026-12-08 |
| `WEB_ORIGIN=http://127.0.0.1:4281 node scripts/pages/migration-browser-acceptance.mjs` | 5 / 5 通过（4.3 / 5.3 / 6.2 / 8.1 / 8.4） | 2026-12-08 |
| guide 冒烟（4281 `#/guide` 标题「调优总览」） | 通过 | 2026-12-08 |

## 运行中的验证入口

| 入口 | 用途 |
|------|------|
| http://127.0.0.1:4280 | 独立 API |
| http://127.0.0.1:4281 | 开发页 + `/api` 反代 |
| http://127.0.0.1:8088 | 生产态：`apps/web/dist` + `/api` 反代（`scripts/serve-prod-like.mjs`） |

## 已核实的验收 ID

- 0.1 / 0.2：上表  
- 1.1：浏览器打开 `#/cases`，可见会话列表与「挑选一条运行」  
- 1.2：`4281` / `4280` / `8088` 的 `/api/local-data/manifest` 均 200  
- 1.3：生产脚本与 Dockerfile 不含 `agent-lab`  
- 2.1–2.4：shared 包化、unit/tsc、README 双文件期限  
- 3.1–3.4、4.2、6.1、7.1、7.2、7.4、9.1、9.2、8.2、8.3：`migration-acceptance.mjs`  
- 4.3 / 5.3 / 6.2-network / 8.1 / 8.4：`migration-browser-acceptance.mjs`  
- 4.4：`WEB_ORIGIN` 已接入 home / guide / outline / e2e / polish；home + guide 冒烟在 4281 通过  
- 5.1 / 5.2 / 5.4：`8088` 首页 200；manifest 经反代 200；`/data/` → 403（本机无 Docker，用 prod-like 代替 Compose）  
- 6.3：sources 6 项目；页面可切换  
- 7.3：历史抽屉文案写明不随账号同步  

## 仍受限 / 未勾满

| ID | 原因 |
|----|------|
| 5.1 Docker Compose | 本机无 `docker`；已用 `serve-prod-like` 等价验证静态+反代 |
| 9.3 同事按文档部署演练 | `deploy/README.md` 已写；未做真人演练 |
| G4 HTTPS | health ✅；公司 TLS / Docker 本机未接 |
| `test:guide` 完整 outline-core | 4281 冒烟过；完整脚本在「候选方向」断言失败（疑似既有 UI，非端口问题） |

## 目录现状

```text
apps/web
apps/agent-lab
packages/shared
services/api
deploy/
```

旧根目录 `web/` 若仍在，仅为文件锁残留，内有迁移说明，不要再当源码入口。
