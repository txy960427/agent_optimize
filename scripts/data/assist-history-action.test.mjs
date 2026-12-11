import test from "node:test";
import assert from "node:assert/strict";
import {
  ASSIST_HISTORY_ACTION_PROMPT_KEY,
  ASSIST_HISTORY_ACTION_SCHEMA_VERSION,
  DEFAULT_HISTORY_ACTION_SYSTEM,
  DEFAULT_HISTORY_ACTION_USER_TEMPLATE,
  applyHistoryActionAssistToForm,
  buildHistoryActionPrompt,
  mockHistoryActionCompletion,
  parseHistoryActionResult,
  readHistoryActionPromptConfig,
  summarizeHistoryActionMaterials,
  writeHistoryActionPromptConfig,
} from "@agent-optimize/shared/assist-history-action.mjs";

test("提示词只问是否已发起取回，不重判要不要历史", () => {
  assert.match(DEFAULT_HISTORY_ACTION_SYSTEM, /本步是否已发起历史取回/);
  assert.match(DEFAULT_HISTORY_ACTION_SYSTEM, /已发起/);
  assert.match(DEFAULT_HISTORY_ACTION_SYSTEM, /未见.*取回调用|未发起/);
  assert.doesNotMatch(
    DEFAULT_HISTORY_ACTION_SYSTEM,
    /先问要不要历史|不需要历史且三块皆空/,
  );
  assert.match(DEFAULT_HISTORY_ACTION_USER_TEMPLATE, /\{\{retrievalCallsJson\}\}/);
});

test("材料摘要区分有无取回调用", () => {
  const withCall = summarizeHistoryActionMaterials({
    calls: [{ name: "memory_search", argsText: "q=患者" }],
    results: [{ label: "memory_search", text: "[]", empty: false }],
    historyEmpty: true,
  });
  assert.equal(withCall.hasRetrievalCall, true);
  assert.ok(withCall.calls.length >= 1);

  const none = summarizeHistoryActionMaterials({
    calls: [{ name: "open_viewer", argsText: "id=1" }],
    results: [],
    historyEmpty: true,
  });
  assert.equal(none.hasRetrievalCall, false);
});

test("parse/apply：yes/no/unknown", () => {
  const yes = parseHistoryActionResult({
    decision: "yes",
    reason: "可见 memory_search 调用",
  });
  assert.equal(yes.ok, true);
  const form = applyHistoryActionAssistToForm(yes.ok ? yes.value : null);
  assert.equal(form.draft, "yes");

  const no = parseHistoryActionResult({
    decision: "no",
    reason: "依赖历史但未见取回调用",
  });
  assert.equal(no.ok, true);

  const prompt = buildHistoryActionPrompt({
    issueBrief: "应沿用上轮对象",
    materials: summarizeHistoryActionMaterials({
      calls: [],
      results: [],
      historyEmpty: true,
    }),
  });
  assert.match(prompt.user, /应沿用上轮对象/);
});

test("判是的 reason 先引上游历史相关否因，再写归记忆（v4）", () => {
  assert.match(DEFAULT_HISTORY_ACTION_SYSTEM, /判是第一句先引上游「历史相关」否的问题/);
  assert.match(DEFAULT_HISTORY_ACTION_SYSTEM, /第二句写已见取回类调用、归记忆/);
  assert.match(DEFAULT_HISTORY_ACTION_SYSTEM, /"version": 4/);
  assert.equal(ASSIST_HISTORY_ACTION_SCHEMA_VERSION, 4);
});

test("mock 是分支理由两段式：先上游否因，再归记忆", () => {
  const materials = summarizeHistoryActionMaterials({
    calls: [{ name: "memory_search", argsText: "q=患者" }],
    results: [{ label: "memory_search", text: "[]", empty: false }],
    historyEmpty: true,
  });
  const parsed = parseHistoryActionResult(
    mockHistoryActionCompletion({ materials }),
  );
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.decision, "yes");
  assert.match(parsed.value.reason, /上游历史相关判否/);
  assert.match(parsed.value.reason, /归记忆/);
});

test("本机存过 v3 旧提示词回退新默认；v4 保留", () => {
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  storage.setItem(
    ASSIST_HISTORY_ACTION_PROMPT_KEY,
    JSON.stringify({
      version: 3,
      system: "旧版",
      userTemplate: "旧版 {{issueBrief}}",
    }),
  );
  assert.equal(readHistoryActionPromptConfig(storage).source, "default");
  writeHistoryActionPromptConfig(storage, {
    system: "新版",
    userTemplate: "新版 {{issueBrief}}",
  });
  const local = readHistoryActionPromptConfig(storage);
  assert.equal(local.source, "local");
  assert.equal(local.system, "新版");
});
