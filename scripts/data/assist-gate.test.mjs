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
} from "../../shared/assist-gate.mjs";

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

test("材料摘要保留四 Tab，并带上本步决策", () => {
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

test("提示词含边界、本步决策对照与说明笔误口径", () => {
  assert.match(DEFAULT_GATE_SYSTEM, /三个都成立/);
  assert.match(DEFAULT_GATE_SYSTEM, /不属于本节点/);
  assert.match(DEFAULT_GATE_SYSTEM, /本步决策/);
  assert.match(DEFAULT_GATE_SYSTEM, /错拼|真实名称不一致|写错标识/);
  assert.match(DEFAULT_GATE_SYSTEM, /gate→是\/否\/不清楚/);
  assert.equal(DEFAULT_GATE_SYSTEM.includes("否的线索"), false);
  assert.equal(DEFAULT_GATE_SYSTEM.includes("open-app"), false);
  assert.match(DEFAULT_GATE_USER_TEMPLATE, /\{\{taskFeedbackSummaryJson\}\}/);
  assert.match(DEFAULT_GATE_USER_TEMPLATE, /\{\{stepUsedToolsCsv\}\}/);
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
  });
  assert.match(prompt.user, /应前台打开/);
  assert.match(prompt.user, /open_viewer_background/);
  assert.match(prompt.user, /currentStep/);
  assert.match(prompt.user, /open_app/);
  assert.equal(prompt.system.includes("{{issueBrief}}"), false);
});

test("合法结果可灌入；askUser 时不改总问", () => {
  const parsed = parseGateResult(
    JSON.stringify({
      version: 1,
      gate: "yes",
      hint: "incorrect",
      confidence: "high",
      checks: {
        complete: { ok: true, note: "任务在" },
        precise: { ok: true, note: "反馈如实" },
        consistent: { ok: true, note: "不打架" },
      },
      evidence: [{ part: "taskFeedback", ref: "prior:1/result", point: "已后台加载" }],
      reason: "输入材料足够支撑改走 open_app",
      askUser: null,
      notes: "",
    }),
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.hint, null);
  const form = applyGateAssistToForm(parsed.value);
  assert.equal(form.applied, true);
  assert.equal(form.gateDraft, "yes");
  assert.match(form.gateNote, /open_app/);
  assert.equal("gateHint" in form, false);

  const ask = parseGateResult({
    version: 1,
    gate: "unknown",
    hint: null,
    confidence: "low",
    checks: {},
    evidence: [],
    reason: "",
    askUser: "问题与预期里前台打开的定义是什么？",
  });
  assert.equal(ask.ok, true);
  const blocked = applyGateAssistToForm(ask.value);
  assert.equal(blocked.applied, false);
  assert.equal(blocked.gateDraft, "");
  assert.match(blocked.gateNote, /需要补充/);
});

test("gate=no 兼容旧 hint；非法 hint 忽略；非法 gate 解析失败", () => {
  const ok = parseGateResult({
    gate: "no",
    hint: "missing",
    reason: "缺前台打开工具说明",
    checks: { complete: { ok: false, note: "缺 open_app" } },
    evidence: [{ part: "tools", ref: "catalog", point: "目录无前台打开" }],
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.hint, "missing");
  const form = applyGateAssistToForm(ok.value);
  assert.equal(form.gateDraft, "no");
  assert.match(form.gateNote, /缺前台/);
  assert.equal("gateHint" in form, false);

  const ignored = parseGateResult({
    gate: "no",
    hint: "weird",
    reason: "说明写错工具名",
  });
  assert.equal(ignored.ok, true);
  assert.equal(ignored.value.hint, null);

  const bad = parseGateResult({ gate: "maybe", reason: "x" });
  assert.equal(bad.ok, false);
});

test("提示词配置可读写并恢复默认", () => {
  const store = new Map();
  const storage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  };
  assert.equal(readGatePromptConfig(storage).source, "default");
  writeGatePromptConfig(storage, {
    system: "sys",
    userTemplate: "user {{issueBrief}}",
  });
  assert.equal(store.has(ASSIST_GATE_PROMPT_KEY), true);
  assert.equal(readGatePromptConfig(storage).source, "local");
  const restored = restoreGatePromptConfig(storage);
  assert.equal(restored.source, "default");
  assert.equal(restored.system, DEFAULT_GATE_SYSTEM);
});
