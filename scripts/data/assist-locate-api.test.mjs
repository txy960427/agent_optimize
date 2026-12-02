import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../../server/config.mjs";
import { localDataPlugin } from "../../server/plugin.mjs";
import { locateSessionTrace, mockLocateCompletion } from "../../server/assist-locate.mjs";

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
