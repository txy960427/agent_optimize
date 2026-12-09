import test from "node:test";
import assert from "node:assert/strict";
import * as services from "../../services/api/assist-locate.mjs";
import { defaultAssistSettings } from "@agent-optimize/shared/assist-settings.mjs";
import { ASSIST_CAPABILITIES } from "@agent-optimize/shared/assist-settings.mjs";
const nodeCalls = [
  ["D1", "judgeGateInput"],
  ["H1", "judgeHistoryInput"],
  ["H2", "judgeAssemblyInput"],
  ["H3", "judgeSelectionInput"],
  ["H4", "judgeExecutionInput"],
  ["E1", "judgeEnvironmentInput"],
  ["D2", "judgeDecisionInput"],
  ["locate-trace", "locateSessionTrace"],
  ["locate-step", "locateTraceStep"],
];
for (const [id, fn] of nodeCalls)
  test(`${id}：统一配置覆盖浏览器旧稿，System与User实参一致并记录来源`, async () => {
    const settings = defaultAssistSettings({
      mode: "mock",
      model: "configured-model",
    });
    settings.nodes[id].intro += id.startsWith("locate-")
      ? "\nSYSTEM_SENTINEL {{issue}}"
      : "\nSYSTEM_SENTINEL {{issueBrief}}";
    settings.common.evidenceRules = "COMMON_SENTINEL";
    if (id === "H2")
      settings.nodes.H2.assemblySpecText = "SPECIFICATION_SENTINEL";
    const config = {
      assist: {
        configured: true,
        mode: "mock",
        model: "configured-model",
        referenceMode: "off",
        settings,
        configRevision: "revision-a",
      },
    };
    let captured;
    const result = await services[fn]({
      config,
      sessionId: "s1",
      traceId: "t1",
      issue: "ISSUE_SENTINEL",
      issueBrief: "ISSUE_SENTINEL",
      stepIndex: 1,
      materials: {},
      traces: [{ id: "t1", input: "x", output: "y" }],
      steps: [{ index: 1, positionKey: "step-1", name: "test" }],
      system: "LEGACY_OVERRIDE",
      userTemplate: "LEGACY_USER",
      chat: async (_config, prompt) => {
        captured = prompt;
        return { mock: true };
      },
    });
    assert.equal(result.ok, true);
    assert.match(captured.system, /SYSTEM_SENTINEL ISSUE_SENTINEL/);
    assert.match(captured.system, /COMMON_SENTINEL/);
    assert.doesNotMatch(captured.system, /LEGACY_OVERRIDE|\{\{/);
    assert.equal(result.prompt.configRevision, "revision-a");
    assert.ok(result.prompt.variables);
    assert.equal(result.prompt.model, "configured-model");
    if (id === "H2") assert.match(captured.user, /SPECIFICATION_SENTINEL/);
  });

for (const [id, fn] of nodeCalls)
  test(`${id}：所有对外声明的变量都能在真实调用中取得值`, async () => {
    const settings = defaultAssistSettings({ mode: "mock", model: "model" });
    const definition = ASSIST_CAPABILITIES.find((c) => c.id === id);
    settings.nodes[id].userTemplate = definition.variables
      .map((name) => `${name}: {{${name}}}`)
      .join("\n");
    const result = await services[fn]({
      config: {
        assist: {
          configured: true,
          mode: "mock",
          model: "model",
          referenceMode: "off",
          settings,
        },
      },
      sessionId: "s1",
      traceId: "t1",
      issue: "x",
      issueBrief: "x",
      materials: {},
      traces: [{ id: "t1", input: "x", output: "y" }],
      steps: [{ index: 1, positionKey: "step-1" }],
      chat: async () => ({ mock: true }),
    });
    assert.equal(result.ok, true);
  });

test("摘要策略：增大步骤摘要长度确实保留尾部证据，并标注截断范围", async () => {
  const settings = defaultAssistSettings({ mode: "mock", model: "model" });
  settings.common.stepSummaryLimit = 500;
  let captured;
  const base = {
    config: {
      assist: {
        configured: true,
        mode: "mock",
        model: "model",
        referenceMode: "off",
        settings,
      },
    },
    traceId: "t1",
    issue: "x",
    steps: [
      {
        index: 1,
        positionKey: "s1",
        textPreview: "长".repeat(350) + "TAIL_SENTINEL",
      },
    ],
    chat: async (_c, p) => {
      captured = p;
      return { mock: true };
    },
  };
  await services.locateTraceStep(base);
  assert.match(captured.user, /TAIL_SENTINEL/);
  settings.common.stepSummaryLimit = 20;
  await services.locateTraceStep(base);
  const rows = JSON.parse(captured.variables.steps_summary_json);
  assert.equal(rows[0].coverage, "summary");
  assert.equal(rows[0].truncation.textPreview, true);
});
