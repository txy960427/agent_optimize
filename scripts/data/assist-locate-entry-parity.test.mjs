// 2-1 骨架抽取的特征测试：把 12 个入口（10 判断 + 2 定位）的守卫分支、
// 返回字段序、mock 链路逐入口钉死。先对现行代码全绿，再抽公共骨架；
// 骨架迁移后本文件必须保持全绿——这是「改结构不改行为」的入口级合同。
import test from "node:test";
import assert from "node:assert/strict";
import { loadConfig } from "../../services/api/config.mjs";
import {
  judgeGateInput,
  judgeHistoryInput,
  judgeHistoryActionInput,
  judgeAssemblyInput,
  judgeSelectionInput,
  judgeExecutionInput,
  judgeToolRuntimeInput,
  judgeEnvironmentInput,
  judgeDecisionInput,
  judgeHarnessSpaceInput,
  locateSessionTrace,
  locateTraceStep,
} from "../../services/api/assist-locate.mjs";

const credentials = {
  DATA_SOURCE: "export",
  ASSIST_LLM_MODE: "mock",
  ASSIST_LLM_MODEL: "mock-model",
};
const ISSUE = "打开 Viewer 应该在前台打开，实际却是后台加载，用户看不到界面";

// 10 个判断入口：界面名 → [入口函数, 最小可用材料入参]
const judges = {
  模型输入: [judgeGateInput, { breakdown: {} }],
  历史信息取回: [judgeHistoryInput, { historyBreakdown: {}, historyActionBreakdown: {} }],
  历史取回发起: [judgeHistoryActionInput, { historyActionBreakdown: {} }],
  "Prompt 装配": [judgeAssemblyInput, { breakdown: {}, structure: [] }],
  "Skill 选用": [judgeSelectionInput, { selectionBreakdown: {} }],
  工具侧: [judgeExecutionInput, { breakdown: {} }],
  工具运行条件: [judgeToolRuntimeInput, { toolRuntimeBreakdown: {} }],
  运行条件: [judgeEnvironmentInput, { environmentRecords: [] }],
  模型判断: [judgeDecisionInput, { breakdown: {} }],
  "harness 优化空间": [judgeHarnessSpaceInput, { decisionBreakdown: {}, inputBreakdown: {} }],
};

const sessionTraces = [
  {
    id: "t-a",
    input: "查选中检查",
    output: "当前没有选中",
    errorCount: 0,
    startTime: "2026-12-01T03:13:44Z",
    duration: 1.1,
    observationCount: 8,
  },
  {
    id: "t-b",
    input: "查选中检查",
    output: "选中了错误的检查",
    errorCount: 1,
    startTime: "2026-12-01T03:14:10Z",
    duration: 2.2,
    observationCount: 14,
  },
];
const assistSteps = [
  {
    index: 1,
    name: "打开 Viewer",
    toolNames: ["viewer"],
    textPreview: "已在后台打开",
    handoffPreview: "viewer: 已在后台打开",
  },
];

test("10 个判断入口：未配置时 disabled，文案统一为「辅助判断」", async () => {
  const config = loadConfig({ DATA_SOURCE: "export" });
  for (const [label, [fn, materials]] of Object.entries(judges)) {
    const result = await fn({ config, issueBrief: ISSUE, traceId: "t-1", ...materials });
    assert.equal(result.ok, false, `${label} 应返回 ok:false`);
    assert.equal(result.code, "disabled", `${label} 应返回 disabled`);
    assert.match(result.error, /辅助判断尚未配置/, `${label} 文案应为辅助判断`);
  }
});

test("10 个判断入口：缺 traceId 时 bad_request 且文案一致", async () => {
  const config = loadConfig(credentials);
  for (const [label, [fn, materials]] of Object.entries(judges)) {
    const result = await fn({ config, issueBrief: ISSUE, ...materials });
    assert.equal(result.ok, false, `${label} 应返回 ok:false`);
    assert.equal(result.code, "bad_request", `${label} 应返回 bad_request`);
    assert.equal(result.error, "缺少 traceId。", `${label} 缺 traceId 文案`);
  }
});

test("10 个判断入口：mock 链路走通且返回字段序一致", async () => {
  const config = loadConfig(credentials);
  for (const [label, [fn, materials]] of Object.entries(judges)) {
    const result = await fn({ config, issueBrief: ISSUE, traceId: "t-1", ...materials });
    assert.equal(result.ok, true, `${label} mock 应走通`);
    assert.deepEqual(
      Object.keys(result),
      ["ok", "mode", "model", "value", "citationContext", "timings", "usage", "raw", "prompt"],
      `${label} 返回字段序`,
    );
    assert.equal(typeof result.raw, "string", `${label} raw 应为字符串`);
    assert.equal(typeof result.value, "object", `${label} value 应为对象`);
    assert.ok(result.prompt?.system && result.prompt?.user, `${label} 应捕获提示词`);
  }
});

test("定位·会话：守卫文案为「辅助定位」，缺 sessionId / 空 traces 分开报", async () => {
  const off = loadConfig({ DATA_SOURCE: "export" });
  const disabled = await locateSessionTrace({
    config: off, sessionId: "s1", issue: "不对", traces: sessionTraces,
  });
  assert.equal(disabled.code, "disabled");
  assert.match(disabled.error, /辅助定位尚未配置/);

  const config = loadConfig(credentials);
  const noSession = await locateSessionTrace({ config, issue: "不对", traces: sessionTraces });
  assert.equal(noSession.code, "bad_request");
  assert.equal(noSession.error, "缺少 sessionId。");

  const noTraces = await locateSessionTrace({ config, sessionId: "s1", issue: "不对", traces: [] });
  assert.equal(noTraces.code, "not_found");
  assert.equal(noTraces.error, "当前会话没有可定位的 Trace。");

  const okResult = await locateSessionTrace({
    config, sessionId: "s1", issue: "选中检查不对，应返回当前选中", traces: sessionTraces,
  });
  assert.equal(okResult.ok, true);
  assert.deepEqual(
    Object.keys(okResult),
    ["ok", "mode", "model", "value", "citationContext", "prompt", "timings", "usage", "raw"],
  );
});

test("定位·步骤：守卫文案为「辅助定位」，缺 traceId / 空 steps 分开报", async () => {
  const off = loadConfig({ DATA_SOURCE: "export" });
  const disabled = await locateTraceStep({
    config: off, traceId: "t-1", issue: "不对", steps: assistSteps,
  });
  assert.equal(disabled.code, "disabled");
  assert.match(disabled.error, /辅助定位尚未配置/);

  const config = loadConfig(credentials);
  const noTrace = await locateTraceStep({ config, issue: "不对", steps: assistSteps });
  assert.equal(noTrace.code, "bad_request");
  assert.equal(noTrace.error, "缺少 traceId。");

  const noSteps = await locateTraceStep({ config, traceId: "t-1", issue: "不对", steps: [] });
  assert.equal(noSteps.code, "not_found");
  assert.equal(noSteps.error, "当前 Trace 没有可定位的步骤。");

  const okResult = await locateTraceStep({
    config, traceId: "t-1", issue: "打开 Viewer 没有出现在前台", steps: assistSteps,
    requestPreview: "打开 Viewer", outputPreview: "已在后台打开",
  });
  assert.equal(okResult.ok, true);
  assert.deepEqual(
    Object.keys(okResult),
    ["ok", "mode", "model", "value", "citationContext", "prompt", "timings", "usage", "raw"],
  );
});
