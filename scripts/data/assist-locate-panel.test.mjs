// 2-4 定位面板合并的特征测试：把「定位·会话」与「定位·步骤」两个面板的初始渲染
// 逐面板钉死——按钮文案/禁用态/提示语（未配置文案、配置后文案、空步骤文案）、
// 问题与预期入口、CSS 前缀（pt-assist / tw-assist）、错误与追问区初始为空、
// 弹窗关闭时不渲染内容。文案断言带 </button> 或属性闭引号终止符，钉的是精确串
// 不是子串（改一个字也会红）。先对现行代码全绿，再做「一个组件两种模式」迁移；
// 迁移后本文件必须保持全绿——这是「改结构不改行为」的面板级合同。
// 交互流（定位→推荐→落库）由 client-parity（API 客户端层）与浏览器双模式冒烟覆盖。
//
// 脚手架注意（踩过的坑，勿改回）：
// - cacheDir 独立 + noDiscovery：避免与 4173 开发服务器共用 node_modules/.vite 互相踢
//   配置哈希（会触发依赖预优化器，其 esbuild 子进程在 server.close() 后仍占事件循环）。
// - hmr: false：中间件模式默认仍会起 HMR WebSocket（24678 端口），并行跑多个 SSR 测试
//   文件时会互相抢端口；关掉后也少一个残留句柄。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

const server = await createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
  configFile: false,
  cacheDir: "node_modules/.vite-ssr-test",
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
  plugins: [{
    name: "test-ssr-render",
    resolveId(id) { if (id === "virtual:ssr-render") return id; },
    load(id) {
      if (id === "virtual:ssr-render") {
        return 'export { renderToStaticMarkup } from "react-dom/server"; export { createElement } from "react";';
      }
    },
  }],
});

try {
  const { createElement, renderToStaticMarkup } = await server.ssrLoadModule("virtual:ssr-render");
  const { SessionAssistLocate } = await server.ssrLoadModule("/src/pages/cases/SessionAssistLocate.tsx");
  const { TraceAssistLocate } = await server.ssrLoadModule("/src/pages/work/TraceAssistLocate.tsx");
  const { updateAssistRuntimeStatus } = await server.ssrLoadModule("/src/api/assistSettings.ts");

  const traces = [{ id: "t1", input: "查选中检查", output: "当前没有选中" }];
  const steps = [{ index: 1, name: "打开 Viewer", textPreview: "已在后台打开" }];
  const noop = () => {};

  test("未配置时两个面板：按钮禁用、统一未配置文案、弹窗不渲染", () => {
    const sessionHtml = renderToStaticMarkup(createElement(SessionAssistLocate, {
      sessionId: "s1", traces, onRecommendTrace: noop,
    }));
    assert.match(sessionHtml, /AI辅助定位 · 未配置</, "会话面板未配置文案");
    assert.match(sessionHtml, /<button[^>]*disabled/, "会话面板主按钮禁用");
    assert.match(sessionHtml, /密钥只留在服务端。"/, "会话面板未配置提示语");
    assert.match(sessionHtml, /pt-assist-actions"/, "会话面板 CSS 前缀");
    assert.match(sessionHtml, /问题与预期</, "会话面板问题入口");
    assert.doesNotMatch(sessionHtml, /pt-assist-error|pt-assist-ask|pt-assist-mode/, "会话面板初始无错误/追问/模式行");
    assert.doesNotMatch(sessionHtml, /例如：后来查选中检查不对/, "会话面板弹窗关闭不渲染");

    const stepHtml = renderToStaticMarkup(createElement(TraceAssistLocate, {
      traceId: "t1", steps, onRecommendStep: noop,
    }));
    assert.match(stepHtml, /AI辅助定位 · 未配置</, "步骤面板未配置文案");
    assert.match(stepHtml, /<button[^>]*disabled/, "步骤面板主按钮禁用");
    assert.match(stepHtml, /tw-assist-actions"/, "步骤面板 CSS 前缀");
    assert.doesNotMatch(stepHtml, /例如：希望直接前台打开/, "步骤面板弹窗关闭不渲染");
  });

  test("配置后两个面板：按钮可用、文案与提示语按模式区分", () => {
    updateAssistRuntimeStatus({ configured: true, mode: "mock", model: "mock-model", configRevision: "rev-panel" });

    const sessionHtml = renderToStaticMarkup(createElement(SessionAssistLocate, {
      sessionId: "s1", traces, onRecommendTrace: noop,
    }));
    assert.match(sessionHtml, /AI辅助定位Trace</, "会话面板配置后文案");
    assert.doesNotMatch(sessionHtml, /<button[^>]*disabled/, "会话面板配置后不禁用");
    assert.match(sessionHtml, /用辅助AI在会话里标出首条偏离的 Trace；已填写问题与预期时直接开始"/, "会话面板配置后提示语");

    const stepHtml = renderToStaticMarkup(createElement(TraceAssistLocate, {
      traceId: "t1", steps, onRecommendStep: noop,
    }));
    assert.match(stepHtml, /AI辅助定位步骤</, "步骤面板配置后文案");
    assert.doesNotMatch(stepHtml, /<button[^>]*disabled/, "步骤面板配置后不禁用");
    assert.match(stepHtml, /用辅助AI在步骤里标出关键异常起点；已填写问题与预期时直接开始"/, "步骤面板配置后提示语");
  });

  test("步骤面板空步骤：配置后仍禁用并提示无可定位步骤", () => {
    const html = renderToStaticMarkup(createElement(TraceAssistLocate, {
      traceId: "t1", steps: [], onRecommendStep: noop,
    }));
    assert.match(html, /AI辅助定位步骤</, "空步骤仍显示步骤文案");
    assert.match(html, /<button[^>]*disabled/, "空步骤主按钮禁用");
    assert.match(html, /当前运行段没有可定位步骤"/, "空步骤提示语");
  });
} finally {
  await server.close();
}
