import test from "node:test";
import assert from "node:assert/strict";
import {
  ASSIST_TOOL_RUNTIME_PROMPT_KEY,
  ASSIST_TOOL_RUNTIME_SCHEMA_VERSION,
  DEFAULT_TOOL_RUNTIME_SYSTEM,
  DEFAULT_TOOL_RUNTIME_USER_TEMPLATE,
  applyToolRuntimeAssistToForm,
  buildToolRuntimePrompt,
  mockToolRuntimeCompletion,
  parseToolRuntimeResult,
  readToolRuntimePromptConfig,
  summarizeToolRuntimeMaterials,
  writeToolRuntimePromptConfig,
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

test("判是的 reason 先引上游工具侧否因，再写归因（v4）", () => {
  assert.match(DEFAULT_TOOL_RUNTIME_SYSTEM, /判是第一句先引上游「工具侧」否的问题/);
  assert.match(DEFAULT_TOOL_RUNTIME_SYSTEM, /第二句写为何归工具/);
  assert.match(DEFAULT_TOOL_RUNTIME_SYSTEM, /"version": 4/);
  assert.equal(ASSIST_TOOL_RUNTIME_SCHEMA_VERSION, 4);
});

test("mock 是分支理由两段式：先上游否因，再归工具", () => {
  const materials = summarizeToolRuntimeMaterials({
    priorReason: "返回无对应字段，属工具能力缺口",
    calls: [
      {
        name: "get_workspace_status",
        argsText: "",
        resultText: '{"workflows":[]}',
        status: "returned",
      },
    ],
    environmentClues: [],
  });
  const parsed = parseToolRuntimeResult(mockToolRuntimeCompletion({ materials }));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.decision, "yes");
  assert.match(parsed.value.reason, /上游工具侧判否/);
  assert.match(parsed.value.reason, /归工具/);
});

test("本机存过 v3 旧提示词回退新默认；v4 保留", () => {
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  storage.setItem(
    ASSIST_TOOL_RUNTIME_PROMPT_KEY,
    JSON.stringify({
      version: 3,
      system: "旧版",
      userTemplate: "旧版 {{issueBrief}}",
    }),
  );
  assert.equal(readToolRuntimePromptConfig(storage).source, "default");
  writeToolRuntimePromptConfig(storage, {
    system: "新版",
    userTemplate: "新版 {{issueBrief}}",
  });
  const local = readToolRuntimePromptConfig(storage);
  assert.equal(local.source, "local");
  assert.equal(local.system, "新版");
});
