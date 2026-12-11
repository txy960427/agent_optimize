import test from "node:test";
import assert from "node:assert/strict";
import {
  buildContextVars,
  buildSessionNeighborsJson,
  buildTraceStepsJson,
  formatCascadePriorJson,
  formatSessionNeighborsBrief,
  formatTraceStepsBrief,
  parseAssistVerdict,
} from '@agent-optimize/shared/assist-verdict.mjs';

test("parseAssistVerdict 兼容 gate/assembly，忽略 evidence", () => {
  const fromGate = parseAssistVerdict({
    gate: "yes",
    reason: "ok",
    evidence: [{ part: "tools", ref: "x", point: "y" }],
  });
  assert.equal(fromGate.ok, true);
  assert.equal(fromGate.value.decision, "yes");
  assert.equal("evidence" in fromGate.value, false);

  const fromAssembly = parseAssistVerdict({ assembly: "no", reason: "缺块" });
  assert.equal(fromAssembly.ok, true);
  assert.equal(fromAssembly.value.decision, "no");
});

test("H3 要求 selectionFault", () => {
  const bad = parseAssistVerdict(
    { decision: "no", reason: "错" },
    { requireSelectionFault: true },
  );
  assert.equal(bad.ok, false);
  const ok = parseAssistVerdict(
    { decision: "no", reason: "错", selectionFault: "tool" },
    { nodeId: "H3", requireSelectionFault: true },
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.value.selectionFault, "tool");
});

test("traceSteps / neighbors / cascadePrior 组包", () => {
  const steps = buildTraceStepsJson(
    [
      { index: 1, title: "一步", owner: "a" },
      { index: 2, title: "二步", owner: "b" },
    ],
    2,
  );
  assert.equal(steps[1].isCurrent, true);
  assert.equal(steps[0].label, "一步");

  const neighbors = buildSessionNeighborsJson(
    [
      { id: "t1", time: "2024-01-01", stepCount: 1 },
      { id: "t2", time: "2024-01-02", stepCount: 2 },
      { id: "t3", time: "2024-01-03", stepCount: 3 },
      { id: "t4", time: "2024-01-04", stepCount: 4 },
      { id: "t5", time: "2024-01-05", stepCount: 5 },
    ],
    "t3",
    { before: 2, after: 2 },
  );
  assert.deepEqual(
    neighbors.map((item) => item.traceId),
    ["t1", "t2", "t4", "t5"],
  );
  assert.equal(neighbors[0].relative, "before");
  assert.equal(neighbors[3].relative, "after");
  assert.equal("request" in neighbors[0], false);

  const prior = formatCascadePriorJson([
    { nodeId: "D1", label: "模型输入", decision: "yes", reason: "x".repeat(500) },
  ]);
  assert.equal(prior[0].reason.length, 400);
});

test("情境步骤/邻 Trace 压成一行，不塞 JSON 数组", () => {
  const steps = buildTraceStepsJson(
    [
      { index: 1, title: "一步", owner: "a" },
      { index: 2, title: "二步", owner: "b" },
    ],
    2,
  );
  assert.match(formatTraceStepsBrief(steps, 2, 2), /当前第 2\/2 步 · 二步/);
  assert.match(
    formatSessionNeighborsBrief([
      { traceId: "t1", relative: "before", stepCount: 1 },
      { traceId: "t2", relative: "after", stepCount: 2 },
    ]),
    /同 Session 另有 2 条 Trace/,
  );
  assert.doesNotMatch(
    formatSessionNeighborsBrief([{ traceId: "t1", relative: "before", stepCount: 1 }]),
    /t1/,
  );
  const vars = buildContextVars({
    stepIndex: 2,
    stepCount: 2,
    traceStepsJson: steps,
    sessionNeighborsJson: [{ traceId: "t9", relative: "after", stepCount: 1 }],
  });
  assert.match(vars.traceStepsJson, /当前第 2\/2 步/);
  assert.match(vars.sessionNeighborsJson, /同 Session 另有 1 条/);
  assert.equal(vars.traceStepsJson.includes("["), false);
});

test("步骤一览读取 stepsFor 的 loop 结构，不丢步骤名与 Agent", () => {
  const steps = buildTraceStepsJson([
    { loop: { index: 3, title: "查询配置", owner: "配置助手" } },
    { loop: { index: 4, title: "保存配置", owner: "执行助手" } },
  ], 4);
  assert.deepEqual(steps, [
    { index: 3, label: "查询配置", agentName: "配置助手", isCurrent: false },
    { index: 4, label: "保存配置", agentName: "执行助手", isCurrent: true },
  ]);
});
