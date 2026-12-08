import test from "node:test";
import assert from "node:assert/strict";
import {
  ASSIST_LOCATE_STEP_PROMPT_KEY,
  ASSIST_ISSUE_STORAGE_KEY,
  DEFAULT_LOCATE_STEP_SYSTEM,
  DEFAULT_LOCATE_STEP_USER_TEMPLATE,
  buildLocateStepPrompt,
  normalizeAssistPreviewText,
  parseLocateStepResult,
  readAssistIssue,
  readLocateStepPromptConfig,
  requireLocateIssue,
  resolveLocateStepFocus,
  restoreLocateStepPromptConfig,
  summarizeStepsForAssist,
  writeAssistIssue,
  writeLocateStepPromptConfig,
} from '@agent-optimize/shared/assist-locate-step.mjs';
import { extractJsonObject, normalizeLocateIssue } from '@agent-optimize/shared/assist-locate-trace.mjs';

const steps = [
  {
    index: 1,
    positionKey: "step:a",
    kind: "agent-step",
    name: "pa_query_study",
    durationMs: 1600,
    errorCount: 0,
    toolNames: ["pa_query_study"],
    textPreview: "我来查询登记号",
    handoffPreview: "查到 1 条检查",
  },
  {
    index: 2,
    positionKey: "step:b",
    kind: "agent-step",
    name: "open_viewer_background",
    durationMs: 1500,
    errorCount: 0,
    toolNames: ["open_viewer_background"],
    textPreview: "已后台加载 Viewer",
    handoffPreview: "已后台加载 Viewer",
  },
  {
    index: 3,
    positionKey: "step:c",
    kind: "agent-step",
    name: "Agent 决策",
    durationMs: 2000,
    errorCount: 1,
    toolNames: [],
    textPreview: "已为您打开",
    handoffPreview: "",
  },
];

test("步骤摘要保留 index/positionKey，并截断过长文本", () => {
  const long = "字".repeat(400);
  const summary = summarizeStepsForAssist([
    { ...steps[0], textPreview: long, handoffPreview: long },
  ]);
  assert.equal(summary[0].index, 1);
  assert.equal(summary[0].positionKey, "step:a");
  assert.ok(summary[0].textPreview.endsWith("…"));
  assert.ok(summary[0].textPreview.length < 220);
});

