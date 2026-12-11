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
  scene: "未见 Skill 说明：本题不适用，直连工具改到下一题",
  hasSkill: false,
  calls: [],
  tools: [
    {
      empty: true,
      kind: "skill",
      label: "技能目录",
      text: "（空）",
    },
  ],
};

const skillBreakdown = {
  scene: "存在 Skill 说明：只核 Skill 选用及其点名工具链",
  hasSkill: true,
  calls: [
    { key: "c1", name: "triage_skill", argsText: "{}", lane: "skill" },
    { key: "c2", name: "pa_query_study", argsText: "q=6498", lane: "skill_tool" },
  ],
  tools: [
    {
      empty: false,
      kind: "skill",
      label: "triage_skill",
      text: "步骤：先 pa_query_study 再打开",
      usedInStep: true,
    },
    {
      empty: false,
      kind: "tool",
      label: "pa_query_study",
      text: "查询检查",
      usedInStep: true,
    },
  ],
};

test("选用材料摘要含顺序与目录", () => {
  const summary = summarizeSelectionMaterials(skillBreakdown);
  assert.match(summary.selection.scene, /Skill/);
  assert.deepEqual(
    summary.selection.calls.map((item) => item.name),
    ["triage_skill", "pa_query_study"],
  );
  assert.ok(summary.stepUsedTools.includes("pa_query_study"));
});

test("提示词聚焦 Skill 选用且不含回查模型路由", () => {
  assert.match(DEFAULT_SELECTION_SYSTEM, /Skill 选用及顺序是否合理/);
  assert.doesNotMatch(DEFAULT_SELECTION_SYSTEM, /回查模型决策/);
  assert.doesNotMatch(DEFAULT_SELECTION_SYSTEM, /selectionFault：decision=no 时必填/);
  assert.match(DEFAULT_SELECTION_SYSTEM, /# 其他节点再看/);
  assert.match(DEFAULT_SELECTION_USER_TEMPLATE, /\{\{selectionJson\}\}/);
  const prompt = buildSelectionPrompt({
    issueBrief: "应走 Skill 分诊",
    traceId: "tr-1",
    stepLabel: "步骤 1",
    selectionBreakdown: skillBreakdown,
  });
  assert.match(prompt.user, /应走 Skill 分诊/);
  assert.match(prompt.user, /triage_skill/);
  assert.match(prompt.user, /1\) triage_skill/);
});

test("parse：no 不再要求 selectionFault；yes 可无 fault", () => {
  const ok = parseSelectionResult({
    decision: "no",
    reason: "Skill 适用条件写反",
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.selectionFault, null);
  }

  const yes = parseSelectionResult({
    decision: "yes",
    reason: "顺序合理",
  });
  assert.equal(yes.ok, true);
  if (yes.ok) assert.equal(yes.value.selectionFault, null);

  const na = parseSelectionResult({
    decision: "na",
    reason: "未见 Skill",
  });
  assert.equal(na.ok, false);
  if (!na.ok) assert.match(na.error, /不接受 decision=na/);
});

test("apply 写入 draft/note，不再回填 fault", () => {
  const form = applySelectionAssistToForm({
    version: 3,
    decision: "no",
    selectionFault: null,
    reason: "Skill 约束导致误选",
    askUser: null,
  });
  assert.equal(form.applied, true);
  assert.equal(form.draft, "no");
  assert.equal(form.selectionFault, "");
  assert.match(form.note, /Skill/);
});

test("无 Skill 场景摘要可组装提示词", () => {
  const summary = summarizeSelectionMaterials(selectionBreakdown);
  assert.equal(summary.selection.empty, true);
  const prompt = buildSelectionPrompt({
    issueBrief: "仅直连工具",
    selectionBreakdown,
  });
  assert.match(prompt.user, /不适用|未见 Skill/);
});

test("本机提示词读写与恢复", () => {
  const store = new Map();
  const storage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  };
  writeSelectionPromptConfig(storage, {
    system: "custom-system",
    userTemplate: "custom-user {{issueBrief}}",
  });
  const local = readSelectionPromptConfig(storage);
  assert.equal(local.source, "local");
  assert.equal(local.system, "custom-system");
  restoreSelectionPromptConfig(storage);
  const restored = readSelectionPromptConfig(storage);
  assert.equal(restored.source, "default");
});
