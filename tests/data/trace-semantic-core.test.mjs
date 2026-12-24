// 通用语义解析核心（v2）：多根、多子段、包装层、OTel、工作流与未确定归属。
// TDD 红灯：模块尚不存在，先固定验收期望。
import test from "node:test";
import assert from "node:assert/strict";

const T = (s) => `2026-12-24T02:00:${String(s).padStart(2, "0")}.000Z`;
const row = (traceId, id, parentObservationId, type, at, extra = {}) => ({
  traceId,
  id,
  parentObservationId,
  type,
  name: id,
  isRootObservation: !parentObservationId,
  startTime: T(at),
  endTime: T(at + 1),
  level: "DEFAULT",
  metadata: {},
  ...extra,
});
const gen = (traceId, id, parent, at, extra = {}) =>
  row(traceId, id, parent, "GENERATION", at, extra);
const tool = (traceId, id, parent, at, callId, extra = {}) =>
  row(traceId, id, parent, "TOOL", at, {
    input: { tool_call_id: callId, args: { q: id } },
    output: { tool_call_id: callId, content: `result-${id}` },
    ...extra,
  });
const otlp = (traceId, id, parent, at, op, extra = {}) =>
  row(traceId, id, parent, "SPAN", at, {
    metadata: { "gen_ai.operation.name": op },
    ...extra,
  });

async function load() {
  const { buildSemanticModel } = await import("../../services/api/trace-semantic/index.mjs");
  const { recordKeyOf } = await import("../../packages/shared/trace-semantic.mjs");
  return { buildSemanticModel, recordKeyOf };
}

test("派发动作下两个同名子智能体：全部保留、父步只含自己的模型、子段各自有步骤", async () => {
  const { buildSemanticModel, recordKeyOf } = await load();
  const t = "dispatch-two";
  const rows = [
    row(t, "A", null, "AGENT", 0),
    gen(t, "a1", "A", 1, { output: { role: "assistant", tool_calls: [{ name: "task", args: {}, id: "call-A", type: "tool_call" }] } }),
    row(t, "task", "A", "TOOL", 2, { input: { tool_call_id: "call-A" }, output: { tool_call_id: "call-A", content: "ok" } }),
    row(t, "B", "task", "AGENT", 3, { name: "worker" }),
    gen(t, "b1", "B", 4, { name: "ChatOpenAI" }),
    row(t, "C", "task", "AGENT", 3, { name: "worker" }),
    gen(t, "c1", "C", 4, { name: "ChatOpenAI" }),
  ];
  const model = buildSemanticModel(rows);
  const A = model.segments.find((s) => s.anchorKey === recordKeyOf(t, "A"));
  const B = model.segments.find((s) => s.anchorKey === recordKeyOf(t, "B"));
  const C = model.segments.find((s) => s.anchorKey === recordKeyOf(t, "C"));
  assert.ok(A && B && C, "父段与两个同名子段都必须存在");
  assert.equal(A.childSegmentKeys.length, 2, "子段都挂到父段派发动作下");
  const action = model.actions.find((a) => a.recordKey === recordKeyOf(t, "task"));
  assert.ok(action);
  assert.deepEqual([...action.childSegmentKeys].sort(), [B.key, C.key].sort());
  assert.equal(model.positions.filter((p) => p.segmentKey === A.key).length, 1);
  assert.deepEqual(
    model.positions.filter((p) => p.segmentKey === A.key).flatMap((p) => p.modelKeys),
    [recordKeyOf(t, "a1")],
  );
  assert.equal(model.counts.steps, 3);
  assert.equal(model.counts.models, 3);
});

test("两个无父智能体都成为顶层段，不吞第二个根", async () => {
  const { buildSemanticModel, recordKeyOf } = await load();
  const t = "multi-root";
  const rows = [
    row(t, "A", null, "AGENT", 0),
    gen(t, "a1", "A", 1),
    row(t, "B", null, "AGENT", 2),
    gen(t, "b1", "B", 3),
  ];
  const model = buildSemanticModel(rows);
  assert.equal(model.segments.length, 2);
  assert.deepEqual(model.segments.map((s) => s.anchorKey).sort(), [recordKeyOf(t, "A"), recordKeyOf(t, "B")].sort());
  assert.equal(model.roots.length, 2);
});

