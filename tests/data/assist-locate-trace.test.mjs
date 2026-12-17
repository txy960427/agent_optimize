import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_LOCATE_SYSTEM,
  DEFAULT_LOCATE_USER_TEMPLATE,
  buildLocatePrompt,
  extractJsonObject,
  parseLocateResult,
  resolveLocateFocus,
  summarizeTracesForAssist,
  normalizeLocateIssue,
  requireLocateIssue,
} from '@agent-optimize/shared/assist-locate-trace.mjs';

const traces = [
  { id: "t-a", input: "查选中", output: "没有选中", errorCount: 0, startTime: "2026-12-01T03:13:44Z", duration: 1.2, observationCount: 10 },
  { id: "t-b", input: "查选中", output: "选中 1 条", errorCount: 0, startTime: "2026-12-01T03:14:10Z", duration: 2.1, observationCount: 12 },
  { id: "t-c", input: "打开 Viewer", output: "已打开", errorCount: 1, startTime: "2026-12-01T03:15:00Z", duration: 4.7, observationCount: 22 },
];

test("能从代码块或混杂文本里抽出 JSON 对象", () => {
  assert.deepEqual(extractJsonObject('```json\n{"version":1}\n```'), { version: 1 });
  assert.deepEqual(extractJsonObject('说明如下：\n{"version":1,"askUser":null}\n完'), {
    version: 1,
    askUser: null,
  });
  assert.equal(extractJsonObject("没有大括号"), null);
  assert.equal(extractJsonObject("{不是json"), null);
});

test("合法结果解析后可聚焦；askUser 有值时不自动聚焦", () => {
  const raw = JSON.stringify({
    version: 1,
    tasks: [{ id: "T1", title: "查选中", traceIndexes: [1, 2], summary: "反复查选中" }],
    selectedTaskId: "T1",
    candidates: [
      {
        rank: 1,
        traceIndex: 2,
        traceId: "t-b",
        role: "first_unexpected",
        confidence: "medium",
        reason: "同问法第二条开始偏",
        evidence: ["output 首次给出选中条数"],
      },
    ],
    focus: { traceIndex: 2, traceId: "t-b", action: "select_and_scroll" },
    askUser: null,
    notes: "",
  });
  const parsed = parseLocateResult(raw, traces);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.focus.traceId, "t-b");
  assert.deepEqual(resolveLocateFocus(parsed.value, traces), {
    traceId: "t-b",
    traceIndex: 2,
    action: "select_and_scroll",
  });

  const asking = parseLocateResult(
    JSON.stringify({
      version: 1,
      tasks: [],
      selectedTaskId: null,
      candidates: [],
      focus: { traceIndex: 2, traceId: "t-b", action: "select_and_scroll" },
      askUser: "你要查的是打开 Viewer 还是查选中？",
      notes: "",
    }),
    traces,
  );
  assert.equal(asking.ok, true);
  assert.equal(resolveLocateFocus(asking.value, traces), null);
});

test("traceId 对不上时回退 traceIndex；都对不上则解析失败", () => {
  const byIndex = parseLocateResult(
    JSON.stringify({
      version: 1,
      tasks: [],
      selectedTaskId: null,
      candidates: [
        {
          rank: 1,
          traceIndex: 3,
          traceId: "wrong-id",
          role: "first_unexpected",
          confidence: "low",
          reason: "打开失败",
          evidence: [],
        },
      ],
      focus: { traceIndex: 3, traceId: "wrong-id", action: "select_and_scroll" },
      askUser: null,
      notes: "",
    }),
    traces,
  );
  assert.equal(byIndex.ok, true);
  assert.equal(byIndex.value.focus.traceId, "t-c");
  assert.equal(resolveLocateFocus(byIndex.value, traces)?.traceId, "t-c");

  const bad = parseLocateResult(
    JSON.stringify({
      version: 1,
      tasks: [],
      selectedTaskId: null,
      candidates: [],
      focus: { traceIndex: 99, traceId: "nope", action: "select_and_scroll" },
      askUser: null,
      notes: "",
    }),
    traces,
  );
  assert.equal(bad.ok, false);
  assert.match(bad.error, /无法对应/);
});

