import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TOOL_RUNTIME_SYSTEM,
  DEFAULT_TOOL_RUNTIME_USER_TEMPLATE,
  applyToolRuntimeAssistToForm,
  buildToolRuntimePrompt,
  parseToolRuntimeResult,
  summarizeToolRuntimeMaterials,
} from "@agent-optimize/shared/assist-tool-runtime.mjs";

test("提示词：是→工具侧责，否→环境；对齐运行条件语感", () => {
  assert.match(
    DEFAULT_TOOL_RUNTIME_SYSTEM,
    /工具的运行条件是否支撑本次调用/,
  );
  assert.match(DEFAULT_TOOL_RUNTIME_SYSTEM, /yes = 是/);
  assert.match(DEFAULT_TOOL_RUNTIME_SYSTEM, /权限|超时|沙箱/);
  assert.match(DEFAULT_TOOL_RUNTIME_SYSTEM, /→.*工具|归工具/);
  assert.match(DEFAULT_TOOL_RUNTIME_SYSTEM, /→.*环境|转环境/);
  assert.match(DEFAULT_TOOL_RUNTIME_USER_TEMPLATE, /\{\{failureCluesJson\}\}/);
});

test("材料摘要保留失败线索", () => {
  const summary = summarizeToolRuntimeMaterials({
    priorReason: "工具返回失败",
    calls: [
      {
        name: "open_viewer",
        argsText: "id=1",
        resultText: "permission denied: sandbox",
        status: "returned",
      },
    ],
    environmentClues: [{ label: "ERROR", text: "sandbox denied" }],
  });
  assert.match(summary.priorReason, /失败/);
  assert.equal(summary.calls.length, 1);
  assert.ok(summary.environmentClues.length >= 1);
});

test("parse/apply", () => {
  const no = parseToolRuntimeResult({
    decision: "no",
    reason: "沙箱拒绝，运行条件不支撑",
  });
  assert.equal(no.ok, true);
  const form = applyToolRuntimeAssistToForm(no.ok ? no.value : null);
  assert.equal(form.draft, "no");

  const prompt = buildToolRuntimePrompt({
    issueBrief: "应打开影像",
    materials: summarizeToolRuntimeMaterials({
      priorReason: "执行失败",
      calls: [],
      environmentClues: [],
    }),
  });
  assert.match(prompt.user, /应打开影像/);
});
