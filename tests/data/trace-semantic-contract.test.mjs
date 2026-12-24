// 通用语义解析接入契约：开关解析、导出详情 v2、插件按请求透传 semanticVersion。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadConfig, traceSemanticModeFor } from "../../services/api/config.mjs";
import { createExportStore } from "../../services/api/export-store.mjs";
import { localDataPlugin } from "../../services/api/plugin.mjs";

const T = (s) => `2026-12-24T02:00:${String(s).padStart(2, "0")}.000Z`;
const traceFixture = () => {
  const id = "v2-trace";
  const obs = (oid, parent, type, at, extra = {}) => ({
    traceId: id,
    id: oid,
    parentObservationId: parent,
    type,
    name: oid,
    isRootObservation: !parent,
    startTime: T(at),
    endTime: T(at + 1),
    level: "DEFAULT",
    metadata: {},
    ...extra,
  });
  return {
    id,
    sessionId: "s-v2",
    timestamp: T(0),
    latency: 10,
    input: "问题",
    output: "回答",
    observations: [
      obs("A", null, "AGENT", 0),
      obs("a1", "A", "GENERATION", 1, { output: { role: "assistant", tool_calls: [{ name: "task", args: {}, id: "c1", type: "tool_call" }] } }),
      obs("task", "A", "TOOL", 2, { input: { tool_call_id: "c1" } }),
      obs("B", "task", "AGENT", 3, { name: "worker" }),
      obs("b1", "B", "GENERATION", 4),
    ],
  };
};

test("TRACE_SEMANTIC_MODE 默认 legacy，非法值按 legacy；项目绑定决定模式", () => {
  const off = loadConfig({ DATA_SOURCE: "export" });
  assert.equal(off.traceSemantic.mode, "legacy");
  const bad = loadConfig({ DATA_SOURCE: "export", TRACE_SEMANTIC_MODE: "whatever", TRACE_SEMANTIC_PROJECTS: "export" });
  assert.equal(bad.traceSemantic.mode, "legacy");
  const cfg = loadConfig({ DATA_SOURCE: "export", TRACE_SEMANTIC_MODE: "v2", TRACE_SEMANTIC_PROJECTS: "export,f42e37d3" });
  assert.equal(cfg.traceSemantic.mode, "v2");
  assert.deepEqual(cfg.traceSemantic.projects, ["export", "f42e37d3"]);
  assert.equal(traceSemanticModeFor(null, cfg.traceSemantic, "export"), "v2");
  assert.equal(traceSemanticModeFor({ id: "other", name: "other" }, cfg.traceSemantic, "live"), "legacy");
  assert.equal(traceSemanticModeFor({ id: "f42e37d3", name: "10.8.167.191" }, cfg.traceSemantic, "live"), "v2");
});

test("导出详情：声明 semanticVersion=2 才返回 semanticModel；默认保持旧合同", async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "trace-semantic-"));
  try {
    await fs.writeFile(path.join(dir, "traces.json"), JSON.stringify({ traces: [traceFixture()] }));
    const store = createExportStore(dir);
    const legacy = await store.detail("v2-trace");
    assert.equal(legacy.semanticModel, undefined);
    assert.ok(legacy.semanticTree);
    const v2 = await store.detail("v2-trace", { semanticVersion: "2", traceSemanticMode: "v2" });
    assert.ok(v2.semanticModel, "v2 应返回 semanticModel");
    assert.equal(v2.semanticModel.schemaVersion, 2);
    assert.equal(v2.semanticModel.segments.length, 2);
    const disabled = await store.detail("v2-trace", { semanticVersion: "2", traceSemanticMode: "legacy" });
    assert.equal(disabled.semanticModel, undefined, "未开启模式不能返回新版");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("插件详情路由：把 semanticVersion 与导出源开关模式传给数据源", async () => {
  const seen = [];
  const store = {
    load: async () => ({
      manifest: { mode: "export" },
      records: new Map(),
      cases: [],
    }),
    list: async () => ({ items: [], total: 0 }),
    sessions: async () => ({ items: [], total: 0 }),
    session: async () => null,
    detail: async (id, options) => {
      seen.push({ id, options });
      return { id, observations: [], mapping: { loops: [] }, semanticModel: { schemaVersion: 2 } };
    },
    guideExample: async () => null,
  };
  const config = loadConfig({
    DATA_SOURCE: "export",
    ASSIST_LLM_MODE: "mock",
    TRACE_SEMANTIC_MODE: "v2",
    TRACE_SEMANTIC_PROJECTS: "export",
  });
  const plugin = localDataPlugin({ store, config });
  let handler;
  plugin.configureServer({ middlewares: { use: (fn) => { handler = fn; } } });
  const res = {
    statusCode: 200,
    headers: {},
    body: "",
    setHeader(k, v) { this.headers[k] = v; },
    end(payload) { if (payload != null) this.body = String(payload); },
  };
  await handler(
    { url: "/api/local-data/traces/v2-trace?source=export&semanticVersion=2", method: "GET", async *[Symbol.asyncIterator]() {} },
    res,
    () => {},
  );
  assert.equal(res.statusCode, 200);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].id, "v2-trace");
  assert.equal(seen[0].options.semanticVersion, "2");
  assert.equal(seen[0].options.traceSemanticMode, "v2");
  assert.equal(JSON.parse(res.body).semanticModel.schemaVersion, 2);
});
