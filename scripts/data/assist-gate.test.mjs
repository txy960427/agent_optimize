import test from "node:test";
import assert from "node:assert/strict";
import {
  ASSIST_GATE_PROMPT_KEY,
  DEFAULT_GATE_SYSTEM,
  DEFAULT_GATE_USER_TEMPLATE,
  applyGateAssistToForm,
  buildGatePrompt,
  parseGateResult,
  readGatePromptConfig,
  restoreGatePromptConfig,
  summarizeGateMaterials,
  writeGatePromptConfig,
} from '@agent-optimize/shared/assist-gate.mjs';

const breakdown = {
  task: { label: "本轮任务", text: "打开6498进行阅片", empty: false },
  priorSteps: [
    {
      step: 1,
      title: "前序步骤1",
      agentName: "host-agent",
      reply: null,
      decisions: [{ name: "open_viewer_background", argsText: "app=Viewer" }],
      results: [{ label: "工具结果 · open_viewer_background", text: '{"message":"已后台加载 Viewer"}' }],
    },
  ],
  earlierTurns: [{ turn: 1, title: "更早轮次 1", entries: [{ label: "用户", text: "打开6498" }] }],
  rules: [{ empty: false, text: "You are an assistant." }],
  tools: [
    { empty: false, kind: "tool", label: "open_app", text: "前台打开", usedInRound: false },
    {
      empty: false,
      kind: "tool",
      label: "open_viewer_background",
      text: "后台加载",
      usedInRound: true,
    },
  ],
};

test("材料全文保留四 Tab，并带上本步决策", () => {
  const summary = summarizeGateMaterials(breakdown, {
    stepOutput: {
      text: "",
      decisions: [{ name: "open_viewer_background", argsText: "uid=1" }],
      empty: false,
    },
    stepResults: [{ id: "t1", name: "open_viewer_background", text: '{"message":"已后台加载"}' }],
  });
  assert.equal(summary.taskFeedback.task.text, "打开6498进行阅片");
  assert.equal(summary.taskFeedback.currentStep.decisions[0].name, "open_viewer_background");
  assert.equal(summary.taskFeedback.priorSteps[0].decisions[0].name, "open_viewer_background");
  assert.deepEqual(summary.stepUsedTools, ["open_viewer_background"]);
  assert.equal(summary.tools.find((item) => item.label === "open_viewer_background")?.usedInStep, true);
  assert.equal(summary.tools.find((item) => item.label === "open_app")?.usedInRound, false);
});

test("提示词含 SOP 层级、情境与统一输出", () => {
  assert.match(DEFAULT_GATE_SYSTEM, /# 概念/);
  assert.match(DEFAULT_GATE_SYSTEM, /### 本题结论/);
  assert.match(DEFAULT_GATE_SYSTEM, /# 其他节点再看/);
  assert.match(DEFAULT_GATE_SYSTEM, /名称对照（必做）/);
  assert.match(DEFAULT_GATE_SYSTEM, /不合格主要在本步输入材料|输入侧未见硬伤/);
  assert.match(DEFAULT_GATE_SYSTEM, /不做整案根因裁定|不得写成对工具/);
  assert.match(DEFAULT_GATE_SYSTEM, /"decision": "no"/);
  assert.equal(DEFAULT_GATE_SYSTEM.includes('"checks"'), false);
  assert.equal(DEFAULT_GATE_SYSTEM.includes('"evidence"'), false);
  assert.match(DEFAULT_GATE_USER_TEMPLATE, /\{\{taskFeedbackJson\}\}/);
  assert.match(DEFAULT_GATE_USER_TEMPLATE, /\{\{traceStepsJson\}\}/);
  assert.match(DEFAULT_GATE_USER_TEMPLATE, /\{\{cascadePriorJson\}\}/);
  assert.doesNotMatch(DEFAULT_GATE_USER_TEMPLATE, /## 判断标准/);
  const prompt = buildGatePrompt({
    issueBrief: "应前台打开，不要只后台加载",
    traceId: "tr-1",
    stepLabel: "步骤 2",
    breakdown,
    stepOutput: {
      decisions: [{ name: "open_viewer_background", argsText: "uid=1" }],
      text: "",
      empty: false,
    },
    traceStepsJson: [{ index: 1, label: "步骤 1", isCurrent: false }],
    cascadePriorJson: [],
  });
  assert.match(prompt.user, /应前台打开/);
  assert.match(prompt.user, /open_viewer_background/);
  assert.match(prompt.user, /currentStep/);
  assert.match(prompt.user, /上游已判定/);
  assert.equal(prompt.system.includes("{{issueBrief}}"), false);
});

test("合法结果可灌入；askUser 时不改总问；兼容旧 gate 字段", () => {
  const parsed = parseGateResult(
    JSON.stringify({
      version: 2,
      decision: "yes",
      reason: "输入材料足够支撑改走 open_app",
      askUser: null,
    }),
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.decision, "yes");
  const form = applyGateAssistToForm(parsed.value);
  assert.equal(form.applied, true);
  assert.equal(form.gateDraft, "yes");
  assert.match(form.gateNote, /open_app/);

  const legacy = parseGateResult({
    version: 1,
    gate: "no",
    reason: "缺前台打开工具说明",
  });
  assert.equal(legacy.ok, true);
  assert.equal(legacy.value.decision, "no");
  assert.equal(applyGateAssistToForm(legacy.value).gateDraft, "no");

  const ask = parseGateResult({
    version: 2,
    decision: "unknown",
    reason: "",
    askUser: "问题与预期里前台打开的定义是什么？",
  });
  assert.equal(ask.ok, true);
  const blocked = applyGateAssistToForm(ask.value);
  assert.equal(blocked.applied, false);
  assert.match(blocked.gateNote, /需要补充/);

  const bad = parseGateResult({ decision: "maybe", reason: "x" });
  assert.equal(bad.ok, false);
});

test("提示词配置：旧 version 静默回退默认", () => {
  const store = new Map();
  const storage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  };
  assert.equal(readGatePromptConfig(storage).source, "default");
  store.set(
    ASSIST_GATE_PROMPT_KEY,
    JSON.stringify({ version: 1, system: "old", userTemplate: "old {{issueBrief}}" }),
  );
  assert.equal(readGatePromptConfig(storage).source, "default");
  writeGatePromptConfig(storage, {
    system: "sys",
    userTemplate: "user {{issueBrief}}",
  });
  assert.equal(readGatePromptConfig(storage).source, "local");
  const restored = restoreGatePromptConfig(storage);
  assert.equal(restored.source, "default");
  assert.equal(restored.system, DEFAULT_GATE_SYSTEM);
});
