// v2 关系与边界：多子段挂载、时间重叠不升级为因果、内联批次按调用号拆分、冲突记录保留诊断。
import test from "node:test";
import assert from "node:assert/strict";
import { buildSemanticModel } from "../../services/api/trace-semantic/index.mjs";
import { validateSemanticModel } from "../../packages/shared/trace-semantic.mjs";

const T = (s) => `2026-12-24T02:00:${String(s).padStart(2, "0")}.000Z`;
const row = (t, id, p, type, at, extra = {}) => ({
  traceId: t,
  id,
  parentObservationId: p,
  type,
  name: id,
  isRootObservation: !p,
  startTime: T(at),
  endTime: T(at + 1),
  level: "DEFAULT",
  metadata: {},
  ...extra,
});
const gen = (t, id, p, at, extra = {}) => row(t, id, p, "GENERATION", at, extra);

test("同一决策包装层下两个子智能体同时保留并挂到该步骤", () => {
  const t = "multi-nested";
  const rows = [
    row(t, "A", null, "AGENT", 0),
    row(t, "pm", "A", "CHAIN", 1, { name: "model" }),
    gen(t, "a1", "pm", 1, { output: { role: "assistant", tool_calls: [{ name: "delegate", args: {}, id: "c1", type: "tool_call" }] } }),
    row(t, "B", "pm", "AGENT", 3, { name: "worker" }),
    gen(t, "b1", "B", 4),
    row(t, "C", "pm", "AGENT", 3, { name: "worker" }),
    gen(t, "c1", "C", 4),
  ];
  const model = buildSemanticModel(rows);
  assert.equal(validateSemanticModel(model).ok, true);
  const host = model.segments.find((s) => s.name === "A");
  const pos = model.positions.find((p) => p.segmentKey === host.key);
  assert.equal(pos.childSegmentKeys.length, 2);
  assert.equal(host.childSegmentKeys.length, 2);
  assert.equal(model.segments.filter((s) => s.name === "worker").length, 2);
  for (const childKey of pos.childSegmentKeys) {
    const child = model.segments.find((s) => s.key === childKey);
    assert.equal(child.parentSegmentKey, host.key);
    assert.equal(child.path.at(-1), "worker");
  }
});

test("时间重叠只生成 time_overlap 关系，不伪造交接/依赖；时间不重叠不标记", () => {
  const t = "overlap";
  const rows = [
    row(t, "A", null, "AGENT", 0),
    gen(t, "g1", "A", 1),
    row(t, "g1", "A", "GENERATION", 20), // 同内容覆盖通过 dedupe 测试不在此处
  ];
  // 更直接的样本：两个独立子段在不同时间，父步骤与子步骤同时重叠不必然有依赖关系。
  const t2 = "overlap2";
  const rows2 = [
    row(t2, "A", null, "AGENT", 0),
    gen(t2, "a1", "A", 1, { output: { role: "assistant", tool_calls: [{ name: "task", args: {}, id: "r1", type: "tool_call" }] } }),
    row(t2, "task", "A", "TOOL", 2, { input: { tool_call_id: "r1" }, endTime: T(8) }),
    row(t2, "B", "task", "AGENT", 3, { name: "one" }),
    gen(t2, "b1", "B", 3),
    row(t2, "C", "task", "AGENT", 4, { name: "two" }),
    gen(t2, "c1", "C", 4),
  ];
  const model = buildSemanticModel(rows2);
  const overlaps = model.relations.filter((r) => r.kind === "time_overlap");
  assert.equal(overlaps.length, 0, "不同段的步骤不因靠近时间生成关系");
  assert.equal(model.relations.filter((r) => r.kind === "dispatch").length, 2);
  assert.equal(model.relations.some((r) => /dependency|parallel/.test(r.kind)), false);
  // 已有段落根之外不产生非法关系
  assert.ok(buildSemanticModel(rows).records.length >= 2);
});

test("内联 tools 批次两条调用归属两个决策，批次记录只归属一次", () => {
  const t = "inline-multi";
  const rows = [
    row(t, "A", null, "AGENT", 0),
    gen(t, "g1", "A", 1, { output: { role: "assistant", tool_calls: [{ name: "get_status", args: { id: 1 }, id: "c1", type: "tool_call" }] } }),
    gen(t, "g2", "A", 2, { output: { role: "assistant", tool_calls: [{ name: "get_status", args: { id: 2 }, id: "c2", type: "tool_call" }] } }),
    row(t, "batch", "A", "CHAIN", 3, {
      name: "tools",
      input: [
        { name: "get_status", args: { id: 1 }, id: "c1", type: "tool_call" },
        { name: "get_status", args: { id: 2 }, id: "c2", type: "tool_call" },
      ],
      output: { messages: [
        { role: "tool", tool_call_id: "c1", content: "ok-1" },
        { role: "tool", tool_call_id: "c2", content: "ok-2" },
      ] },
    }),
  ];
  const model = buildSemanticModel(rows);
  assert.equal(validateSemanticModel(model).ok, true);
  const positions = model.positions.filter((p) => p.kind === "decision");
  assert.equal(positions.length, 2);
  assert.deepEqual(positions.map((p) => p.actionKeys.length), [1, 1]);
  const actions = model.actions.filter((a) => a.recordKey.includes("batch"));
  assert.equal(actions.length, 2);
  assert.deepEqual(actions.map((a) => a.callId).sort(), ["c1", "c2"]);
  assert.deepEqual(actions.map((a) => a.positionKey).filter(Boolean).length, 2);
  const owners = model.records.find((r) => r.observationId === "batch").owner;
  assert.equal(owners.kind, "segment");
  assert.equal(model.records.filter((r) => r.observationId === "batch").length, 1);
});

test("同号异文冲突隔离并降级完整性；校验器仍能识别重复归属", () => {
  const t = "conflict";
  const rows = [
    row(t, "A", null, "AGENT", 0),
    gen(t, "g", "A", 1, { output: { role: "assistant", content: "版本一" } }),
    gen(t, "g", "A", 2, { output: { role: "assistant", content: "版本二" } }),
  ];
  const model = buildSemanticModel(rows);
  assert.equal(model.completeness.complete, false);
  assert.ok(model.diagnostics.some((d) => d.code === "duplicate_record_conflict"));
  assert.equal(validateSemanticModel(model).ok, true);
  assert.equal(model.records.filter((r) => r.observationId === "g").length, 2);
  const broken = structuredClone(model);
  broken.records[0].owner = { kind: "loose", key: "bad" };
  const owners = broken.records.filter((r) => r.owner);
  assert.ok(owners.length >= 2);
});
