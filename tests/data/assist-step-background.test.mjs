import assert from "node:assert/strict";
import test from "node:test";
import {
  formatStepBackgroundJson,
  summarizeStepBackground,
  withStepBackground,
} from "@agent-optimize/shared/assist-step-background.mjs";
import { buildHistoryPrompt } from "@agent-optimize/shared/assist-history.mjs";
import { buildAssemblyPrompt } from "@agent-optimize/shared/assist-assembly.mjs";
import { buildSelectionPrompt } from "@agent-optimize/shared/assist-selection.mjs";
import { buildExecutionPrompt } from "@agent-optimize/shared/assist-execution.mjs";
import { buildDecisionPrompt } from "@agent-optimize/shared/assist-decision.mjs";
import { buildEnvironmentPrompt } from "@agent-optimize/shared/assist-environment.mjs";
import { buildGatePrompt } from "@agent-optimize/shared/assist-gate.mjs";

const inputBreakdown = {
  task: { text: "请帮我改配置并保存", empty: false, sourcePath: "input.task" },
  priorSteps: [{ title: "上一步" }],
  earlierTurns: [],
};

const stepOutput = {
  empty: false,
  text: "好的，正在保存",
  decisions: [{ name: "save_config", argsText: '{"id":1}' }],
};

test("summarizeStepBackground 抽出本轮任务与本步输出", () => {
  const background = summarizeStepBackground({ inputBreakdown, stepOutput });
  assert.equal(background.task?.text, "请帮我改配置并保存");
  assert.equal(background.stepOutput.text, "好的，正在保存");
  assert.equal(background.stepOutput.decisions[0]?.name, "save_config");
  assert.equal(background.priorStepCount, 1);
  assert.equal(background.earlierTurnCount, 0);
});

test("withStepBackground 挂到材料包且可 JSON 化", () => {
  const materials = withStepBackground({ history: [] }, summarizeStepBackground({ inputBreakdown, stepOutput }));
  assert.ok(materials.stepBackground?.task?.text);
  assert.match(formatStepBackgroundJson(materials.stepBackground), /请帮我改配置并保存/);
});

test("H1–H4/D2/E1 默认 user 模板一致含本步背景；D1 不含", () => {
  const builders = [
    ["H1", buildHistoryPrompt],
    ["H2", buildAssemblyPrompt],
    ["H3", buildSelectionPrompt],
    ["H4", buildExecutionPrompt],
    ["D2", buildDecisionPrompt],
    ["E1", buildEnvironmentPrompt],
  ];
  for (const [nodeId, build] of builders) {
    const prompt = build({
      issueBrief: "应完成配置保存",
      materials: {},
      inputBreakdown,
      stepOutput,
    });
    assert.match(prompt.user, /## 本步背景（通用只读）/, `${nodeId} 缺本步背景段`);
    assert.match(prompt.user, /请帮我改配置并保存/, `${nodeId} 未带入本轮任务`);
    assert.match(prompt.user, /save_config/, `${nodeId} 未带入本步调用`);
    assert.doesNotMatch(prompt.user, /\{\{stepBackgroundJson\}\}/, `${nodeId} 未填充占位符`);
    assert.match(prompt.system, /本步背景（通用只读）/, `${nodeId} system 未提示本步背景`);
  }

  const gate = buildGatePrompt({
    issueBrief: "应完成配置保存",
    materials: {},
    breakdown: inputBreakdown,
    stepOutput,
  });
  assert.doesNotMatch(gate.user, /## 本步背景（通用只读）/);
});
