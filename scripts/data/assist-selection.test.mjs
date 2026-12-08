import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_SELECTION_SYSTEM,
  DEFAULT_SELECTION_USER_TEMPLATE,
  applySelectionAssistToForm,
  buildSelectionPrompt,
  parseSelectionResult,
  readSelectionPromptConfig,
  restoreSelectionPromptConfig,
  summarizeSelectionMaterials,
  writeSelectionPromptConfig,
} from '@agent-optimize/shared/assist-selection.mjs';

const selectionBreakdown = {
  scene: "未见 Skill 说明，按直连工具选用核对",
  hasSkill: false,
  calls: [
    { key: "c1", name: "pa_query_study", argsText: "q=6498" },
    { key: "c2", name: "open_viewer_background", argsText: "uid=1" },
  ],
  tools: [
    {
      empty: false,
      kind: "tool",
      label: "pa_query_study",
      text: "查询检查",
      usedInStep: true,
    },
    {
      empty: false,
      kind: "tool",
      label: "open_app",
      text: "前台打开",
      usedInStep: false,
    },
  ],
};

test("选用材料摘要含顺序与目录", () => {
  const summary = summarizeSelectionMaterials(selectionBreakdown);
  assert.match(summary.selection.scene, /直连工具/);
  assert.deepEqual(
    summary.selection.calls.map((item) => item.name),
    ["pa_query_study", "open_viewer_background"],
  );
  assert.ok(summary.stepUsedTools.includes("pa_query_study"));
  assert.equal(summary.tools[0].usedInStep, true);
});

test("提示词含选用边界与 selectionFault 约束", () => {
  assert.match(DEFAULT_SELECTION_SYSTEM, /能力选用及顺序是否合理/);
  assert.match(DEFAULT_SELECTION_SYSTEM, /selectionFault/);
  assert.match(DEFAULT_SELECTION_SYSTEM, /# 其他节点再看/);
  assert.doesNotMatch(DEFAULT_SELECTION_SYSTEM, /open_viewer_background|pa_query_study|open_app/);
  assert.match(DEFAULT_SELECTION_USER_TEMPLATE, /\{\{selectionJson\}\}/);
  const prompt = buildSelectionPrompt({
    issueBrief: "应前台打开",
    traceId: "tr-1",
    stepLabel: "步骤 1",
    selectionBreakdown,
  });
  assert.match(prompt.user, /应前台打开/);
  assert.match(prompt.user, /pa_query_study/);
  assert.match(prompt.user, /1\) pa_query_study/);
});

test("parse：no 必须带 selectionFault；yes 可无 fault", () => {
  const bad = parseSelectionResult({
    decision: "no",
    reason: "选错了",
  });
  assert.equal(bad.ok, false);

  const ok = parseSelectionResult({
    decision: "no",
    selectionFault: "tool",
    reason: "应前台却走后台",
    confidence: "high",
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.selectionFault, "tool");
  }

  const yes = parseSelectionResult({
    decision: "yes",
    reason: "顺序合理",
  });
  assert.equal(yes.ok, true);
  if (yes.ok) assert.equal(yes.value.selectionFault, null);
});

test("apply 写入 draft/note/fault", () => {
  const form = applySelectionAssistToForm({
    version: 1,
    decision: "no",
    selectionFault: "skill",
    confidence: "medium",
    checks: {
      intent: { ok: false, note: "" },
      catalog: { ok: true, note: "" },
      boundary: { ok: true, note: "" },
    },
    evidence: [],
    reason: "Skill 约束导致误选",
    askUser: null,
    notes: "",
  });
  assert.equal(form.applied, true);
  assert.equal(form.draft, "no");
  assert.equal(form.selectionFault, "skill");
  assert.match(form.note, /Skill/);
});

test("本机提示词读写与恢复", () => {
  const store = new Map();
  const storage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  };
  writeSelectionPromptConfig(storage, {
    system: "自定义 system",
    userTemplate: "自定义 {{issueBrief}}",
  });
  const local = readSelectionPromptConfig(storage);
  assert.equal(local.source, "local");
  assert.match(local.system, /自定义 system/);
  const restored = restoreSelectionPromptConfig(storage);
  assert.equal(restored.source, "default");
  assert.equal(readSelectionPromptConfig(storage).source, "default");
});
