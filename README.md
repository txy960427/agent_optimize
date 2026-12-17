# 智能体调优技术指南 · 部署手册

本地站点，用来阅读调优指南，并在浏览器里查看 Langfuse 轨迹。

- **本机单进程**（对照用）：在 `apps/web` 里 `npm run dev`，页面和 `/api` 都在 `127.0.0.1:4173`。
- **分进程**（与生产同形）：`npm run start:api` 起 API（默认 `127.0.0.1:4174`），`npm run dev:split` 或按 [deploy/README.md](deploy/README.md) 把页面反代到它。4173 已被占用时换 `WEB_PORT` / `PORT`，不要停掉已有服务。
- **生产**：用 `deploy/` 的 Nginx + API 容器。不要用 `vite preview` 当生产入口。

2026-11-27：实操工作台默认**实时只读接入内网 Langfuse**（v4 observations-first API），凭据在仓库根 `.env`（不进入 Git）。右上角开关可随时切换**实时数据 ⇄ 本地导出**（`DATA_SOURCE` 只决定默认）。列表默认显示**最近 3 天有数据**的运行，支持时间/关键词/Session ID/用户 ID/ERROR 组合筛选。接入说明、配置与验收见 [LANGFUSE-LIVE-INTEGRATION.md](docs/product/LANGFUSE-LIVE-INTEGRATION.md)。未连接 LLM。

