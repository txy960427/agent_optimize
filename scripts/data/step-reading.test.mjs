import test from "node:test";
import assert from "node:assert/strict";
import {
  definitionFor,
  historyEntries,
  isBlankPayload,
  parameterNames,
  parsePayload,
  promptSections,
  reasoningText,
  skillHeading,
  systemPromptText,
  systemSections,
  toolCatalog,
} from '@agent-optimize/shared/step-reading.mjs';

test("系统提示词按标题和括号条目拆开，没有标题时保留第一行", () => {
  assert.deepEqual(
    promptSections("【角色】影像助手\n负责打开数据\n\n【约束】查询前必须带登记号"),
    [
      { title: "角色", body: "影像助手\n负责打开数据" },
      { title: "约束", body: "查询前必须带登记号" },
    ],
  );
  assert.deepEqual(promptSections("# 角色\n打开检查"), [
    { title: "角色", body: "打开检查" },
  ]);
  assert.deepEqual(promptSections("只有一行说明"), [
    { title: "只有一行说明", body: "只有一行说明" },
  ]);
  assert.equal(promptSections("第一行\n后面还有正文")[1].title, "其余原文");
  assert.deepEqual(
    promptSections("You are an assistant.\n\n**Retrieval Guidelines**\nUse pagination.\n\nTool Selection\nPrefer open_viewer."),
    [
      { title: "上文", body: "You are an assistant." },
      { title: "Retrieval Guidelines", body: "Use pagination." },
      { title: "Tool Selection", body: "Prefer open_viewer." },
    ],
  );
});

test("工具说明按名称从输入定义里取，历史消息不重复任务原文", () => {
  const input = [
    { role: "system", content: "【约束】先看工作区" },
    { role: "user", content: "更早的一句" },
    { role: "tool", tool_call_id: "c1", name: "lookup", content: "上一轮结果" },
    { role: "user", content: "打开登记号 6498" },
    {
      role: "tool",
      content: {
        type: "function",
        function: {
          name: "get_workspace_status",
          description: "读取当前工作区状态",
          parameters: { properties: { studyInstanceUid: {} } },
        },
      },
    },
  ];
  assert.equal(systemPromptText(input), "【约束】先看工作区");
  assert.deepEqual(systemSections(input).map((section) => section.title), ["约束"]);
  const catalog = toolCatalog(input);
  assert.equal(definitionFor(catalog, "get_workspace_status").description, "读取当前工作区状态");
  assert.deepEqual(parameterNames(definitionFor(catalog, "get_workspace_status").parameters), ["studyInstanceUid"]);
  const history = historyEntries(input, "打开登记号 6498", [
    { index: 1, executions: [{ call: { id: "c1" } }] },
  ]);
  assert.deepEqual(
    history.map((entry) => [entry.label, entry.name, entry.stepLabel, entry.text]),
    [
      ["用户", "", "", "更早的一句"],
      ["工具返回", "lookup", "步骤 1 的返回", "上一轮结果"],
    ],
  );
});

test("空返回和思考文本可以单独认出来", () => {
  assert.equal(isBlankPayload({ studies: [], note: "" }), true);
  assert.equal(isBlankPayload({ totalStudyCount: 0 }), false);
  assert.equal(isBlankPayload("[]"), true);
  assert.equal(
    reasoningText({ kwargs: { additional_kwargs: { reasoning_content: "先按性别查" } } }),
    "先按性别查",
  );
  assert.equal(reasoningText({ content: "直接回复" }), "");
});

test("返回值能解析就按字段，像 JSON 但解析失败时标明", () => {
  assert.equal(parsePayload('{"a":1}').kind, "fields");
  assert.equal(parsePayload("{不是json").kind, "invalid");
  assert.equal(parsePayload("普通文本").kind, "text");
  assert.equal(skillHeading("# 打开检查\n步骤"), "打开检查");
  assert.equal(skillHeading('{"name":"x"}'), "");
});
