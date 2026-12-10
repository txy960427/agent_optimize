import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
import { deriveSemanticTree } from "../../services/api/derive-semantic-tree.mjs";
import {
  nestedSubagentA,
  agentWithWorkflow,
  pureWorkflow,
  skillRetryParallel,
  asObservations,
} from "./semantic-fixtures.mjs";
import { projectTrace, classifyInput } from '@agent-optimize/shared/trace-workspace.mjs';

const fixture = (make) => {
  const observations = asObservations(make());
  const tree = deriveSemanticTree(observations);
  return {
    id: tree.traceId,
    name: tree.name,
    startTime: tree.startTime,
    observations,
    semanticTree: tree,
    loops: [],
    mapping: {
      requestIds: [],
      deliveryIds: [],
      unclassifiedIds: [],
      containerIds: [],
      warnings: [],
    },
  };
};
test("工具定义与实际返回分组：条目数不作为对话轮数", () => {
  const input = [
    { role: "system", content: "规则" },
    { role: "user", content: "任务" },
    {
      role: "tool",
      content: { type: "function", function: { name: "lookup" } },
    },
    { role: "tool", tool_call_id: "c1", content: "结果" },
  ];
  const result = classifyInput(input);
  assert.equal(result.rawEntryCount, 4);
  assert.equal(result.groups.definitions.length, 1);
  assert.equal(result.groups.results.length, 1);
  assert.equal(result.groups.conversation.length, 1);
});
test("子运行重复引用保留入口，但不复制执行位置", () => {
  const trace = fixture(nestedSubagentA),
    root = trace.semanticTree.sections[0];
  const child = root.steps[0].actions.find((action) => action.child).child;
  root.steps[1].child = structuredClone(child);
  const view = projectTrace(trace);
  assert.equal(view.segments.length, 2);
  assert.equal(view.mainSteps.length, 2);
  assert.equal(view.mainSteps[0].children[0], view.mainSteps[1].children[0]);
});
test("Skill 是读取线索，Workflow 保留独立流程节点", () => {
  const skill = projectTrace(fixture(skillRetryParallel));
  assert.equal(
    skill.mainSteps[0].skillReads[0].skillId,
    "intelligent-perception",
  );
  const workflow = projectTrace(fixture(agentWithWorkflow));
  assert.equal(workflow.mainSteps[0].children[0].kind, "workflow");
  assert(
    workflow.mainSteps[0].children[0].steps.every(
      (step) => step.kind === "flow-step",
    ),
  );
});

const server = await createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(
    /^\/([A-Z]:)/i,
    "$1",
  ),
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});
try {
  const { newInvestigation, deriveDecision } = await server.ssrLoadModule(
    "/src/domain/data.ts",
  );
  const { associatedModels, stepToolEvidence, keepAnswersBefore } =
    await server.ssrLoadModule("/src/domain/practice.ts");
  test("持久化子步骤位置后，D1 模型和 H4 证据不混入父运行", () => {
    const trace = fixture(nestedSubagentA),
      view = projectTrace(trace),
      child = view.mainSteps[0].children[0].steps[0];
    const inv = newInvestigation(trace.id, [], "", "");
    inv.location = { key: child.key, label: "子步骤", entry: "D1" };
    inv.loop = child.index;
    assert.deepEqual(
      associatedModels(trace, inv).map((item) => item.model.id),
      ["k1-g"],
    );
    assert.deepEqual(
      stepToolEvidence(trace, inv).map((item) => item.id),
      ["k1-tool"],
    );
  });
  test("流程位置直接走 H4，不补造 D1 的三标准答案", () => {
    const trace = fixture(pureWorkflow),
      step = projectTrace(trace).mainSteps[0];
    const inv = newInvestigation(trace.id, [], "", "");
    inv.location = { key: step.key, label: step.title, entry: "H4" };
    assert.deepEqual(associatedModels(trace, inv), []);
    const before = deriveDecision(inv.verdicts, {}, "H4");
    assert.deepEqual(before.path, []);
    assert.equal(before.current, "H4");
    const after = deriveDecision(
      inv.verdicts,
      { H4: "no", H4E: "yes" },
      "H4",
    );
    assert.equal(after.candidate, "tool");
    assert.deepEqual(after.path, [
      { id: "H4", answer: "no" },
      { id: "H4E", answer: "yes" },
    ]);
    assert(
      stepToolEvidence(trace, inv).every((record) =>
        step.ids.includes(record.id),
      ),
    );
    inv.answers = { H4: "no", H4E: "yes" };
    assert.deepEqual(keepAnswersBefore(inv, "H4").answers, {});
  });
} finally {
  await server.close();
}
