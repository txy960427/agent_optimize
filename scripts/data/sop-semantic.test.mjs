// A4 SOP三规则的失败测试（先红后绿）：
// 规则1 跨agent模型关联：父步骤D1候选不混入子agent模型，给出跳转线索。
// 规则2 无模型决策步骤：短路D1，直接H4（工具/流程执行）。
// 规则3 H4证据限定：只取当前步骤的动作记录，不倒全trace工具。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../web/node_modules/vite/dist/node/index.js";
import { deriveSemanticTree } from "../../server/derive-semantic-tree.mjs";
import {
  nestedSubagentA, agentWithWorkflow, pureWorkflow, singleAgent, asObservations,
} from "./semantic-fixtures.mjs";

const server = await createServer({
  root: new URL("../../web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
  configFile: false,
  server: { middlewareMode: true },
  appType: "custom",
});

// 夹具trace → RealTrace形态（semanticTree + 旧mapping兼容字段）
function fixtureTrace(rows) {
  const observations = asObservations(rows);
  const tree = deriveSemanticTree(observations);
  const agents = [];
  (function walk(n) {
    if (!n) return;
    if (n.kind === "agent") agents.push(n);
    for (const s of n.steps ?? []) walk(s);
    for (const a of n.actions ?? []) walk(a.child);
    for (const c of n.children ?? []) walk(c);
    for (const x of n.sections ?? []) walk(x);
  })(tree);
  const steps = agents.flatMap((a) => a.steps);
  const loops = steps.map((s) => ({
    id: "mapped-loop:" + (s.containerId ?? s.decisionId), index: s.index,
    title: "模型决策 " + s.index, anchorId: s.containerId ?? s.decisionId,
    owner: "host-agent", modelIds: s.modelIds,
    phaseRecords: { 2: s.phases?.[2] ?? [], 3: s.phases?.[3] ?? [], 4: s.phases?.[4] ?? [], 5: s.phases?.[5] ?? [] },
  }));
  return {
    id: tree.traceId, observations, semanticTree: tree, loops,
    mapping: { requestIds: tree.boundaryIn.recordIds, deliveryIds: tree.boundaryOut.recordIds, containerIds: [], unclassifiedIds: [], version: "semantic-v2", confirmed: false, warnings: [] },
  };
}

try {
  const { stepsFor, associatedModels, stepToolEvidence, decisionRoute } =
    await server.ssrLoadModule("/src/domain/practice.ts");
  const { newInvestigation } = await server.ssrLoadModule("/src/domain/data.ts");

  test("规则1：父派发步骤的D1候选只含本段模型，子agent决策给跳转线索", () => {
    const trace = fixtureTrace(nestedSubagentA());
    const inv = newInvestigation(trace.id, [], "", "");
    const models = associatedModels(trace, inv);
    assert.deepEqual(models.map((m) => m.model.id), ["p1-g"], "子agent的GENERATION不混入父步骤候选");
    const steps = stepsFor(trace, inv);
    const dispatchStep = steps.find((s) => s.loop.index === 1);
    assert(dispatchStep.childSegments?.length, "派发步骤应携带子运行跳转线索");
    const link = dispatchStep.childSegments[0];
    assert.equal(link.name, "planning-subagent");
    assert.equal(link.decisionId, "k1-g", "跳转线索指向子agent首个决策调用");
    assert.equal(link.kind, "agent");
  });

  test("规则1：同agent后续调用接收本步动作反馈 → 可作为D1候选（own=false）", () => {
    const rows = singleAgent();
    // 步骤2的决策输入收到步骤1动作 c1 的 tool 反馈（真实LangGraph续轮形态）
    rows.find((r) => r.id === "s2-g").input = {
      messages: [
        { role: "user", content: "任务" },
        { role: "tool", tool_call_id: "c1", content: "内容A" },
      ],
    };
    const trace = fixtureTrace(rows);
    const inv = newInvestigation(trace.id, [], "", "");
    const models = associatedModels(trace, inv);
    assert.deepEqual(
      models.map((m) => [m.model.id, m.own, m.step]),
      [["s1-g", true, 1], ["s2-g", false, 2]],
      "本步调用 + 接收本步动作反馈的同agent后续调用",
    );
    // 步骤2自身视角：只含自己的调用，不回看步骤1
    inv.loop = 2;
    assert.deepEqual(
      associatedModels(trace, inv).map((m) => [m.model.id, m.own]),
      [["s2-g", true]],
    );
  });

  test("规则2：workflow流程步骤无决策模型 → 短路D1直接H4", () => {
    const trace = fixtureTrace(agentWithWorkflow());
    const inv = newInvestigation(trace.id, [], "", "");
    // workflow 段的流程步骤通过 semanticTree 定位（flow-step 无 phases）
    const wf = trace.semanticTree.sections[0].steps[0].actions[0].child;
    assert.equal(wf.kind, "workflow");
    const route = decisionRoute(trace, inv, { kind: "flow-step", segment: wf, step: wf.steps[0] });
    assert.equal(route.skipD1, true);
    assert.equal(route.entry, "H4");
    assert(route.reason.includes("流程"), "短路原因说明这是代码流程执行");
  });

  test("规则2：agent步骤有决策模型 → 正常走D1", () => {
    const trace = fixtureTrace(nestedSubagentA());
    const inv = newInvestigation(trace.id, [], "", "");
    const steps = stepsFor(trace, inv);
    const route = decisionRoute(trace, inv, { kind: "step", step: steps[0] });
    assert.equal(route.skipD1, false);
    assert.equal(route.entry, "D1");
  });

  test("规则3：H4工具证据只含当前步骤动作，不含其他步骤的工具", () => {
    const trace = fixtureTrace(nestedSubagentA());
    const inv = newInvestigation(trace.id, [], "", "");
    inv.loop = 1;
    const evidence = stepToolEvidence(trace, inv);
    const ids = evidence.map((o) => o.id);
    assert(ids.includes("p1-tool"), "当前步骤的task派发动作在证据内");
    assert(!ids.includes("k1-tool"), "子agent的工具不属于父步骤证据");
    assert(!ids.includes("p2-tool") || !trace.observations.some((o) => o.id === "p2-tool"), "其他步骤工具不混入");
    // 步骤2（最终回复，无动作）证据为空
    inv.loop = 2;
    assert.deepEqual(stepToolEvidence(trace, inv).map((o) => o.id), []);
  });

  const { contrastCandidates } = await server.ssrLoadModule("/src/domain/practice.ts");
  test("C 跨trace关联线索：同Session其他运行按时间排列，可加入对照", () => {
    const trace = fixtureTrace(nestedSubagentA());
    trace.sessionId = "s-nestA";
    trace.related = [
      { id: "later-run", sessionId: "s-nestA", startTime: "2026-11-20T03:00:00.000Z", input: "后续运行", errorCount: 0 },
      { id: "earlier-run", sessionId: "s-nestA", startTime: "2026-11-20T01:00:00.000Z", input: "先前运行", errorCount: 1 },
    ];
    const inv = newInvestigation(trace.id, [], "", "");
    const candidates = contrastCandidates(trace, inv);
    assert.deepEqual(candidates.map((c) => c.id), ["earlier-run", "later-run"], "按时间升序");
    assert(candidates.every((c) => c.id !== trace.id), "不含自身");
    // 已在对照中的不重复推荐
    inv.contrastIds = ["earlier-run"];
    assert.deepEqual(contrastCandidates(trace, inv).map((c) => c.id), ["later-run"]);
  });

  test("规则3：纯workflow trace的流程步骤证据=该节点及其子记录中的工具/检索", () => {
    const trace = fixtureTrace(pureWorkflow());
    const inv = newInvestigation(trace.id, [], "", "");
    const wf = trace.semanticTree.sections[0];
    const evidence = stepToolEvidence(trace, inv, { segment: wf, step: wf.steps[0] });
    assert(evidence.some((o) => o.id === "w1"), "检索节点本体在证据内");
    assert(!evidence.some((o) => o.id === "w3"), "其他流程节点不混入");
  });
} finally {
  await server.close();
}
