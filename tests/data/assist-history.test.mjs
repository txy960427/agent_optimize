import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_HISTORY_SYSTEM,
  applyHistoryAssistToForm,
  buildHistoryPrompt,
  parseHistoryResult,
  summarizeHistoryMaterials,
  summarizeRetrievalSide,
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

test("system：先判依赖；空且不依赖可通过；不得因空默认证据不足；不含当前 case 工具名", () => {
  assert.match(DEFAULT_HISTORY_SYSTEM, /历史相关信息是否正确取回/);
  assert.match(DEFAULT_HISTORY_SYSTEM, /要不要历史|不依赖历史/);
  assert.match(DEFAULT_HISTORY_SYSTEM, /空也算过|三块为空/);
  assert.match(DEFAULT_HISTORY_SYSTEM, /不得仅因三块皆空就选 unknown/);
  assert.match(DEFAULT_HISTORY_SYSTEM, /decision→是\/否\/证据不足/);
  assert.doesNotMatch(DEFAULT_HISTORY_SYSTEM, /不清楚/);
  assert.doesNotMatch(DEFAULT_HISTORY_SYSTEM, /open_viewer_background|pa_query_study|open_app/);
  const prompt = buildHistoryPrompt({
    issueBrief: "应基于上一轮已确认对象继续",
    traceId: "t1",
    materials: summarizeHistoryMaterials(breakdown),
    inputBreakdown: {
      task: { text: "继续处理对象 42", empty: false },
      priorSteps: [],
      earlierTurns: [],
    },
    stepOutput: {
      empty: false,
      text: "",
      decisions: [{ name: "open_viewer", argsText: "id=42" }],
    },
  });
  assert.match(prompt.user, /会话历史/);
  assert.match(prompt.user, /ID=42/);
  assert.match(prompt.user, /## 本步背景（通用只读）/);
  assert.match(prompt.user, /继续处理对象 42/);
  assert.match(prompt.user, /open_viewer/);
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

test("口径：只判取回侧；取回对了没装进仍算 yes（留给装配）", () => {
  assert.match(DEFAULT_HISTORY_SYSTEM, /装没装进不问|装没装进输入不在此题/);
  assert.match(DEFAULT_HISTORY_SYSTEM, /取回侧旁证/);
  assert.match(DEFAULT_HISTORY_SYSTEM, /例 E：取回侧返回对题/);
  assert.doesNotMatch(DEFAULT_HISTORY_SYSTEM, /已取回并进入模型输入/);
});

test("取回侧旁证：有取回类调用带返回；未采集时 collected=false", () => {
  const breakdown = {
    calls: [
      {
        key: "call:1",
        name: "memory_search",
        argsText: "query=对象42",
        result: { key: "r1", label: "返回", text: "对象 42 已确认", empty: false, sourcePath: "o1" },
        status: "returned",
        retrievalLike: true,
      },
      {
        key: "call:2",
        name: "write_file",
        argsText: "path=a",
        result: null,
        status: "returned",
        retrievalLike: false,
      },
    ],
    historySide: { history: [], knowledge: [], taskState: [{ empty: true }] },
  };
  const side = summarizeRetrievalSide(breakdown);
  assert.equal(side.collected, true);
  assert.equal(side.callsTotal, 2);
  assert.equal(side.retrievalCalls.length, 1);
  assert.equal(side.retrievalCalls[0].name, "memory_search");
  assert.equal(side.retrievalCalls[0].resultText, "对象 42 已确认");
  assert.equal(side.hasRetrievalCall, true);

  const notCollected = summarizeRetrievalSide(undefined);
  assert.equal(notCollected.collected, false);

  const prompt = buildHistoryPrompt({
    issueBrief: "应基于上一轮已确认对象继续",
    traceId: "t1",
    materials: {
      ...summarizeHistoryMaterials(breakdown.historySide),
      retrievalSide: side,
    },
  });
  assert.match(prompt.user, /## 取回侧旁证/);
  assert.match(prompt.user, /memory_search/);
  assert.match(prompt.user, /对象 42 已确认/);
  assert.match(prompt.user, /"collected": true/);

  const fallback = buildHistoryPrompt({
    issueBrief: "应基于上一轮已确认对象继续",
    traceId: "t1",
    historyBreakdown: breakdown.historySide,
  });
  assert.match(fallback.user, /"collected": false/);
});
