import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_DECISION_SYSTEM,
  DEFAULT_DECISION_USER_TEMPLATE,
  applyDecisionAssistToForm,
  buildDecisionPrompt,
  parseDecisionResult,
  readDecisionPromptConfig,
  restoreDecisionPromptConfig,
  summarizeDecisionMaterials,
  writeDecisionPromptConfig,
} from '@agent-optimize/shared/assist-decision.mjs';

const decisionBreakdown = {
  reply: [{ empty: false, text: "我来后台加载" }],
  calls: [
    {
      name: "open_viewer_background",
      argsText: "uid=1",
      catalog: {
        text: "后台加载 Viewer",
        parameters: [{ name: "studyInstanceUid", detail: "检查实例" }],
      },
      result: { empty: false, text: '{"message":"已后台加载 Viewer"}' },
    },
  ],
  tools: [
    {
      empty: false,
      kind: "tool",
      label: "open_viewer_background",
      text: "后台加载 Viewer",
      usedInStep: true,
      parameters: [{ name: "studyInstanceUid", detail: "检查实例" }],
    },
    {
      empty: false,
      kind: "tool",
      label: "open_app",
      text: "前台打开",
      usedInStep: false,
    },
  ],
  stepOutput: {
    text: "我来后台加载",
    decisions: [{ name: "open_viewer_background", argsText: "uid=1" }],
    empty: false,
  },
  stepResults: [],
};

test("决策材料摘要含发言、调用、目录", () => {
  const summary = summarizeDecisionMaterials(decisionBreakdown);
  assert.match(summary.decision.reply, /后台加载/);
  assert.equal(summary.decision.calls[0].name, "open_viewer_background");
  assert.match(summary.decision.calls[0].catalogNote, /后台加载 Viewer/);
  assert.match(summary.decision.calls[0].resultText, /已后台加载/);
  assert.deepEqual(summary.stepUsedTools, ["open_viewer_background"]);
  assert.equal(summary.tools[0].usedInStep, true);
});

test("提示词含边界与决策口径，不含具体 case 工具硬编码到 system 约束外示例之外的 open-app", () => {
  assert.match(DEFAULT_DECISION_SYSTEM, /本步模型做出的决策是否正确/);
  assert.match(DEFAULT_DECISION_SYSTEM, /# 其他节点再看/);
  assert.match(DEFAULT_DECISION_SYSTEM, /decision→是\/否\/证据不足/);
  assert.equal(DEFAULT_DECISION_SYSTEM.includes("open-app"), false);
  assert.match(DEFAULT_DECISION_USER_TEMPLATE, /\{\{decisionJson\}\}/);
  const prompt = buildDecisionPrompt({
    issueBrief: "应前台打开，不要只后台加载",
    traceId: "tr-1",
    stepLabel: "步骤 2",
    decisionBreakdown,
  });
  assert.match(prompt.user, /应前台打开/);
  assert.match(prompt.user, /open_viewer_background/);
  assert.match(prompt.user, /open_app/);
  assert.equal(prompt.system.includes("{{issueBrief}}"), false);
});

test("合法结果可灌入；askUser 时不改选项", () => {
  const parsed = parseDecisionResult(
    JSON.stringify({
      version: 1,
      decision: "no",
      confidence: "high",
      checks: {
        decision: { ok: false, note: "选了后台" },
        selection: { ok: false, note: "该用前台" },
        boundary: { ok: true, note: "不因返回判否" },
      },
      evidence: [{ part: "decision", ref: "call:1", point: "调用了后台加载" }],
      reason: "输入已够用，仍选用后台加载，不符合前台打开预期",
      askUser: null,
      notes: "",
    }),
  );
  assert.equal(parsed.ok, true);
  const form = applyDecisionAssistToForm(parsed.value);
  assert.equal(form.applied, true);
  assert.equal(form.draft, "no");
  assert.match(form.note, /前台打开/);

  const ask = parseDecisionResult({
    decision: "unknown",
    reason: "",
    askUser: "预期里的前台打开是否必须用 open_app？",
  });
  assert.equal(ask.ok, true);
  const blocked = applyDecisionAssistToForm(ask.value);
  assert.equal(blocked.applied, false);
  assert.equal(blocked.draft, "");
  assert.match(blocked.note, /需要补充/);
});

test("非法 decision 解析失败；兼容 gate 字段", () => {
  const bad = parseDecisionResult({ decision: "maybe", reason: "x" });
  assert.equal(bad.ok, false);
  const compat = parseDecisionResult({ gate: "yes", reason: "决策符合预期" });
  assert.equal(compat.ok, true);
  assert.equal(compat.value.decision, "yes");
});

test("提示词配置可读写并恢复默认", () => {
  const store = new Map();
  const storage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  };
  assert.equal(readDecisionPromptConfig(storage).source, "default");
  writeDecisionPromptConfig(storage, {
    system: "custom system",
    userTemplate: "custom {{issueBrief}}",
  });
  assert.equal(readDecisionPromptConfig(storage).source, "local");
  assert.match(readDecisionPromptConfig(storage).system, /custom system/);
  const restored = restoreDecisionPromptConfig(storage);
  assert.equal(restored.source, "default");
  assert.equal(readDecisionPromptConfig(storage).source, "default");
});
