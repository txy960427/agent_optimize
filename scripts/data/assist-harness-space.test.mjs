import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_HARNESS_SPACE_SYSTEM,
  DEFAULT_HARNESS_SPACE_USER_TEMPLATE,
  HARNESS_SPACE_OBJECTS,
  applyHarnessSpaceAssistToForm,
  buildHarnessSpacePrompt,
  parseHarnessSpaceResult,
  readHarnessSpacePromptConfig,
  restoreHarnessSpacePromptConfig,
  summarizeHarnessSpaceMaterials,
  writeHarnessSpacePromptConfig,
} from '@agent-optimize/shared/assist-harness-space.mjs';

const decisionBreakdown = {
  reply: [{ empty: false, text: "我来后台加载" }],
  calls: [
    {
      name: "open_viewer_background",
      argsText: "uid=1",
      catalog: {
        text: "后台加载 Viewer",
        parameters: [{ name: "studyInstanceUid", detail: "检查实例" }],
      },
      result: { empty: false, text: '{"message":"已后台加载 Viewer"}' },
    },
  ],
  tools: [
    {
      empty: false,
      kind: "tool",
      label: "open_viewer_background",
      text: "后台加载 Viewer",
      usedInStep: true,
      parameters: [{ name: "studyInstanceUid", detail: "检查实例" }],
    },
  ],
  stepOutput: {
    text: "我来后台加载",
    decisions: [{ name: "open_viewer_background", argsText: "uid=1" }],
    empty: false,
  },
  stepResults: [],
};

const inputBreakdown = {
  task: { label: "本轮任务", text: "应前台打开 Viewer 并展示检查实例" },
  priorSteps: [],
  earlierTurns: [],
  rules: [{ empty: false, text: "系统提示词：优先前台交互" }],
  tools: [{ empty: false, kind: "tool", label: "open_viewer_background", text: "后台加载 Viewer" }],
};

test("旁挂材料摘要复用决策摘要并带输入预览", () => {
  const summary = summarizeHarnessSpaceMaterials({ decisionBreakdown, inputBreakdown });
  assert.match(summary.decision.reply, /后台加载/);
  assert.equal(summary.decision.calls[0].name, "open_viewer_background");
  assert.deepEqual(summary.stepUsedTools, ["open_viewer_background"]);
  assert.match(summary.input.task.text, /前台打开/);
  assert.equal(summary.input.rules.length, 1);
  assert.equal(summary.input.tools.length, 1);
  assert.equal(summary.input.priorSteps, 0);
});

test("提示词含三条口径与输入预览变量", () => {
  assert.match(DEFAULT_HARNESS_SPACE_SYSTEM, /动手改模型前，harness 侧是否还有低成本改进可试/);
  assert.match(DEFAULT_HARNESS_SPACE_SYSTEM, /# 其他节点再看/);
  assert.match(DEFAULT_HARNESS_SPACE_SYSTEM, /锚定本次错误/);
  assert.match(DEFAULT_HARNESS_SPACE_SYSTEM, /只算文本\/配置级/);
  assert.match(DEFAULT_HARNESS_SPACE_USER_TEMPLATE, /\{\{decisionJson\}\}/);
  assert.match(DEFAULT_HARNESS_SPACE_USER_TEMPLATE, /\{\{inputPreviewJson\}\}/);
  const prompt = buildHarnessSpacePrompt({
    issueBrief: "应前台打开，不要只后台加载",
    traceId: "tr-1",
    stepLabel: "步骤 2",
    decisionBreakdown,
    inputBreakdown,
  });
  assert.match(prompt.user, /应前台打开/);
  assert.match(prompt.user, /open_viewer_background/);
  assert.match(prompt.user, /前台交互/);
  assert.equal(prompt.system.includes("{{issueBrief}}"), false);
  assert.equal(prompt.user.includes("{{"), false);
});

test("判是必须带合法 secondary；其余情况必须为空", () => {
  const yes = parseHarnessSpaceResult(
    JSON.stringify({
      version: 3,
      decision: "yes",
      secondary: "prompt",
      reason: "输入超长且关键约束被淹没，精简/置顶该约束可能避免这次错",
    }),
  );
  assert.equal(yes.ok, true);
  assert.equal(yes.value.decision, "yes");
  assert.equal(yes.value.secondary, "prompt");

  const no = parseHarnessSpaceResult({
    version: 3,
    decision: "no",
    secondary: null,
    reason: "输入已精简，先改模型",
  });
  assert.equal(no.ok, true);
  assert.equal(no.value.secondary, null);

  for (const bad of [
    { version: 3, decision: "yes", secondary: null, reason: "缺次对象" },
    { version: 3, decision: "yes", secondary: "model", reason: "次对象不在四对象内" },
    { version: 3, decision: "yes", reason: "缺次对象字段" },
    { version: 3, decision: "no", secondary: "prompt", reason: "否不该带次对象" },
    { version: 3, decision: "unknown", secondary: "tool", reason: "证据不足不该带次对象" },
    { version: 3, decision: "na", reason: "本题无 na" },
  ]) {
    assert.equal(parseHarnessSpaceResult(bad).ok, false, JSON.stringify(bad));
  }
});

test("追问时先放行，secondary 待补；灌表单判是才带次对象", () => {
  const ask = parseHarnessSpaceResult({
    decision: "yes",
    reason: "",
    askUser: "请补充本步实际输入全文。",
  });
  assert.equal(ask.ok, true);
  assert.equal(ask.value.secondary, null);

  const form = applyHarnessSpaceAssistToForm({
    decision: "yes",
    secondary: "memory",
    reason: "取回触发词不匹配本次任务，调触发配置可能避免漏取",
  });
  assert.equal(form.applied, true);
  assert.equal(form.draft, "yes");
  assert.equal(form.secondary, "memory");
  assert.match(form.note, /触发/);

  const noForm = applyHarnessSpaceAssistToForm({
    decision: "no",
    secondary: null,
    reason: "输入已精简，先改模型",
  });
  assert.equal(noForm.applied, true);
  assert.equal(noForm.secondary, null);

  const blocked = applyHarnessSpaceAssistToForm(ask.value);
  assert.equal(blocked.applied, false);
  assert.equal(blocked.draft, "");
  assert.match(blocked.note, /需要补充/);
});

test("四对象清单固定", () => {
  assert.deepEqual(HARNESS_SPACE_OBJECTS, ["prompt", "skill", "tool", "memory"]);
});

test("提示词配置可读写并恢复默认", () => {
  const store = new Map();
  const storage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, value),
    removeItem: (key) => store.delete(key),
  };
  assert.equal(readHarnessSpacePromptConfig(storage).source, "default");
  writeHarnessSpacePromptConfig(storage, {
    system: "custom system",
    userTemplate: "custom {{issueBrief}}",
  });
  assert.equal(readHarnessSpacePromptConfig(storage).source, "local");
  assert.match(readHarnessSpacePromptConfig(storage).system, /custom system/);
  const restored = restoreHarnessSpacePromptConfig(storage);
  assert.equal(restored.source, "default");
  assert.equal(readHarnessSpacePromptConfig(storage).source, "default");
});