test("摘要列表带 1-based 序号与轻量信号字段，过长正文不截断", () => {
  const long = "字".repeat(400);
  const rows = summarizeTracesForAssist([
    {
      id: "x",
      input: long,
      output: long,
      errorCount: 2,
      warningCount: 1,
      loopCount: 3,
      duration: 4.5,
      toolNames: ["open_app", "open_app", "read_file"],
    },
  ]);
  assert.equal(rows[0].index, 1);
  assert.equal(rows[0].id, "x");
  assert.equal(rows[0].input, long);
  assert.equal(rows[0].output, long);
  assert.equal("truncation" in rows[0], false);
  assert.equal(rows[0].errorCount, 2);
  assert.equal(rows[0].warningCount, 1);
  assert.equal(rows[0].loopCount, 3);
  assert.equal(rows[0].duration, 4.5);
  assert.equal(rows[0].toolChain, "open_app ×2 → read_file");
  // 埋点总数仍不进摘要
  assert.equal(rows[0].observationCount, undefined);
});

test("缺信号字段时给零值不伪造；无工具调用不带 toolChain", () => {
  const rows = summarizeTracesForAssist([{ id: "y", input: "问", output: "答" }]);
  assert.equal(rows[0].errorCount, 0);
  assert.equal(rows[0].warningCount, 0);
  assert.equal(rows[0].loopCount, 0);
  assert.equal(rows[0].duration, null);
  assert.equal("toolChain" in rows[0], false);
});

test("摘要行再进一次摘要原样透传：工具链与材料编号不丢，序号重排", () => {
  const first = summarizeTracesForAssist([
    { id: "a", input: "问", output: "答", toolNames: ["open_app", "open_app"] },
    { id: "b", input: "问2", output: "答2", toolNames: ["read_file"] },
  ]);
  // 模拟定位流程：绑定材料编号后再装配（会再调一次摘要）。
  const bound = first.map((row) => ({ ...row, sourceId: "Rxxx_0001" }));
  const second = summarizeTracesForAssist([bound[1], bound[0]]);
  assert.equal(second[0].id, "b");
  assert.equal(second[0].index, 1, "重排后序号按新位置修正");
  assert.equal(second[0].toolChain, "read_file");
  assert.equal(second[0].sourceId, "Rxxx_0001");
  assert.equal(second[1].toolChain, "open_app ×2");
  assert.equal(second[1].sourceId, "Rxxx_0001");
});

test("默认提示词把概念与步骤分层放在 system，实例数据放在 user，JSON 约束单独成节", () => {
  assert.match(DEFAULT_LOCATE_SYSTEM, /# 概念/);
  assert.match(DEFAULT_LOCATE_SYSTEM, /# 排查步骤/);
  assert.match(DEFAULT_LOCATE_SYSTEM, /任务段/);
  assert.match(DEFAULT_LOCATE_SYSTEM, /第一条不符合预期/);
  assert.match(DEFAULT_LOCATE_SYSTEM, /# 示例/);
  assert.match(DEFAULT_LOCATE_SYSTEM, /# 输出格式/);
  assert.match(DEFAULT_LOCATE_SYSTEM, /"version":\s*2/);
  assert.equal(DEFAULT_LOCATE_SYSTEM.includes("{{issue}}"), false);

  assert.match(DEFAULT_LOCATE_USER_TEMPLATE, /\{\{issue\}\}/);
  assert.match(DEFAULT_LOCATE_USER_TEMPLATE, /\{\{traces_summary_json\}\}/);
  assert.equal(/\{\{symptom\}\}|\{\{expected\}\}/.test(DEFAULT_LOCATE_USER_TEMPLATE), false);
  assert.equal(/# 排查步骤|任务段定义/.test(DEFAULT_LOCATE_USER_TEMPLATE), false);

  const built = buildLocatePrompt({
    issue: "选中检查不对，应返回当前选中",
    sessionId: "sess-1",
    traces,
  });
  assert.equal(built.system, DEFAULT_LOCATE_SYSTEM);
  assert.match(built.user, /选中检查不对，应返回当前选中/);
  assert.match(built.user, /sess-1/);
  assert.match(built.user, /"index": 1/);
  assert.equal(/# 排查步骤/.test(built.user), false);

  const custom = buildLocatePrompt({
    issue: "x",
    sessionId: "s",
    traces,
    system: "只用自定义系统稿",
    userTemplate: "问题={{issue}};n={{n}}",
  });
  assert.equal(custom.system, "只用自定义系统稿");
  assert.equal(custom.user, "问题=x;n=3");
});

test("空的要查的问题不能组装进有效请求", () => {
  assert.equal(normalizeLocateIssue(""), "");
  assert.equal(normalizeLocateIssue("   "), "");
  assert.equal(normalizeLocateIssue("选中不对"), "选中不对");
  assert.equal(requireLocateIssue(""), "请填写要查的问题：哪里不对，以及你期望怎样。");
  assert.equal(requireLocateIssue("选中不对"), "");
});
