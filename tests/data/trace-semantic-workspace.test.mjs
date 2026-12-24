// 新版语义模型 → 阅读投影/步骤索引：多子段、多根、OTel 模型与 worklow 位置。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
import { buildSemanticModel } from "../../services/api/trace-semantic/index.mjs";
import { semanticTreeFromModel, validateSemanticModel } from "../../packages/shared/trace-semantic.mjs";
import { projectTrace } from "../../packages/shared/trace-workspace.mjs";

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
function traceWithModel(traceId, rows, model) {
  return {
    id: traceId,
    sessionId: "s",
    name: "host-agent",
    startTime: T(0),
    duration: 10,
    input: "问题",
    output: "回答",
    observationCount: rows.length,
    loopCount: model.counts.agentSteps,
    generationCount: model.counts.models,
    errorCount: model.counts.errors,
    warningCount: 0,
    caseIds: [],
    sources: ["export"],
    rawInput: "问题",
    rawOutput: "回答",
    observations: rows,
    loops: [],
    requestId: "",
    deliveryId: "",
    mapping: { requestIds: [], deliveryIds: [], containerIds: [], unclassifiedIds: [], version: "test", confirmed: false, warnings: [] },
    semanticTree: null,
    semanticModel: model,
    source: { version: "1", fingerprint: "fp", platform: "test", observationCount: rows.length, origins: [] },
    related: [],
    caseReferences: [],
  };
}

test("v2 模型校验通过，转阅读树保留派发动作下多个同名子段", () => {
  const t = "proj-dispatch";
  const rows = [
    row(t, "A", null, "AGENT", 0, { name: "host-agent" }),
    row(t, "a1", "A", "GENERATION", 1, { output: { role: "assistant", tool_calls: [{ name: "task", args: {}, id: "c1", type: "tool_call" }] } }),
    row(t, "task", "A", "TOOL", 2, { input: { tool_call_id: "c1" } }),
    row(t, "B", "task", "AGENT", 3, { name: "worker" }),
    row(t, "b1", "B", "GENERATION", 4, { name: "ChatOpenAI" }),
    row(t, "C", "task", "AGENT", 3, { name: "worker" }),
    row(t, "c1", "C", "GENERATION", 4, { name: "ChatOpenAI" }),
  ];
  const model = buildSemanticModel(rows);
  assert.equal(validateSemanticModel(model).ok, true);
  const tree = semanticTreeFromModel(model);
  assert.equal(tree.sections.length, 1);
  const host = tree.sections[0];
  assert.equal(host.kind, "agent");
  assert.equal(host.steps.length, 1);
  const dispatchChildren = host.steps[0].actions[0].children;
  assert.equal(dispatchChildren.length, 2);
  assert.deepEqual(dispatchChildren.map((s) => s.name), ["worker", "worker"]);
  assert.equal(dispatchChildren[0].steps.length, 1);
  assert.equal(tree.mode, "agent");

  const workspace = projectTrace(traceWithModel(t, rows, model));
  assert.equal(workspace.roots.length, 1);
  assert.equal(workspace.positions.size >= 3, true);
  const hostStep = workspace.mainSteps[0];
  assert.equal(hostStep.children.length, 2, "派发子段作为当前步骤下钻入口");
  assert.equal(workspace.modelCount, 3);
});

test("workspaceFor/stepsFor 消费 semanticModel：多根都可读，OTel SPAN 对话仍计模型", async () => {
  const t = "proj-otlp";
  const rows = [
    row(t, "A", null, "SPAN", 0, { name: "invoke_agent supervisor", metadata: { "gen_ai.operation.name": "invoke_agent", "gen_ai.agent.name": "supervisor" } }),
    row(t, "ac", "A", "SPAN", 1, { metadata: { "gen_ai.operation.name": "chat" } }),
    row(t, "B", null, "SPAN", 2, { name: "invoke_agent researcher", metadata: { "gen_ai.operation.name": "invoke_agent", "gen_ai.agent.name": "researcher" } }),
    row(t, "bc", "B", "SPAN", 3, { metadata: { "gen_ai.operation.name": "chat" } }),
  ];
  const model = buildSemanticModel(rows);
  const trace = traceWithModel(t, rows, model);
  const loader = await createServer({
    root: new URL("../../apps/web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
    configFile: false,
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
  });
  try {
    const { workspaceFor } = await loader.ssrLoadModule("/src/domain/workspace.ts");
    const { stepsFor } = await loader.ssrLoadModule("/src/domain/practice.ts");
    const inv = {
      loop: 1,
      stage: 2,
      practice: { pane: "judge", scope: "step", stepChecks: {}, timeline: {}, reviewMode: "manual", rootSubmitted: true, drafts: {}, draftNotes: {} },
    };
    const ws = workspaceFor(trace, inv);
    assert.equal(ws.roots.length, 2);
    assert.equal(ws.modelCount, 2);
    const steps = stepsFor(trace, inv);
    assert.equal(steps.length, 2);
    assert.equal(steps[0].models.length, 1);
  } finally {
    await loader.close();
  }
});
