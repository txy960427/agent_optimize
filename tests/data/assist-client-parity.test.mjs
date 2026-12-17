// 2-3 前端客户端骨架抽取的特征测试：把 12 个客户端（10 判断 + 2 定位）的行为逐客户端钉死——
// 请求映射（URL 路由、请求体字段与材料透传）与响应映射（成功分支字段、失败分支、
// raw 兜底、引用不一致守卫、兜底错误文案）。先对现行代码全绿，再做通用客户端迁移；
// 迁移后本文件必须保持全绿——这是「改结构不改行为」的客户端级合同。
//
// 脚手架注意（踩过的坑，勿改回）：
// - cacheDir 独立 + noDiscovery：避免与 4173 开发服务器共用 node_modules/.vite 互相踢
//   配置哈希（会触发依赖预优化器，其 esbuild 子进程在 server.close() 后仍占事件循环）。
// - hmr: false：中间件模式默认仍会起 HMR WebSocket（24678 端口），并行跑多个 SSR 测试
//   文件时会互相抢端口；关掉后也少一个残留句柄。
// - fetch 恢复必须走 after() 钩子：finally 块在测试真正运行「之前」就执行（模块求值
//   挂在 await server.close() 上时测试才开始跑），在 finally 里恢复会让测试打到真实
//   网络；且 try/finally 是两个块级作用域，finally 里引用 try 内的 const 会直接
//   ReferenceError（server.close() 因此不执行 → vite 句柄不释放 → node --test 永挂）。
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
  const clients = await server.ssrLoadModule("/src/api/assistLocate.ts");

  const originalFetch = globalThis.fetch;
  const calls = [];
  const queue = [];
  function stubResponse(status, data) {
    return {
      ok: status >= 200 && status < 300,
      status,
      async json() {
        return data;
      },
      clone() {
        return stubResponse(status, data);
      },
    };
  }
  globalThis.fetch = async (url, init) => {
    const href = String(url);
    calls.push({ url: href, init });
    if (href.includes("/api/assist/status")) {
      return stubResponse(200, { configured: true, mode: "mock", model: "mock-model", configRevision: "rev-test" });
    }
    const next = queue.shift();
    if (next == null) throw new Error("测试脚本缺少响应: " + href);
    return typeof next === "function" ? next(href, init) : stubResponse(next.status ?? 200, next.data);
  };
  after(() => {
    globalThis.fetch = originalFetch;
  });

  // 10 个判断客户端：界面名 → { fn, route, 材料哨兵, 可选专属字段 }
  const judgeClients = {
    模型输入: { fn: "judgeGateInput", route: "judge-gate", materials: { task: { label: "本轮任务", text: "SENTINEL_GATE" } } },
    历史信息取回: { fn: "judgeHistoryInput", route: "judge-history", materials: { history: [{ text: "SENTINEL_HISTORY" }] } },
    历史取回发起: {
      fn: "judgeHistoryActionInput",
      route: "judge-history-action",
      materials: { calls: [{ name: "memory_search" }] },
      extra: { historyActionBreakdown: { calls: [{ name: "memory_search", argsText: "q=SENTINEL_HA" }] } },
    },
    "Prompt 装配": { fn: "judgeAssemblyInput", route: "judge-assembly", materials: { assembly: { summary: "SENTINEL_ASSEMBLY" } } },
    "Skill 选用": { fn: "judgeSelectionInput", route: "judge-selection", materials: { selection: { scene: "SENTINEL_SELECTION" } } },
    工具侧: { fn: "judgeExecutionInput", route: "judge-execution", materials: { calls: [{ name: "open_app" }] } },
    工具运行条件: {
      fn: "judgeToolRuntimeInput",
      route: "judge-tool-runtime",
      materials: { priorReason: "SENTINEL_TR" },
      extra: { toolRuntimeBreakdown: { priorReason: "SENTINEL_TR" } },
    },
    运行条件: { fn: "judgeEnvironmentInput", route: "judge-environment", materials: { items: [{ text: "SENTINEL_ENV" }] } },
    模型判断: { fn: "judgeDecisionInput", route: "judge-decision", materials: { decision: { reply: "SENTINEL_DECISION" } } },
    "harness 优化空间": { fn: "judgeHarnessSpaceInput", route: "judge-harness-space", materials: { decision: { reply: "SENTINEL_HARNESS" } } },
  };

  const judgeInput = (spec) => ({
    issueBrief: "SENTINEL_ISSUE 打开 Viewer 应前台打开",
    sessionId: "s-1",
    traceId: "t-1",
    stepLabel: "打开 Viewer",
    stepIndex: 2,
    stepCount: 5,
    observationName: "obs-1",
    traceStepsJson: [],
    sessionNeighborsJson: [],
    cascadePriorJson: [],
    criteriaText: "判断标准",
    materials: spec.materials,
    ...(spec.extra ?? {}),
    sourceContext: { page: "实操台" },
    promptOverride: { system: "SO", userTemplate: "UT" },
  });

  test("10 个判断客户端：URL 与请求体映射一致，材料与专属字段都透传", async () => {
    for (const [label, spec] of Object.entries(judgeClients)) {
      queue.push((href, init) => {
        const body = JSON.parse(init.body);
        return stubResponse(200, {
          ok: true,
          mode: "mock",
          model: "mock-model",
          result: { verdict: "yes" },
          raw: "RAW-TEXT",
          prompt: { system: "S", user: "U" },
          citationContext: { requestId: body.requestId },
        });
      });
      const result = await clients[spec.fn](judgeInput(spec));
      const call = calls.find((c) => c.url === `/api/assist/${spec.route}?source=live`);
      assert.ok(call, `${label} 应请求 ${spec.route}`);
      assert.equal(call.init.method, "POST", `${label} 方法`);
      const body = JSON.parse(call.init.body);
      assert.equal(body.issueBrief, "SENTINEL_ISSUE 打开 Viewer 应前台打开", `${label} issueBrief`);
      assert.equal(body.sessionId, "s-1", `${label} sessionId`);
      assert.equal(body.traceId, "t-1", `${label} traceId`);
      assert.equal(body.stepLabel, "打开 Viewer", `${label} stepLabel`);
      assert.equal(body.stepIndex, 2, `${label} stepIndex`);
      assert.equal(body.stepCount, 5, `${label} stepCount`);
      assert.equal(body.observationName, "obs-1", `${label} observationName`);
      assert.deepEqual(body.traceStepsJson, [], `${label} traceStepsJson`);
      assert.deepEqual(body.sessionNeighborsJson, [], `${label} sessionNeighborsJson`);
      assert.deepEqual(body.cascadePriorJson, [], `${label} cascadePriorJson`);
      assert.equal(body.criteriaText, "判断标准", `${label} criteriaText`);
      assert.deepEqual(body.materials, spec.materials, `${label} materials 透传`);
      assert.deepEqual(body.sourceContext, { page: "实操台" }, `${label} sourceContext`);
      assert.deepEqual(body.promptOverride, { system: "SO", userTemplate: "UT" }, `${label} promptOverride`);
      assert.equal(body.source, "live", `${label} source 参数进请求体`);
      assert.ok(body.requestId, `${label} requestId`);
      for (const [key, value] of Object.entries(spec.extra ?? {})) {
        assert.deepEqual(body[key], value, `${label} 专属字段 ${key}`);
      }
      assert.equal(result.ok, true, `${label} 成功分支`);
      assert.deepEqual(result.result, { verdict: "yes" }, `${label} result`);
      assert.equal(result.raw, "RAW-TEXT", `${label} raw`);
      assert.equal(result.mode, "mock", `${label} mode`);
      assert.deepEqual(result.prompt, { system: "S", user: "U" }, `${label} prompt`);
      assert.deepEqual(result.citationContext, { requestId: body.requestId }, `${label} citationContext`);
    }
  });

  test("两个定位客户端：URL 与请求体映射一致", async () => {
    queue.push((href, init) => {
      const body = JSON.parse(init.body);
      return stubResponse(200, { ok: true, mode: "mock", model: "mock-model", result: { focus: null, candidates: [] }, raw: "RAW", citationContext: { requestId: body.requestId } });
    });
    const traceResult = await clients.locateSessionTrace({
      sessionId: "s-1",
      issue: "SENTINEL_SYM 打开 Viewer 没有前台出现",
      sourceContext: { page: "案例页" },
      promptOverride: { system: "SO", userTemplate: "UT" },
    });
    const traceCall = calls.find((c) => c.url === "/api/assist/locate-trace?source=live");
    assert.ok(traceCall, "定位·会话 应请求 locate-trace");
    const traceBody = JSON.parse(traceCall.init.body);
    assert.equal(traceBody.sessionId, "s-1");
    assert.equal(traceBody.issue, "SENTINEL_SYM 打开 Viewer 没有前台出现");
    assert.deepEqual(traceBody.sourceContext, { page: "案例页" });
    assert.deepEqual(traceBody.promptOverride, { system: "SO", userTemplate: "UT" });
    assert.equal(traceBody.source, "live");
    assert.ok(traceBody.requestId);
    assert.equal(traceResult.ok, true);
    assert.deepEqual(traceResult.result, { focus: null, candidates: [] });

    queue.push((href, init) => {
      const body = JSON.parse(init.body);
      return stubResponse(200, { ok: true, mode: "mock", model: "mock-model", result: { candidates: [] }, raw: "RAW", citationContext: { requestId: body.requestId } });
    });
    const stepResult = await clients.locateTraceStep({
      traceId: "t-1",
      issue: "SENTINEL_ISSUE 打开 Viewer 没有出现在前台",
      steps: [{ index: 1, name: "打开 Viewer", textPreview: "已在后台打开" }],
      requestPreview: "SENTINEL_REQ",
      outputPreview: "SENTINEL_OUT",
    });
    const stepCall = calls.find((c) => c.url === "/api/assist/locate-step?source=live");
    assert.ok(stepCall, "定位·步骤 应请求 locate-step");
    const stepBody = JSON.parse(stepCall.init.body);
    assert.equal(stepBody.traceId, "t-1");
    assert.equal(stepBody.issue, "SENTINEL_ISSUE 打开 Viewer 没有出现在前台");
    assert.deepEqual(stepBody.steps, [{ index: 1, name: "打开 Viewer", textPreview: "已在后台打开" }]);
    assert.equal(stepBody.requestPreview, "SENTINEL_REQ");
    assert.equal(stepBody.outputPreview, "SENTINEL_OUT");
    assert.equal(stepBody.source, "live");
    assert.ok(stepBody.requestId);
    assert.equal(stepResult.ok, true);
  });

  // 12 个客户端统一跑三个异常分支；兜底文案按客户端区分。
  const allClients = [
    ...Object.values(judgeClients).map((spec) => ({ ...spec, input: judgeInput(spec), fallback: "辅助判断失败" })),
    { fn: "locateSessionTrace", route: "locate-trace", input: { sessionId: "s-1", issue: "不对" }, fallback: "辅助定位失败" },
    { fn: "locateTraceStep", route: "locate-step", input: { traceId: "t-1", issue: "不对", steps: [] }, fallback: "辅助定位步骤失败" },
  ];

  test("12 个客户端：失败分支、raw 兜底、引用不一致分支一致", async () => {
    for (const spec of allClients) {
      const label = spec.route;
      queue.push({ status: 503, data: { ok: false, code: "disabled", error: "尚未配置" } });
      const failed = await clients[spec.fn](spec.input);
      assert.equal(failed.ok, false, `${label} 失败分支 ok`);
      assert.equal(failed.code, "disabled", `${label} 失败分支 code`);
      assert.equal(failed.error, "尚未配置", `${label} 失败分支 error`);

      queue.push({ status: 500, data: {} });
      const crashed = await clients[spec.fn](spec.input);
      assert.equal(crashed.ok, false, `${label} 空响应失败分支`);
      assert.equal(crashed.error, spec.fallback, `${label} 兜底文案`);

      queue.push((href, init) => stubResponse(200, { ok: true, mode: "mock", model: "m", result: { verdict: "yes" } }));
      const noRaw = await clients[spec.fn](spec.input);
      assert.equal(noRaw.ok, true, `${label} 无 raw 成功分支`);
      assert.equal(noRaw.raw, JSON.stringify({ verdict: "yes" }, null, 2), `${label} raw 兜底`);

      queue.push((href, init) => stubResponse(200, { ok: true, mode: "mock", model: "m", result: {}, citationContext: { requestId: "other" } }));
      const mismatched = await clients[spec.fn](spec.input);
      assert.equal(mismatched.ok, false, `${label} 引用不一致分支`);
      assert.equal(mismatched.error, "引用结果与本次请求不一致，请重新判断。", `${label} 引用不一致文案`);
    }
  });
} finally {
  await server.close();
}