2026-11-26：正式实操页已接入 v3 的会话 → Trace → 步骤定位 → 完整决策图流程，入口为 [调优定位实操—langfuse](http://127.0.0.1:4173/#/cases)。历史记录在右上角，原浏览器记录继续保留。接入说明与边界见 [PRACTICE-INTEGRATION-V3.md](docs/product/PRACTICE-INTEGRATION-V3.md)。

换一台电脑时，保持下面的目录关系，安装 Node.js，在 `apps/web` 里安装依赖后启动即可。

```text
agent_optimize/
├── apps/web               主站前端
├── apps/agent-lab         Agent Lab（不进默认生产镜像）
├── packages/shared        前后端共用包 @agent-optimize/shared
├── services/api           独立 API（原 server/）
├── tests/                 测试（data 单测 / pages 浏览器检查 / structure 结构 / practice 决策图）
├── specs/                 模块规格、开发规范与变更记录
├── deploy/                Nginx / Compose / 部署说明
├── data/                  导出 JSON（不进入 Git）
├── docs/                  产品文档
├── scripts/               开发辅助工具
└── package.json           根启动命令映射
```

`docs/`、`specs/`、材料目录不参与运行，可以不拷贝。

开发前必读 [specs/AI_DEV_SPEC.md](specs/AI_DEV_SPEC.md)（AI 开发规范）与 [AGENTS.md](AGENTS.md)（Agent 行为规范）；四个模块的规格在 `specs/` 下，分工导读见 [specs/docs/module-overview.md](specs/docs/module-overview.md)，变更历史在 `specs/changes/`。

## 环境

- Node.js **20.19 或更高的 20.x**，或 **22.12 及以上**。用 `node -v` 确认。
- npm 随 Node.js 一起安装。
- 现代浏览器（Edge、Chrome）。
- 主导出文件约 200MB。首次打开「真实排查」时，接口会把 JSON 解析进内存，建议机器有 8GB 内存。

## AI 辅助统一配置

页面入口：`/#/assist-settings`。实操台工具栏中的 **AI 配置** 与“实时数据／本地导出”同层；各核对节点也可直接跳转到对应配置。

- **公共提示词配置**：只维护全部九项辅助能力一致共用的四项 System 规则：辅助角色、证据要求、证据不足处理、材料引用。公共编辑区没有节点选择。引用方式和材料摘要设置也在此维护。
- **判断节点提示词配置**：七个判断节点与两项定位辅助分别维护专属 System 内容与完整 User 模板。问题与运行位置、前序核对记录、本步背景归属相应节点的 User，节点之间可独立调整。输出协议只读；H2 可单独填写装配规范。
- **全局模型配置**：默认读取现有服务端地址和模型，可覆盖或恢复默认连接；密钥、超时、温度、输出上限、网络重试统一维护。温度留空时不发送该参数，页面不提供运行模式切换。

使用顺序：编辑 → **保存配置** → **重新加载** → 返回实操台重新核对。保存只是草稿，不影响正在使用的配置；无需重启整个服务。加载失败会保留原有生效配置。级联固定使用启动时的配置，配置变化后需重新开始。

配置默认保存在仓库根 `data/assist-settings/config.json`，不会提交到 Git；可用 `ASSIST_SETTINGS_PATH` 指定其他位置。文件同时记录草稿和已生效配置，重启恢复已生效版本。密钥不在配置响应、提示词预览中回显。首次使用沿用 `.env` 中的模型默认值。

公共页与判断节点页均采用左侧目录、右侧单一编辑区，支持行号和占位符高亮。节点目录按“判断节点／定位辅助”分组，展开节点后选择专属 System 各段、完整 User 或 H2 装配规范；切换目录和 TAB 会保留草稿与文件选择。节点页支持在光标处插入变量，默认恢复只影响当前段；整节点恢复与旧稿操作收纳在目录底部。窄屏通过节点与文件选择器导航。

两页的“预览完整节点”均打开同一个弹窗，直接显示组装后的完整 System／User 纯文本，可切换消息和复制全文。预览目标的选择仅在弹窗内出现，不改变公共或节点配置。预览包含公共 System、节点专属内容与只读输出协议，不附加组件来源标签或分块目录。

有当前节点的运行材料时，弹窗默认代入变量，显示请求构建器生成的最终消息；没有材料时明确显示“模板（含占位符）”，不冒充实际请求。原智能体的系统提示词是 User 中的只读证据，和这里配置的辅助模型 System 分开。预览使用编辑区草稿，不调用模型。未知占位符会阻止保存。浏览器旧提示词不再隐式覆盖统一配置；可在节点配置中备份并按节点导入旧稿，再保存、加载。

配置内容使用 v3 结构；旧 v1、v2 文件自动升级，保留自定义内容。迁移会把旧公共区中仅适用于部分判断节点的 User 片段移入各节点，迁移前后组装出的 User 逐字一致。

核对结果记录模型、配置标识和材料范围。配置、问题或材料变化时，旧结果保留供查看并标为需重新核对，不自动写回已采纳结论。

安装依赖与检查：

```powershell
npm ci --prefix apps/web
npm ci --prefix services/api
npm install --no-save --package-lock=false ./packages/shared
npm run test:assist:config
npm run test:unit
npm run build
```

浏览器验收脚本为 `tests/pages/assist-settings-check.mjs`；公共编辑器与完整节点预览由 `tests/pages/assist-common-editor-check.mjs` 验证，节点目录、独立草稿和分段编辑由 `tests/pages/assist-node-editor-check.mjs` 验证，预览并发保护由 `tests/pages/assist-settings-preview-race-check.mjs` 验证。用独立的 Mock 服务与临时 `ASSIST_SETTINGS_PATH` 运行，设置 `ASSIST_TEST_BASE_URL` 指向该服务，避免修改日常使用的配置。

## 拷贝到新机器

需要带上：

- `apps/web`（含 `public`、`index.html`、`package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`）
- `services/api`
- `packages/shared`
- 根目录 `package.json`、`.env.example`
- 整个 `data` 目录，并放在仓库根目录

不要拷贝各处的 `node_modules`、`apps/web/dist`、`test-results`。依赖在新机器上重新安装。`data` 里的 JSON 不在 Git 里，需要单独复制。

`data` 是内网导出的轨迹，只在获准的机器上使用。

## 启动

在 `apps/web` 目录执行：

```powershell
npm ci
npm run dev
```

浏览器打开 [http://127.0.0.1:4173/](http://127.0.0.1:4173/)。

端口固定为 `4173`。这个端口已被占用时，命令会直接失败，先关掉占用该端口的程序再启动。

页面构建后要和独立 API 一起看，不要把 `vite preview` 当作生产入口：

```powershell
npm run build
npm run start:api
npm run preview
```

`preview` 默认仍占用 `4173`，并把 `/api` 转到 `127.0.0.1:4174`。4173 已有服务时不要启动它。生产用 [deploy/README.md](deploy/README.md)。

---

## 前端

前端是 React + TypeScript 页面，由 Vite 编译，源码在 `web/src`。路由写在地址栏 `#` 后面，刷新后仍停在当前页。

开发时 `npm run dev` 会监听源码并自动刷新。`npm run build` 做类型检查，并把页面输出到 `apps/web/dist`。

常用地址：

| 页面 | 地址 |
| --- | --- |
| 首页 2 | http://127.0.0.1:4173/#/ |
| 首页 1 | http://127.0.0.1:4173/#/?home=1 |
| 首页 3 · 主线地图 | http://127.0.0.1:4173/#/?home=3 |
| 调优定位实操—langfuse | http://127.0.0.1:4173/#/cases |
| 选中状态案例 | http://127.0.0.1:4173/#/cases?case=anomaly-1-selection-state-mismatch |
| 工具参数案例 | http://127.0.0.1:4173/#/cases?case=anomaly-2-tool-arg-mismatch |

排查里填写的判断、笔记和映射修正保存在**当前浏览器**，键名为 `agent-tuning-real-export-v1`。换电脑、换浏览器或清除站点数据后，这些内容不会跟着走。原始轨迹每次从数据接口重新读取。

LLM 辅助入口当前关闭，页面不提供预设建议。

## 后端

数据接口在 `services/api/`。`npm run dev` 仍把它嵌进 Vite；生产和分进程开发用 `node services/api/main.mjs`（`npm run start:api`），没有数据库。

- `export-store.mjs`：读取仓库根目录的 `data/*.json`，按 Trace ID 去重，并生成列表摘要。
- `plugin.mjs`：路由实现，`/api/local-data/` 与 `/api/assist/`。
- `main.mjs`：独立 HTTP 进程，读取 `PORT`、`HOST`、`DATA_SOURCE`。

接口默认只监听 `127.0.0.1`。默认实时只读查询内网 Langfuse（凭据仅在服务端，不回显）；每个请求可用 `?source=live|export` 切换数据源（页面右上角开关），`DATA_SOURCE` 决定默认。两种模式都不改写原始数据。`data` 目录不能通过网址直接下载。设置 `GATEWAY_TOKEN` 后，Nginx 把令牌注入上游，不带令牌的 `/api/local-data` 与 `/api/assist` 返回 401。健康检查是 `GET /health` 和 `GET /api/health`。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/api/local-data/manifest` | 文件、条数、时间范围 |
| GET | `/api/local-data/sessions` | 会话聚合、关键词/ID/条件查询与分页 |
| GET | `/api/local-data/sessions/:id` | 该会话在当前导出中的完整 Trace 摘要，按时间正序 |
| GET | `/api/local-data/traces` | 按 ID、关键词、时间、ERROR、案例分页查询 |
| GET | `/api/local-data/traces/:id` | 单条轨迹详情 |
| GET | `/api/local-data/traces/:id/raw` | 下载该条原始 JSON |
| GET | `/api/local-data/cases` | 两份案例导出里附带的说明 |

当前这批数据为 100 条 Trace、34 个非空 Session、2,151 条 Observation。文件内容不变时，第一次读取后留在内存里；换了 JSON 再请求会重新加载。第一次打开排查页可能要等一会儿。

前端通过相对路径请求这些接口，所以页面和接口必须来自同一次 `dev` 或 `preview`。

---

## 确认已经跑起来

启动后，在另一个终端执行：

```powershell
Invoke-RestMethod http://127.0.0.1:4173/api/local-data/manifest
```

返回里能看到 `traceCount`、`observationCount` 和三个来源文件，即表示数据接口正常。接着打开 [http://127.0.0.1:4173/#/cases](http://127.0.0.1:4173/#/cases)，列表中应出现轨迹。

## 遇到问题时

| 现象 | 处理 |
| --- | --- |
| `npm ci` 报引擎或 Node 版本错误 | 安装 Node.js 20.19+ 或 22.12+ 后重开终端 |
| 端口 4173 启动失败 | 关掉已占用该端口的程序，再执行 `npm run dev` |
| 页面能开，排查页提示数据接口失败 | 确认是用 `npm run dev` 或 `npm run preview` 打开的地址；live 模式核对 `.env` 凭据与内网连通性，export 模式确认 `data` 在仓库根目录 |
| 提示缺少 LANGFUSE_* 环境变量 | 在仓库根 `.env` 配置三个凭据变量，或设 `DATA_SOURCE=export` 使用离线导出 |
| 列表显示"记录数统计中" | 实时模式逐 Trace 统计在后台补齐，稍候刷新即可；不影响打开详情 |
| 提示 data 目录没有 JSON | 把三个 `.json` 放到项目根的 `data/`，重启命令 |
| 换浏览器后排查记录不见了 | 记录只在原浏览器本地，需要在新浏览器里重新填写 |
| 首页或课程能看，排查很慢 | 第一次解析约 200MB 导出，等接口返回后再操作 |

产品说明和数据规则分别在 [PRODUCT.md](PRODUCT.md) 与 [docs/product/REAL-DATA-WORKSPACE.md](docs/product/REAL-DATA-WORKSPACE.md)。

## 开发检查

在 `apps/web` 目录运行 `npm run test:unit` 与 `npm run build`（仓库根 `npm run test:unit` 等价，纯委托 apps/web，两处清单一致）。启动本地服务后，`npm run test:home`检查当前唯一首页、章节卡片及旧地址兼容，`npm run test:guide`检查总纲地图和决策路线，`npm run test:playback`检查点击与播放生命周期，`npm run test:reading`检查阅读与目录定位，`npm run test:e2e`检查真实导出工作台（脚本自动切到本地导出夹具，无需改 `.env`）。`npm run test:live` 对真实内网 Langfuse 做只读验收（需要 `.env` 凭据）；服务运行时用 `npm run test:live:http` 额外检查 HTTP 层。页面检查使用独立无头Edge，不读取已有浏览器标签或桌面。
