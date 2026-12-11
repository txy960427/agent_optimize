import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../../services/api/config.mjs";
import { localDataPlugin } from "../../services/api/plugin.mjs";
import {
  describeAssistFetchFailure,
  isAssistNetworkError,
  judgeAssemblyInput,
  judgeDecisionInput,
  judgeEnvironmentInput,
  judgeGateInput,
  judgeSelectionInput,
  judgeToolSelectionInput,
  locateSessionTrace,
  mockLocateCompletion,
} from "../../services/api/assist-locate.mjs";

const credentials = {
  DATA_SOURCE: "export",
  ASSIST_LLM_MODE: "mock",
  ASSIST_LLM_MODEL: "mock-model",
};

const sessionTraces = [
  {
    id: "t-a",
    input: "查选中检查",
    output: "当前没有选中",
    errorCount: 0,
    startTime: "2026-12-01T03:13:44Z",
    duration: 1.1,
    observationCount: 8,
  },
  {
    id: "t-b",
    input: "查选中检查",
    output: "选中了错误的检查",
    errorCount: 1,
    startTime: "2026-12-01T03:14:10Z",
    duration: 2.2,
    observationCount: 14,
  },
  {
    id: "t-c",
    input: "打开 Viewer",
    output: "已打开",
    errorCount: 0,
    startTime: "2026-12-01T03:15:00Z",
    duration: 3.3,
    observationCount: 11,
  },
];

test("配置里可读 ASSIST_LLM，未配置时 configured=false", () => {
  const off = loadConfig({ DATA_SOURCE: "export" });
  assert.equal(off.assist.configured, false);
  const on = loadConfig(credentials);
  assert.equal(on.assist.configured, true);
  assert.equal(on.assist.mode, "mock");
  assert.equal(on.assist.model, "mock-model");
  assert.equal(on.assist.apiKey, "");
});

test("mock 完成器会标出首条含异常的 Trace", () => {
  const text = mockLocateCompletion({
    issue: "选中检查不对，应返回当前选中",
    traces: sessionTraces,
  });
  assert.match(text, /t-b/);
  assert.match(text, /first_unexpected/);
});