test("普通包装层下显式智能体仍被识别；OTel 对话跨度计入模型", async () => {
  const { buildSemanticModel, recordKeyOf } = await load();
  const t = "wrapped-otlp";
  const rows = [
    row(t, "root", null, "SPAN", 0),
    row(t, "wrap", "root", "CHAIN", 1),
    otlp(t, "ag", "wrap", 2, "invoke_agent", { name: "researcher" }),
    otlp(t, "chat", "ag", 3, "chat", { name: "ChatModel" }),
  ];
  const model = buildSemanticModel(rows);
  const ag = model.segments.find((s) => s.anchorKey === recordKeyOf(t, "ag"));
  assert.ok(ag, "普通包装下的显式智能体不能消失");
  assert.equal(ag.kind, "agent");
  const pos = model.positions.find((p) => p.segmentKey === ag.key);
  assert.deepEqual(pos.modelKeys, [recordKeyOf(t, "chat")]);
  assert.equal(model.counts.models, 1);
});

test("智能体内嵌 workflow，workflow 直接挂对话时保留可读位置且不补造智能体决策", async () => {
  const { buildSemanticModel, recordKeyOf } = await load();
  const t = "wf-direct";
  const rows = [
    row(t, "A", null, "AGENT", 0),
    gen(t, "a1", "A", 1, { output: { role: "assistant", tool_calls: [{ name: "run", args: {}, id: "call-wf", type: "tool_call" }] } }),
    row(t, "run", "A", "TOOL", 2, { input: { tool_call_id: "call-wf" } }),
    row(t, "wf", "run", "workflow", 3, { metadata: { "gen_ai.operation.name": "invoke_workflow" }, name: "review-flow" }),
    gen(t, "wg", "wf", 4, { name: "ChatOpenAI" }),
  ];
  const model = buildSemanticModel(rows);
  const wf = model.segments.find((s) => s.anchorKey === recordKeyOf(t, "wf"));
  assert.ok(wf);
  assert.equal(wf.kind, "workflow");
  const pos = model.positions.find((p) => p.segmentKey === wf.key);
  assert.ok(pos, "workflow 直接对话必须形成可读位置");
  assert.equal(pos.kind, "flow-step");
  assert.equal(model.counts.agentSteps, 1);
});

test("无调用号工具不默认按时间归到最近决策，保留待确认诊断", async () => {
  const { buildSemanticModel, recordKeyOf } = await load();
  const t = "ambiguous-tool";
  const rows = [
    row(t, "A", null, "AGENT", 0),
    gen(t, "g1", "A", 1),
    gen(t, "g2", "A", 2),
    row(t, "orphan-tool", "A", "TOOL", 4, { input: { args: {} }, output: { content: "x" } }),
  ];
  const model = buildSemanticModel(rows);
  const A = model.segments.find((s) => s.anchorKey === recordKeyOf(t, "A"));
  const positions = model.positions.filter((p) => p.segmentKey === A.key);
  assert.equal(positions.length, 2);
  assert.equal(positions.flatMap((p) => p.actionKeys).length, 0, "不能凭时间强行绑定动作");
  assert.ok(model.actions.some((a) => a.recordKey === recordKeyOf(t, "orphan-tool") && !a.positionKey));
  assert.ok(model.diagnostics.some((d) => d.code === "action_owner_ambiguous"));
});

test("损坏父子关系不导致死循环，所有有效记录仍有唯一归属", async () => {
  const { buildSemanticModel, recordKeyOf } = await load();
  const t = "broken";
  const rows = [
    row(t, "cycle-a", "cycle-b", "AGENT", 0),
    row(t, "cycle-b", "cycle-a", "AGENT", 1),
    row(t, "orphan", "ghost-parent", "GENERATION", 2),
    row(t, "ok", null, "AGENT", 3),
    gen(t, "ok-g", "ok", 4),
  ];
  const model = buildSemanticModel(rows);
  assert.ok(model.diagnostics.filter((d) => d.code === "parent_cycle").length >= 2);
  assert.ok(model.diagnostics.some((d) => d.code === "missing_parent"));
  assert.equal(model.segments.some((s) => s.anchorKey === recordKeyOf(t, "ok")), true);
  const owners = model.records.filter((r) => r.owner).map((r) => r.owner);
  assert.equal(owners.length, model.records.length, "每条记录都有归宿");
  for (const record of model.records) assert.ok(record.owner && record.owner.key, `${record.observationId} owner 缺失`);
});
