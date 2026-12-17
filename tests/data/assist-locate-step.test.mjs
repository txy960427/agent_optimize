import test from "node:test";
import assert from "node:assert/strict";
import {
  ASSIST_ISSUE_STORAGE_KEY,
  DEFAULT_LOCATE_STEP_SYSTEM,
  DEFAULT_LOCATE_STEP_USER_TEMPLATE,
  buildLocateStepPrompt,
  locateIssueOwnerId,
  normalizeAssistPreviewText,
  parseLocateStepResult,
  readAssistIssue,
  resolveLocateStepFocus,
  summarizeStepsForAssist,
  writeAssistIssue,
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

test("步骤摘要保留 index/positionKey，过长文本不截断", () => {
  const long = "字".repeat(400);
  const summary = summarizeStepsForAssist([
    { ...steps[0], textPreview: long, handoffPreview: long },
  ]);
  assert.equal(summary[0].index, 1);
  assert.equal(summary[0].positionKey, "step:a");
  assert.equal(summary[0].textPreview, long);
  assert.equal(summary[0].handoffPreview, long);
  assert.equal("truncation" in summary[0], false);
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

test("问题存储键：无会话时退回 traceId，无会话 Trace 互不覆盖、不污染会话读取", () => {
  // 审查修复 #4：定位·步骤模式无会话 id 时此前用空串做键——空串读会命中任意
  // 已存记录、写会覆盖唯一记录，无会话 Trace 之间互相污染。退回 traceId 后
  // 每条无会话 Trace 各自隔离。
  assert.equal(locateIssueOwnerId("s1", "t1"), "s1", "有会话仍用会话 id（跨 Trace 共享）");
  assert.equal(locateIssueOwnerId("", "t1"), "t1", "无会话退回 traceId");
  const store = new Map();
  const storage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  };
  writeAssistIssue(storage, {
    sessionId: locateIssueOwnerId("", "t-a"),
    issue: "希望前台打开",
  });
  assert.equal(
    readAssistIssue(storage, locateIssueOwnerId("", "t-a")),
    "希望前台打开",
    "同一条无会话 Trace 能读回自己的问题",
  );
  assert.equal(
    readAssistIssue(storage, locateIssueOwnerId("", "t-b")),
    "",
    "另一条无会话 Trace 不应读到 t-a 的问题",
  );
  assert.equal(
    readAssistIssue(storage, "s1"),
    "",
    "有会话的读取不应被无会话记录污染",
  );
});
