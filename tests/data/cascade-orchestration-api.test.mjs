// 服务端级联编排：引擎循环（共享状态机）+ 运行管理 + /api/assist/cascade 路由。
// TDD：先写失败测试（模块与路由尚不存在），实现后转绿；行为与前端 LlmCascadeDesk 循环对齐。
import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../../services/api/config.mjs";
import { localDataPlugin } from "../../services/api/plugin.mjs";

test("编排器：D1 否 → H1 是 → H2 否，产出 finding 并把上游理由带进下一次 prior", async () => {
  const { createCascadeOrchestrator } = await import("../../services/api/cascade-orchestrator.mjs");
  const calls = [];
  const orchestrator = createCascadeOrchestrator({
    makeId: () => "crun-test-1",
    runNode: async (nodeId, payload) => {
      calls.push({ nodeId, prior: payload.prior });
      if (nodeId === "D1") return { decision: "no", reason: "输入不足" };
      if (nodeId === "H1") return { decision: "yes", reason: "历史已取回" };
      if (nodeId === "H2") return { decision: "no", reason: "装配缺失" };
      throw new Error(`未预期节点 ${nodeId}`);
    },
  });
  const { runId, done } = orchestrator.start({ entry: "D1" });
  assert.equal(runId, "crun-test-1");
  const snap = await done;
  assert.equal(snap.status, "done");
  assert.deepEqual(
    snap.run.steps.map((step) => [step.nodeId, step.decision]),
    [["D1", "no"], ["H1", "yes"], ["H2", "no"]],
  );
  assert.equal(snap.run.findings.length, 1);
  assert.equal(snap.run.findings[0].objectId, "prompt");
  assert.equal(snap.run.findings[0].primary, true);
  assert.ok(Array.isArray(calls[1].prior));
  assert.match(JSON.stringify(calls[1].prior), /输入不足/);
  assert.equal(orchestrator.get("missing"), null);
});

test("编排器：模型判断否后串行旁挂一次；判是记次优化对象", async () => {
  const { createCascadeOrchestrator } = await import("../../services/api/cascade-orchestrator.mjs");
  const seen = [];
  const orchestrator = createCascadeOrchestrator({
    makeId: () => "crun-side",
    runNode: async (nodeId) => {
      seen.push(nodeId);
      if (nodeId === "D1") return { decision: "yes", reason: "输入齐全" };
      if (nodeId === "E1") return { decision: "yes", reason: "运行正常" };
      if (nodeId === "D2") return { decision: "no", reason: "模型答错" };
      if (nodeId === "D2S") return { decision: "yes", secondary: "prompt", reason: "补充示例后可行" };
      throw new Error(`未预期节点 ${nodeId}`);
    },
  });
  const snap = await orchestrator.start({ entry: "D1" }).done;
  assert.deepEqual(seen, ["D1", "E1", "D2", "D2S"]);
  assert.equal(snap.run.status, "done");
  assert.equal(snap.run.findings[0].objectId, "model");
  assert.equal(snap.run.sideJudgment.decision, "yes");
  assert.equal(snap.run.sideJudgment.secondary, "prompt");
  assert.equal(snap.events.filter((e) => e.type === "side_done").length, 1);
});

test("编排器：请求停止后不再发起新节点调用，运行中步骤被剔除", async () => {
  const { createCascadeOrchestrator } = await import("../../services/api/cascade-orchestrator.mjs");
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const called = [];
  const orchestrator = createCascadeOrchestrator({
    makeId: () => "crun-stop",
    runNode: async (nodeId) => {
      called.push(nodeId);
      if (nodeId === "D1") return gate;
      throw new Error("停止后不应继续");
    },
  });
  const { runId, done } = orchestrator.start({ entry: "D1" });
  orchestrator.stop(runId);
  release({ decision: "yes", reason: "晚到" });
  const snap = await done;
  assert.deepEqual(called, ["D1"]);
  assert.equal(snap.status, "stopped");
  assert.equal(snap.run.status, "stopped");
  assert.equal(snap.run.steps.length, 0);
});

test("编排器：节点抛错 → error 步骤、run 暂停并记录错误", async () => {
  const { createCascadeOrchestrator } = await import("../../services/api/cascade-orchestrator.mjs");
  const orchestrator = createCascadeOrchestrator({
    makeId: () => "crun-err",
    runNode: async () => {
      throw new Error("模型超时");
    },
  });
  const snap = await orchestrator.start({ entry: "D1" }).done;
  assert.equal(snap.status, "paused");
  assert.equal(snap.run.status, "paused");
  assert.equal(snap.run.steps.length, 1);
  assert.equal(snap.run.steps[0].status, "error");
  assert.equal(snap.run.steps[0].error, "模型超时");
  assert.equal(snap.error, "模型超时");
});

