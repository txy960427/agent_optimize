// 审查修复 #1 的合同测试：assistRequestFetch 的 routeNodes 必须覆盖全部 12 个
// 辅助路由——每个路由的请求体都要注册成对应节点的预览材料（设置页「载入真实
// 材料」预览依赖这份注册）。此前 judge-harness-space 缺映射：级联台跑 D2S 时
// 不注册预览上下文（级联台不挂判断面板，面板的 useAssistPreviewContext 兜底
// 不到），设置页预览 D2S 拿不到级联场景的材料。
//
// 脚手架注意（与其他 SSR 测试文件相同，勿改回）：
// - cacheDir 独立 + noDiscovery：避免与 4173 开发服务器共用 node_modules/.vite
//   互相踢配置哈希。
// - hmr: false：避免并行 SSR 测试文件抢 24678 端口。
// - fetch 恢复必须走 after() 钩子：模块求值先于测试回调完成，在 try/finally
//   里恢复会让测试打到真实网络。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

const server = await createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
  configFile: false,
  cacheDir: "node_modules/.vite-ssr-test",
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});

try {
  const { assistRequestFetch, readAssistPreviewContext, updateAssistRuntimeStatus } =
    await server.ssrLoadModule("/src/api/assistSettings.ts");

  // 预置 runtime（loaded=true），让 ensureAssistRuntime 短路，不打 status 接口
  updateAssistRuntimeStatus({
    configured: true,
    mode: "mock",
    model: "mock-model",
    configRevision: "rev-route",
  });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    async json() {
      return { ok: true };
    },
    clone() {
      return this;
    },
  });
  after(() => {
    globalThis.fetch = originalFetch;
  });

  // 12 个路由 → 预览上下文节点 id（与 ASSIST_CAPABILITIES 一一对应）
  const routes = {
    "locate-trace": "locate-trace",
    "locate-step": "locate-step",
    "judge-gate": "D1",
    "judge-history": "H1",
    "judge-history-action": "H1A",
    "judge-assembly": "H2",
    "judge-selection": "H3",
    "judge-execution": "H4",
    "judge-tool-runtime": "H4E",
    "judge-environment": "E1",
    "judge-decision": "D2",
    "judge-harness-space": "D2S",
  };

  test("12 个辅助路由的请求体都注册成对应节点的预览材料", async () => {
    for (const [route, nodeId] of Object.entries(routes)) {
      await assistRequestFetch(`/api/assist/${route}?source=live`, {
        method: "POST",
        body: JSON.stringify({
          traceId: "t-1",
          sessionId: "s-1",
          issueBrief: `SENTINEL_${nodeId}`,
          materials: {},
        }),
      });
      const context = readAssistPreviewContext(nodeId);
      assert.ok(context, `${route} 应注册 ${nodeId} 的预览材料`);
      assert.equal(
        context.value.issueBrief,
        `SENTINEL_${nodeId}`,
        `${route} 注册的请求体应含哨兵`,
      );
    }
  });
} finally {
  await server.close();
}
