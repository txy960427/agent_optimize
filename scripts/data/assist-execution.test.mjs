import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_EXECUTION_SYSTEM,
  applyExecutionAssistToForm,
  buildExecutionPrompt,
  parseExecutionResult,
  readExecutionPromptConfig,
  restoreExecutionPromptConfig,
  summarizeExecutionMaterials,
  writeExecutionPromptConfig,
} from '@agent-optimize/shared/assist-execution.mjs';

const breakdown = {
  summary: "1 次调用 · 有返回",
  calls: [
    {
      name: "open_viewer_background",
      argsText: "uid=1",
      catalog: { text: "后台加载 Viewer" },
      result: { text: '{"ok":true}' },
      status: "returned",
    },
  ],
  orphanResults: [],
};

test("执行材料摘要含配对调用", () => {
  const summary = summarizeExecutionMaterials(breakdown);
  assert.equal(summary.calls.length, 1);
  assert.equal(summary.calls[0].name, "open_viewer_background");
  assert.equal(summary.calls[0].status, "returned");
  assert.equal(summary.empty, false);
});

test("提示词含执行边界与选用题区分", () => {
  assert.match(DEFAULT_EXECUTION_SYSTEM, /Skill.*另查|模型决策另查/);
  assert.match(DEFAULT_EXECUTION_SYSTEM, /直连工具选用|直连选用/);
  assert.match(DEFAULT_EXECUTION_SYSTEM, /# 输出格式/);
  const prompt = buildExecutionPrompt({
    issueBrief: "应成功返回影像",
    traceId: "t1",
    materials: summarizeExecutionMaterials(breakdown),
  });
  assert.match(prompt.user, /open_viewer_background/);
  assert.match(prompt.user, /执行配对/);
});

test("提示词含能力缺口口径与业务确认兜底", () => {
  assert.match(DEFAULT_EXECUTION_SYSTEM, /能力缺口/);
  assert.match(DEFAULT_EXECUTION_SYSTEM, /返回正常或为空/);
  assert.match(DEFAULT_EXECUTION_SYSTEM, /对应字段/);
  assert.match(DEFAULT_EXECUTION_SYSTEM, /业务预期未写明/);
  assert.match(DEFAULT_EXECUTION_SYSTEM, /需业务确认/);
  assert.match(DEFAULT_EXECUTION_SYSTEM, /修好这一个工具解决不了/);
  assert.doesNotMatch(DEFAULT_EXECUTION_SYSTEM, /问题在工具\/应改工具|工具坏了/);
});

test("parse：yes/no；缺 reason 失败", () => {
  const ok = parseExecutionResult({
    version: 1,
    decision: "yes",
    confidence: "medium",
    checks: {
      contract: { ok: true, note: "" },
      execution: { ok: true, note: "" },
      usability: { ok: true, note: "" },
    },
    evidence: [{ part: "execution", ref: "call:1", point: "有返回" }],
    reason: "执行符合约定",
    askUser: null,
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.decision, "yes");
  const form = applyExecutionAssistToForm(ok.value);
  assert.equal(form.applied, true);
  assert.equal(form.draft, "yes");

  const bad = parseExecutionResult({ decision: "yes", reason: "" });
  assert.equal(bad.ok, false);
});

test("本机提示词读写与恢复", () => {
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  writeExecutionPromptConfig(storage, {
    system: "sys",
    userTemplate: "user {{issueBrief}}",
  });
  const local = readExecutionPromptConfig(storage);
  assert.equal(local.source, "local");
  assert.equal(local.system, "sys");
  const restored = restoreExecutionPromptConfig(storage);
  assert.equal(restored.source, "default");
  assert.match(restored.system, /直连工具选用、顺序与执行/);
});
