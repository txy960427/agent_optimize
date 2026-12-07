# AIC Agent Lab · 智能体架构教学演示

交互式 Agent 架构教学演示站：可视化各环节数据流向，对比 ReAct / Plan-Execute / Reflexion / 多智能体四种架构在不同组件配置（模型、温度、记忆、Skills、MCP 网关、安全护栏、工具箱）下的行为差异。

## 本机运行

下载整个文件夹后，在项目根目录（含 `package.json` 的目录）执行：

### 方式一：开发模式（推荐，支持热更新）

```bash
npm install        # 首次运行，安装依赖
npm run dev        # 启动开发服务器，按终端提示打开 http://localhost:5173
```

### 方式二：预览生产构建

```bash
npm install
npm run build      # 产出到 dist/
npm run preview    # 按终端提示打开 http://localhost:4173
```

### 方式三：纯静态部署

`npm run build` 之后，`dist/` 目录即为完整的静态站点，扔到任意静态服务器（Nginx、`npx serve dist`、对象存储静态托管等）即可访问。

## 环境要求

- Node.js ≥ 18（建议 20+）
- 无需后端、无需 API Key，所有演示逻辑均为前端本地模拟

## 使用建议

1. 默认配置跑一次「调研计算任务」建立基线
2. 关掉 `web_search` 工具再跑 → 观察"隐性幻觉"（质量分骤降）
3. 切到「提示注入攻击」场景，开/关输入输出护栏对比拦截与攻破
4. 切换四种架构跑同一场景，用底部对比表收口讨论
