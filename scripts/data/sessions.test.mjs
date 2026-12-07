import test from "node:test";
import assert from "node:assert/strict";
import { createExportStore } from "../../services/api/export-store.mjs";
import { groupSessions } from "../../services/api/trace-queries.mjs";
const store = createExportStore();
test("会话异常口径=存在ERROR的Trace条数，不是ERROR埋点总数", () => {
  // 一条Trace带4个ERROR埋点只算1条异常运行；另一条1个ERROR也算1条。
  const summaries = [
    { id: "t1", sessionId: "s1", startTime: "2026-11-28T10:00:00Z", input: "a", output: "", errorCount: 4, caseIds: [] },
    { id: "t2", sessionId: "s1", startTime: "2026-11-28T11:00:00Z", input: "b", output: "", errorCount: 1, caseIds: [] },
    { id: "t3", sessionId: "s1", startTime: "2026-11-28T12:00:00Z", input: "c", output: "", errorCount: 0, caseIds: [] },
  ];
  const page = groupSessions(summaries, new URLSearchParams(), {
    hits: new Map(summaries.map((t) => [t.id, t])), manifest: {}, cases: [], coverage: {},
  });
  const row = page.items.find((x) => x.sessionId === "s1");
  assert.equal(row.errorTraceCount, 2, "异常Trace数=2，而不是ERROR总数5");
  assert.equal(row.errorCount, 5, "ERROR埋点总数保留供明细使用");
});
test("会话列表行带用户ID与累计耗时等关键列数据", () => {
  const summaries = [
    { id: "t1", sessionId: "s1", startTime: "2026-11-28T10:00:00Z", input: "a", output: "", errorCount: 0, caseIds: [], userId: "u-9", duration: 2.5 },
    { id: "t2", sessionId: "s1", startTime: "2026-11-28T11:00:00Z", input: "b", output: "", errorCount: 0, caseIds: [], userId: "u-9", duration: 4 },
    { id: "t3", sessionId: "", startTime: "2026-11-28T12:00:00Z", input: "c", output: "", errorCount: 0, caseIds: [], userId: "", duration: null },
  ];
  const page = groupSessions(summaries, new URLSearchParams(), {
    hits: new Map(summaries.map((t) => [t.id, t])), manifest: {}, cases: [], coverage: {},
  });
  const row = page.items.find((x) => x.sessionId === "s1");
  assert.equal(row.userId, "u-9", "行内应有用户ID");
  assert.equal(row.duration, 6.5, "行内应有累计耗时（秒）");
  const lone = page.items.find((x) => x.id === "t3");
  assert.equal(lone.userId, "", "未记录userId如实为空");
  assert.equal(lone.duration, null, "无耗时记录时不伪造");
});
test("按会话内 Trace 条数筛选，单条独立运行算 1 条", () => {
  const summaries = [
    { id: "a1", sessionId: "s", startTime: "2026-11-28T10:00:00Z", input: "a", output: "", errorCount: 0, caseIds: [] },
    { id: "a2", sessionId: "s", startTime: "2026-11-28T11:00:00Z", input: "b", output: "", errorCount: 0, caseIds: [] },
    { id: "a3", sessionId: "s", startTime: "2026-11-28T12:00:00Z", input: "c", output: "", errorCount: 0, caseIds: [] },
    { id: "b1", sessionId: "t", startTime: "2026-11-28T09:00:00Z", input: "d", output: "", errorCount: 0, caseIds: [] },
    { id: "c1", sessionId: "", startTime: "2026-11-28T08:00:00Z", input: "e", output: "", errorCount: 0, caseIds: [] },
  ];
  const args = { hits: new Map(summaries.map((t) => [t.id, t])), manifest: {}, cases: [], coverage: {} };
  const one = groupSessions(summaries, new URLSearchParams({ traces: "1" }), args);
  assert.deepEqual(one.items.map((item) => item.id).sort(), ["c1", "t"]);
  const more = groupSessions(summaries, new URLSearchParams({ traces: "1+" }), args);
  assert.deepEqual(more.items.map((item) => item.sessionId), ["s"]);
  const all = groupSessions(summaries, new URLSearchParams(), args);
  assert.equal(all.total, 3);
});
test("默认聚合真实Session，缺失Session的Trace独立保留", async () => {
  const list = await store.sessions(
    new URLSearchParams("group=sessions&pageSize=30"),
  );
  assert.equal(list.total, 34);
  assert(list.items.every((s) => s.sessionId));
  const missing = await store.sessions(new URLSearchParams("group=unassigned"));
  assert.equal(missing.total, 7);
  assert(missing.items.every((s) => !s.sessionId && s.traceCount === 1));
});
test("案例过滤和关键词命中保留Session的完整上下文", async () => {
  const result = await store.sessions(
    new URLSearchParams(
      "group=sessions&case=anomaly-1-selection-state-mismatch",
    ),
  );
  assert.equal(result.total, 1);
  assert.equal(result.items[0].traceCount, 5);
  const session = await store.session(result.items[0].sessionId);
  assert.equal(session.traces.length, 5);
  assert.deepEqual(
    session.traces.map((t) => t.startTime),
    session.traces.map((t) => t.startTime).sort(),
  );
});
test("自动识别完整Trace ID，包含未关联Session的运行", async () => {
  const all = await store.load();
  const missing = all.summaries.find((t) => !t.sessionId);
  const result = await store.sessions(
    new URLSearchParams({ group: "sessions", mode: "auto", q: missing.id }),
  );
  assert.equal(result.total, 1);
  assert.equal(result.items[0].id, missing.id);
  const detail = await store.detail(missing.id);
  assert.equal(detail.observations.length, missing.observationCount);
});
test("Session精确查询不截断为单条Trace，页码为整数", async () => {
  const result = await store.sessions(
    new URLSearchParams(
      "q=f4344da8-b0c3-4bd3-81b4-0d6443a0e010&mode=auto&page=1.8&pageSize=2.7",
    ),
  );
  assert.equal(result.total, 1);
  assert.equal(result.items[0].traceCount, 5);
  assert.equal(result.page, 1);
});
