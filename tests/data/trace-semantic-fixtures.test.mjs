// 兼容基线：新引擎在既有全部语义夹具上与旧语义树的智能体/流程步骤数一致，且结构校验通过。
import test from "node:test";
import assert from "node:assert/strict";
import { deriveSemanticTree } from "../../services/api/derive-semantic-tree.mjs";
import { buildSemanticModel } from "../../services/api/trace-semantic/index.mjs";
import { validateSemanticModel } from "../../packages/shared/trace-semantic.mjs";
import * as fixtures from "./semantic-fixtures.mjs";

const collect = (node, kind, out = []) => {
  if (!node) return out;
  if (node.kind === kind) out.push(node);
  for (const section of node.sections ?? []) collect(section, kind, out);
  for (const step of node.steps ?? []) collect(step, kind, out);
  for (const action of node.actions ?? []) {
    collect(action.child, kind, out);
    for (const child of action.children ?? []) collect(child, kind, out);
  }
  collect(node.child, kind, out);
  for (const child of node.children ?? []) collect(child, kind, out);
  return out;
};

const cases = Object.entries(fixtures).filter(([name, fn]) => typeof fn === "function" && name !== "asObservations");

test("全部既有语义夹具：步骤/流程节点数与旧引擎一致且记录归属守恒", () => {
  assert.ok(cases.length >= 10);
  for (const [name, make] of cases) {
    const rows = fixtures.asObservations(make());
    const oldTree = deriveSemanticTree(rows);
    const model = buildSemanticModel(rows);
    const oldAgentSteps = collect(oldTree, "agent").reduce((n, seg) => n + seg.steps.length, 0);
    const oldFlowSteps = collect(oldTree, "workflow").reduce((n, seg) => n + seg.steps.length, 0);
    assert.equal(model.counts.agentSteps, oldAgentSteps, `${name}: agent 步骤数漂移`);
    assert.equal(model.counts.flowSteps, oldFlowSteps, `${name}: workflow 节点数漂移`);
    const check = validateSemanticModel(model);
    assert.equal(check.ok, true, `${name}: ${check.errors.join("；")}`);
    assert.equal(model.records.length, rows.length, `${name}: 记录数变化`);
    assert.equal(model.diagnostics.length, 0, `${name}: 不应出现异常诊断 ${model.diagnostics.map((d) => d.code)}`);
  }
});

test("现有 handoff 夹具生成 inferred 交接关系并保留交接提示，不当作已确认协议", () => {
  const rows = fixtures.asObservations(fixtures.handoff());
  const model = buildSemanticModel(rows);
  const handoff = model.relations.filter((r) => r.kind === "handoff");
  assert.equal(handoff.length, 1);
  assert.equal(handoff[0].certainty, "inferred");
  assert.equal(handoff[0].rule, "tool-name-handoff");
  const first = model.segments.find((s) => s.name === "triage-agent");
  assert.equal(first.handoffTo, "booking-agent");
});

test("inline tools 批次按调用号归属，不把批次当独立模型决策", () => {
  const rows = fixtures.asObservations(fixtures.singleAgent());
  const model = buildSemanticModel(rows);
  const position = model.positions.find((p) => p.kind === "decision" && p.actionKeys.length);
  assert.ok(position);
  const action = model.actions.find((a) => a.key === position.actionKeys[0]);
  assert.equal(action.callId, "c1");
  assert.equal(action.rule, "call-id");
  assert.equal(action.certainty, "confirmed");
});