test("提示词替换占位符，且 System 含三种入口与统一标题", () => {
  assert.match(DEFAULT_LOCATE_STEP_SYSTEM, /# 怎么判断/);
  assert.match(DEFAULT_LOCATE_STEP_SYSTEM, /按线索找/);
  assert.match(DEFAULT_LOCATE_STEP_SYSTEM, /从报错倒查/);
  assert.match(DEFAULT_LOCATE_STEP_SYSTEM, /从头逐步比/);
  assert.match(DEFAULT_LOCATE_STEP_SYSTEM, /跟着错的步骤/);
  assert.equal(/# 定位入口|# 方向规则/.test(DEFAULT_LOCATE_STEP_SYSTEM), false);
  assert.match(DEFAULT_LOCATE_STEP_USER_TEMPLATE, /\{\{issue\}\}/);
  assert.match(DEFAULT_LOCATE_STEP_USER_TEMPLATE, /\{\{steps_summary_json\}\}/);
  const prompt = buildLocateStepPrompt({
    issue: "希望前台打开",
    traceId: "tr-1",
    steps,
  });
  assert.match(prompt.user, /希望前台打开/);
  assert.match(prompt.user, /step:b/);
  assert.match(prompt.user, /"index": 2/);
  assert.equal(prompt.system.includes("{{issue}}"), false);
});

test("摘要预览解开嵌套 JSON 字符串转义，不截断原文长度意图", () => {
  const nested = JSON.stringify({
    messages: [
      {
        content: JSON.stringify({
          screens: [{ studyInstanceUid: "1.2.3", apps: [{ name: "Viewer" }] }],
        }),
      },
    ],
  });
  const readable = normalizeAssistPreviewText(nested);
  assert.match(readable, /studyInstanceUid/);
  assert.match(readable, /Viewer/);
  assert.equal(readable.includes("\\"), false);

  const summary = summarizeStepsForAssist([
    {
      ...steps[0],
      handoffPreview: nested,
    },
  ]);
  assert.match(summary[0].handoffPreview, /studyInstanceUid|Viewer|screens/);
  assert.equal(summary[0].handoffPreview.includes("\\"), false);
});

test("合法结果可聚焦；askUser 时不聚焦", () => {
  const raw = JSON.stringify({
    version: 1,
    entryUsed: "compare",
    candidates: [
      {
        rank: 1,
        stepIndex: 2,
        positionKey: "step:b",
        role: "first_fault",
        confidence: "high",
        reason: "输入查询结果可用，却选择后台加载",
        evidence: ["toolNames 含 open_viewer_background"],
      },
    ],
    focus: { stepIndex: 2, positionKey: "step:b", action: "select_and_scroll" },
    askUser: null,
    notes: "",
  });
  const parsed = parseLocateStepResult(raw, steps);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.focus.positionKey, "step:b");
  assert.deepEqual(resolveLocateStepFocus(parsed.value, steps), {
    positionKey: "step:b",
    stepIndex: 2,
    action: "select_and_scroll",
  });

  const asking = parseLocateStepResult(
    JSON.stringify({
      version: 1,
      entryUsed: "keyword",
      candidates: [],
      focus: { stepIndex: 2, positionKey: "step:b", action: "select_and_scroll" },
      askUser: "你要查的是打开方式还是查询结果？",
      notes: "",
    }),
    steps,
  );
  assert.equal(asking.ok, true);
  assert.equal(resolveLocateStepFocus(asking.value, steps), null);
});

test("positionKey 对不上时回退 stepIndex；都对不上则失败", () => {
  const byIndex = parseLocateStepResult(
    JSON.stringify({
      version: 1,
      entryUsed: "status",
      candidates: [
        {
          rank: 1,
          stepIndex: 3,
          positionKey: "missing",
          role: "first_fault",
          confidence: "medium",
          reason: "有异常埋点",
          evidence: [],
        },
      ],
      focus: { stepIndex: 3, positionKey: "missing", action: "select_and_scroll" },
      askUser: null,
    }),
    steps,
  );
  assert.equal(byIndex.ok, true);
  assert.equal(byIndex.value.focus.positionKey, "step:c");

  const bad = parseLocateStepResult(
    JSON.stringify({
      version: 1,
      entryUsed: "compare",
      candidates: [],
      focus: { stepIndex: 99, positionKey: "nope", action: "select_and_scroll" },
      askUser: null,
    }),
    steps,
  );
  assert.equal(bad.ok, false);
});

test("能抽出混杂文本里的 JSON", () => {
  assert.deepEqual(extractJsonObject('```json\n{"version":1}\n```'), { version: 1 });
});

test("issue 可写入本机并按 session 读取", () => {
  const store = new Map();
  const storage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  };
  writeAssistIssue(storage, {
    sessionId: "s1",
    issue: "  希望前台打开  ",
  });
  assert.equal(readAssistIssue(storage, "s1"), "希望前台打开");
  assert.equal(readAssistIssue(storage, "other"), "");
  assert.equal(normalizeLocateIssue(readAssistIssue(storage)), "希望前台打开");
  assert.ok(store.get(ASSIST_ISSUE_STORAGE_KEY));
});

test("步骤提示词可保存到本机并恢复默认", () => {
  const store = new Map();
  const storage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  };
  assert.equal(readLocateStepPromptConfig(storage).source, "default");
  writeLocateStepPromptConfig(storage, {
    system: "SYS {{steps_summary_json}}",
    userTemplate: "USER {{issue}} {{n}}",
  });
  assert.equal(readLocateStepPromptConfig(storage).source, "local");
  assert.equal(storage.getItem(ASSIST_LOCATE_STEP_PROMPT_KEY) != null, true);
  restoreLocateStepPromptConfig(storage);
  assert.equal(readLocateStepPromptConfig(storage).source, "default");
  assert.equal(requireLocateIssue(""), "请填写要查的问题：哪里不对，以及你期望怎样。");
});