test("默认节点执行器：读取单节点入口返回的 value（decision/reason/detail），不把成功响应当空结果", async () => {
  const { createDefaultCascadeExecutor } = await import("../../services/api/cascade-nodes.mjs");
  const config = {
    assist: {
      configured: true,
      mode: "chat",
      model: "mock-model",
      baseUrl: "http://127.0.0.1:1",
      apiKey: "test-key",
      referenceMode: "off",
    },
  };
  const payloadJson = {
    version: 3,
    decision: "no",
    reason: "齐全：任务、系统提示均在；一致：任务与系统提示互相冲突；归因：本步输入材料冲突。",
    selectionFault: null,
    askUser: null,
  };
  const executor = createDefaultCascadeExecutor({
    getConfig: () => config,
    getConfigRevision: () => "rev-1",
  });
  const verdict = await executor("D1", {
    prior: [],
    input: {
      requestId: "req-1",
      configRevision: "rev-1",
      context: {
        issueBrief: "为什么报错",
        sessionId: "s-1",
        traceId: "t-1",
        chat: async () => ({ text: JSON.stringify(payloadJson) }),
      },
      nodeInputs: { D1: { breakdown: { task: { text: "任务" } } } },
    },
  });
  assert.equal(verdict.decision, "no");
  assert.equal(verdict.reason, payloadJson.reason);
  assert.equal(verdict.detail.parsed.decision, "no");
  assert.equal(verdict.detail.parsed.reason, payloadJson.reason);
  assert.equal(verdict.detail.source, "api");
});

// —— 路由集成（注入脚本化节点执行器，验证 HTTP 壳与运行管理） ——
const config = loadConfig({
  DATA_SOURCE: "export",
  ASSIST_LLM_MODE: "mock",
  ASSIST_LLM_MODEL: "mock-model",
});
const store = {
  load: async () => ({ manifest: { mode: "export" }, records: new Map(), cases: [] }),
  list: async () => ({ items: [], total: 0 }),
  sessions: async () => ({ items: [], total: 0 }),
  session: async () => null,
  detail: async () => null,
  guideExample: async () => null,
};

function harness(plugin) {
  let handler;
  plugin.configureServer({
    middlewares: {
      use: (fn) => {
        handler = fn;
      },
    },
  });
  return async (path, { method = "GET", body } = {}) => {
    const res = {
      statusCode: 200,
      headers: {},
      body: "",
      setHeader(k, v) {
        this.headers[k] = v;
      },
      end(payload) {
        if (payload != null) this.body = String(payload);
      },
    };
    let passed = false;
    const payload =
      body == null ? null : Buffer.from(typeof body === "string" ? body : JSON.stringify(body));
    const req = {
      url: path,
      method,
      async *[Symbol.asyncIterator]() {
        if (payload) yield payload;
      },
    };
    await handler(req, res, () => {
      passed = true;
    });
    let json = null;
    try {
      json = JSON.parse(res.body);
    } catch {
      /* 非 JSON */
    }
    return { status: res.statusCode, json, passed, body: res.body };
  };
}

async function waitFor(fn, timeoutMs = 1500) {
  const started = Date.now();
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error("等待超时");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("路由：POST cascade/start → 轮询 GET → done；404/409/400 边界", async () => {
  const requests = [];
  const cascadeRunNode = async (nodeId, payload) => {
    requests.push({ nodeId, entry: payload.input.entry, nodeIdSeen: payload.input.nodeInputs?.D1?.tag });
    if (nodeId === "D1") return { decision: "no", reason: "输入不足" };
    if (nodeId === "H1") return { decision: "no", reason: "取回有问题" };
    if (nodeId === "H1A") return { decision: "yes", reason: "已发起取回" };
    throw new Error(`未预期节点 ${nodeId}`);
  };
  const plugin = localDataPlugin({ store, config, cascadeRunNode });
  const call = harness(plugin);

  const badEntry = await call("/api/assist/cascade/start", {
    method: "POST",
    body: { entry: "X" },
  });
  assert.equal(badEntry.status, 400);

  const stale = await call("/api/assist/cascade/start", {
    method: "POST",
    body: { configRevision: "stale-rev", entry: "D1" },
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.code, "config_changed");

  const started = await call("/api/assist/cascade/start", {
    method: "POST",
    body: {
      entry: "D1",
      context: { issueBrief: "测试问题", traceId: "t-1" },
      nodeInputs: { D1: { tag: "node-input-D1" } },
    },
  });
  assert.equal(started.status, 200);
  assert.equal(started.json.ok, true);
  assert.match(started.json.runId, /^crun-/);

  const done = await waitFor(async () => {
    const res = await call(`/api/assist/cascade/${started.json.runId}`);
    return res.json?.status === "done" ? res : null;
  });
  assert.equal(done.json.ok, true);
  assert.equal(done.json.run.findings[0].objectId, "memory");
  assert.deepEqual(
    done.json.run.steps.map((step) => [step.nodeId, step.decision]),
    [["D1", "no"], ["H1", "no"], ["H1A", "yes"]],
  );
  assert.equal(requests[0].nodeIdSeen, "node-input-D1");

  const missing = await call("/api/assist/cascade/nope");
  assert.equal(missing.status, 404);
  const stopMissing = await call("/api/assist/cascade/nope/stop", { method: "POST", body: {} });
  assert.equal(stopMissing.status, 404);
});
