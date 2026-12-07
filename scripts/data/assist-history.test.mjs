import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_HISTORY_SYSTEM,
  applyHistoryAssistToForm,
  buildHistoryPrompt,
  parseHistoryResult,
  summarizeHistoryMaterials,
} from '@agent-optimize/shared/assist-history.mjs';

const breakdown = {
  history: [{ empty: false, label: "会话历史", text: "上一轮确认对象 ID=42", sourcePath: "m1" }],
  knowledge: [],
  taskState: [{ empty: false, label: "任务状态", text: "status=ready", sourcePath: "m2" }],
};

test("历史材料摘要含非空块", () => {
  const summary = summarizeHistoryMaterials(breakdown);
  assert.equal(summary.history.length, 1);
  assert.equal(summary.taskState.length, 1);
  assert.equal(summary.empty, false);
});

test("system：先判依赖；空且不依赖可通过；不含当前 case 工具名", () => {
  assert.match(DEFAULT_HISTORY_SYSTEM, /历史相关信息是否正确取回/);
  assert.match(DEFAULT_HISTORY_SYSTEM, /先判依赖|不依赖历史/);
  assert.match(DEFAULT_HISTORY_SYSTEM, /不依赖且材料空也可通过|空也算过|不依赖历史，三块为空/);
  assert.doesNotMatch(DEFAULT_HISTORY_SYSTEM, /open_viewer_background|pa_query_study|open_app/);
  const prompt = buildHistoryPrompt({
    issueBrief: "应基于上一轮已确认对象继续",
    traceId: "t1",
    materials: summarizeHistoryMaterials(breakdown),
  });
  assert.match(prompt.user, /会话历史/);
  assert.match(prompt.user, /ID=42/);
});

test("parse：yes/no；缺 reason 失败", () => {
  const ok = parseHistoryResult({
    version: 1,
    decision: "yes",
    confidence: "medium",
    checks: {
      relevance: { ok: true, note: "" },
      retrieval: { ok: true, note: "" },
      boundary: { ok: true, note: "" },
    },
    evidence: [{ part: "history", ref: "history:1", point: "有上一轮确认" }],
    reason: "历史已正确取回",
    askUser: null,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.decision, "yes");
  const form = applyHistoryAssistToForm(ok.value);
  assert.equal(form.applied, true);
  assert.equal(form.draft, "yes");

  const bad = parseHistoryResult({ decision: "yes", reason: "" });
  assert.equal(bad.ok, false);
});