test("locateSessionTrace 在未配置时返回 disabled", async () => {
  const result = await locateSessionTrace({
    config: loadConfig({ DATA_SOURCE: "export" }),
    sessionId: "s1",
    issue: "不对",
    traces: sessionTraces,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "disabled");
  assert.match(result.error, /尚未配置/);
});

test("locateSessionTrace 缺少要查的问题时 bad_request", async () => {
  const result = await locateSessionTrace({
    config: loadConfig(credentials),
    sessionId: "s1",
    issue: "  ",
    traces: sessionTraces,
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "bad_request");
  assert.match(result.error, /要查的问题/);
});

test("locateSessionTrace 用 mock 返回可聚焦结果", async () => {
  const result = await locateSessionTrace({
    config: loadConfig(credentials),
    sessionId: "s1",
    issue: "选中检查不对，应返回当前选中",
    traces: sessionTraces,
  });
  assert.equal(result.ok, true);
  assert.equal(result.value.focus.traceId, "t-b");
  assert.equal(result.value.candidates[0].role, "first_unexpected");
});

function harness(plugin) {
  let handler;
  plugin.configureServer({ middlewares: { use: (fn) => { handler = fn; } } });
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

test("GET /api/assist/status 与 POST locate-trace 走通 mock", async () => {
  const store = {
    load: async () => ({ manifest: { mode: "export" }, records: new Map(), cases: [] }),
    list: async () => ({ items: [], total: 0 }),
    sessions: async () => ({ items: [], total: 0 }),
    session: async (id) => (id === "s1" ? { id: "s1", traces: sessionTraces } : null),
    detail: async () => null,
    guideExample: async () => null,
  };
  const call = harness(
    localDataPlugin({
      store,
      config: loadConfig(credentials),
    }),
  );
  const status = await call("/api/assist/status");
  assert.equal(status.status, 200);
  assert.equal(status.json.configured, true);
  assert.equal(status.json.mode, "mock");

  const located = await call("/api/assist/locate-trace", {
    method: "POST",
    body: { sessionId: "s1", issue: "选中不对，要当前选中", source: "export" },
  });
  assert.equal(located.status, 200);
  assert.equal(located.json.ok, true);
  assert.equal(located.json.result.focus.traceId, "t-b");
  assert.equal(typeof located.json.raw, "string");
  assert.match(located.json.raw, /t-b/);
});

test("judgeGateInput mock 可灌入 yes，并走通 HTTP", async () => {
  const materials = {
    taskFeedback: {
      task: { label: "本轮任务", text: "打开6498进行阅片" },
      priorSteps: [],
    },
    rules: ["system"],
    historyRelated: [],
    tools: [{ kind: "tool", label: "open_app", text: "打开", usedInRound: false }],
    usedTools: [],
  };
  const judged = await judgeGateInput({
    config: loadConfig(credentials),
    issueBrief: "应前台打开",
    traceId: "t-b",
    materials,
  });
  assert.equal(judged.ok, true);
  assert.equal(judged.value.gate, "yes");
  assert.match(judged.value.reason, /mock/);

  const store = {
    load: async () => ({ manifest: { mode: "export" }, records: new Map(), cases: [] }),
    list: async () => ({ items: [], total: 0 }),
    sessions: async () => ({ items: [], total: 0 }),
    session: async () => null,
    detail: async () => null,
    guideExample: async () => null,
  };
  const call = harness(
    localDataPlugin({
      store,
      config: loadConfig(credentials),
    }),
  );
  const response = await call("/api/assist/judge-gate", {
    method: "POST",
    body: {
      issueBrief: "应前台打开",
      traceId: "t-b",
      materials,
      source: "export",
    },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.ok, true);
  assert.equal(response.json.result.gate, "yes");
});

test("judgeDecisionInput mock 问题简述指向决策不对时判否", async () => {
  const judged = await judgeDecisionInput({
    config: loadConfig(credentials),
    issueBrief: "本步决策不对：回复把全部检查记录一次性展开，关键约束被淹没",
    traceId: "t-b2",
    materials: { decision: { reply: "", calls: [], empty: true }, tools: [], stepUsedTools: [] },
  });
  assert.equal(judged.ok, true);
  assert.equal(judged.value.decision, "no");
  assert.match(judged.value.reason, /决策不当/);
});

test("judgeEnvironmentInput mock 无报错迹象默认通过，有迹象判否", async () => {
  const clean = await judgeEnvironmentInput({
    config: loadConfig(credentials),
    issueBrief: "本步决策不对：关键约束被淹没",
    traceId: "t-e1",
    materials: { empty: true, items: [] },
  });
  assert.equal(clean.ok, true);
  assert.equal(clean.value.decision, "yes");
  const dirty = await judgeEnvironmentInput({
    config: loadConfig(credentials),
    issueBrief: "工具调用报错权限不足",
    traceId: "t-e2",
    materials: { empty: false, items: [{ id: "obs-1", name: "本步异常 · ERROR · tool_run", text: "permission denied" }] },
  });
  assert.equal(dirty.ok, true);
  assert.equal(dirty.value.decision, "no");
});

test("judgeDecisionInput mock 可灌入 no，并走通 HTTP", async () => {
  const materials = {
    decision: {
      reply: "",
      calls: [{ index: 1, name: "open_viewer_background", argsText: "uid=1", catalogNote: "", paramsNote: "", resultText: "ok", hasResult: true }],
      empty: false,
    },
    tools: [{ kind: "tool", label: "open_app", text: "前台打开", paramsNote: "", usedInStep: false, usedInRound: false }],
    stepUsedTools: ["open_viewer_background"],
  };
  const judged = await judgeDecisionInput({
    config: loadConfig(credentials),
    issueBrief: "应前台打开",
    traceId: "t-b",
    materials,
  });
  assert.equal(judged.ok, true);
  assert.equal(judged.value.decision, "no");
  assert.match(judged.value.reason, /mock/);

  const store = {
    load: async () => ({ manifest: { mode: "export" }, records: new Map(), cases: [] }),
    list: async () => ({ items: [], total: 0 }),
    sessions: async () => ({ items: [], total: 0 }),
    session: async () => null,
    detail: async () => null,
    guideExample: async () => null,
  };
  const call = harness(
    localDataPlugin({
      store,
      config: loadConfig(credentials),
    }),
  );
  const response = await call("/api/assist/judge-decision", {
    method: "POST",
    body: {
      issueBrief: "应前台打开",
      traceId: "t-b",
      materials,
      source: "export",
    },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.ok, true);
  assert.equal(response.json.result.decision, "no");
});

test("judgeSelectionInput mock 可灌入 no，并走通 HTTP", async () => {
  const materials = {
    selection: {
      scene: "未见 Skill 说明，按直连工具选用核对",
      hasSkill: false,
      calls: [
        { index: 1, name: "pa_query_study", argsText: "q=1" },
        { index: 2, name: "open_viewer_background", argsText: "uid=1" },
      ],
      empty: false,
    },
    tools: [
      { kind: "tool", label: "pa_query_study", text: "查询", paramsNote: "", usedInStep: true, usedInRound: false },
    ],
    stepUsedTools: ["pa_query_study", "open_viewer_background"],
  };
  const judged = await judgeSelectionInput({
    config: loadConfig(credentials),
    issueBrief: "应前台打开",
    traceId: "t-b",
    materials,
  });
  assert.equal(judged.ok, true);
  assert.equal(judged.value.decision, "no");
  assert.equal(judged.value.selectionFault, null);
  assert.match(judged.value.reason, /mock/);

  const store = {
    load: async () => ({ manifest: { mode: "export" }, records: new Map(), cases: [] }),
    list: async () => ({ items: [], total: 0 }),
    sessions: async () => ({ items: [], total: 0 }),
    session: async () => null,
    detail: async () => null,
    guideExample: async () => null,
  };
  const call = harness(
    localDataPlugin({
      store,
      config: loadConfig(credentials),
    }),
  );
  const response = await call("/api/assist/judge-selection", {
    method: "POST",
    body: {
      issueBrief: "应前台打开",
      traceId: "t-b",
      materials,
      source: "export",
    },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.ok, true);
  assert.equal(response.json.result.decision, "no");
  assert.equal(response.json.result.selectionFault, null);
});

test("judgeToolSelectionInput mock 目录已提供前台工具、模型仍调后台时判是", async () => {
  const judged = await judgeToolSelectionInput({
    config: loadConfig(credentials),
    issueBrief: "应前台打开",
    traceId: "t-b3",
    materials: {
      selection: {
        calls: [{ index: 1, name: "open_viewer_background", argsText: "uid=1" }],
        empty: false,
      },
      tools: [
        { kind: "tool", label: "open_app", text: "前台打开", paramsNote: "", usedInStep: false, usedInRound: false },
        { kind: "tool", label: "open_viewer_background", text: "后台打开 Viewer；否则使用 open_app 前台加载", paramsNote: "", usedInStep: true, usedInRound: false },
      ],
      stepUsedTools: ["open_viewer_background"],
    },
  });
  assert.equal(judged.ok, true);
  assert.equal(judged.value.decision, "yes");
  assert.match(judged.value.reason, /模型判断/);
});

test("judgeAssemblyInput mock 可灌入 unknown，并走通 HTTP", async () => {
  const materials = {
    assembly: {
      summary: "系统提示词 → 历史相关 → 任务与反馈 → Skill·工具",
      slots: [
        { id: "rules", label: "系统提示词", short: "系统提示词", filled: true },
        { id: "historyRelated", label: "历史相关", short: "历史相关", filled: false },
        { id: "taskFeedback", label: "任务与反馈", short: "任务与反馈", filled: true },
        { id: "tools", label: "Skill 与工具说明", short: "Skill·工具", filled: true },
      ],
      specPending: true,
      specText: "暂无装配规范文档",
      boundary: "装配≠源文写差",
    },
    rules: ["You are an assistant."],
    historyRelated: [],
    taskFeedback: { task: { label: "本轮任务", text: "打开阅片" }, priorSteps: [] },
    tools: [{ kind: "tool", label: "open_app", text: "前台打开", usedInRound: false }],
  };
  const judged = await judgeAssemblyInput({
    config: loadConfig(credentials),
    issueBrief: "系统提示词是否按规范装配",
    traceId: "t-b",
    materials,
  });
  assert.equal(judged.ok, true);
  assert.equal(judged.value.assembly, "unknown");
  assert.match(judged.value.reason, /mock/);

  const store = {
    load: async () => ({ manifest: { mode: "export" }, records: new Map(), cases: [] }),
    list: async () => ({ items: [], total: 0 }),
    sessions: async () => ({ items: [], total: 0 }),
    session: async () => null,
    detail: async () => null,
    guideExample: async () => null,
  };
  const call = harness(
    localDataPlugin({
      store,
      config: loadConfig(credentials),
    }),
  );
  const response = await call("/api/assist/judge-assembly", {
    method: "POST",
    body: {
      issueBrief: "系统提示词是否按规范装配",
      traceId: "t-b",
      materials,
      source: "export",
    },
  });
  assert.equal(response.status, 200);
  assert.equal(response.json.ok, true);
  assert.equal(response.json.result.assembly, "unknown");
});

test("未配置时 status.configured=false，locate 返回 503", async () => {
  const store = {
    load: async () => ({ manifest: {}, records: new Map(), cases: [] }),
    list: async () => ({ items: [], total: 0 }),
    sessions: async () => ({ items: [], total: 0 }),
    session: async () => ({ id: "s1", traces: sessionTraces }),
    detail: async () => null,
    guideExample: async () => null,
  };
  const call = harness(
    localDataPlugin({
      store,
      config: loadConfig({ DATA_SOURCE: "export" }),
    }),
  );
  assert.equal((await call("/api/assist/status")).json.configured, false);
  const located = await call("/api/assist/locate-trace", {
    method: "POST",
    body: { sessionId: "s1", issue: "x" },
  });
  assert.equal(located.status, 503);
  assert.equal(located.json.ok, false);
  assert.equal(located.json.code, "disabled");
});

test("辅助模型网络失败会收成可操作中文说明", () => {
  const failed = new TypeError("fetch failed");
  failed.cause = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:443"), {
    code: "ECONNREFUSED",
  });
  assert.equal(isAssistNetworkError(failed), true);
  const text = describeAssistFetchFailure(failed, "https://new.example.com/v1");
  assert.match(text, /无法连接辅助模型/);
  assert.match(text, /new\.example\.com/);
  assert.match(text, /ECONNREFUSED/);
  assert.equal(/sk-|apiKey|Bearer/i.test(text), false);
});
