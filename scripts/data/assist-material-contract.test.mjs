import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
import { summarizeGateMaterials } from "@agent-optimize/shared/assist-gate.mjs";
import { summarizeDecisionMaterials } from "@agent-optimize/shared/assist-decision.mjs";
import { summarizeExecutionMaterials } from "@agent-optimize/shared/assist-execution.mjs";
import { summarizeAssemblyMaterials } from "@agent-optimize/shared/assist-assembly.mjs";
const server = await createServer({
  root: new URL("../../apps/web", import.meta.url).pathname.replace(
    /^\/([A-Z]:)/i,
    "$1",
  ),
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});
const desk = await server.ssrLoadModule("/src/domain/decision-desk.ts");
await server.close();
const schema = {
  type: "object",
  required: ["mode"],
  properties: {
    mode: { type: "string", enum: ["list", "grid"] },
    options: {
      type: "object",
      properties: { limit: { type: "integer", minimum: 1 } },
    },
  },
};
const input = {
  messages: [
    { role: "system", content: "RULE" },
    { role: "user", content: "TASK" },
  ],
  tools: [
    {
      type: "function",
      function: {
        name: "save_config",
        description: "保存配置",
        parameters: schema,
      },
    },
  ],
};
const output = {
  messages: [
    {
      role: "assistant",
      content: "",
      tool_calls: [
        {
          id: "call-a",
          function: { name: "save_config", arguments: '{"mode":"list"}' },
        },
      ],
    },
  ],
};

test("公共材料：目录全量到达判断节点，完整 Schema 只随本条 Trace 用到的工具；装配节点只给本步用到的工具带 Schema", () => {
  const b = desk.deskInputBreakdown(input);
  assert.equal(b.tools[0].label, "save_config");
  assert.deepEqual(b.tools[0].schema, schema);
  assert.equal(b.tools[0].sourcePath, "input.tools[0]");
  // 总问（模型输入）：没用到的工具只留名字+描述（不截断描述），不带 Schema
  const gateUnused = summarizeGateMaterials(b).tools[0];
  assert.equal(gateUnused.label, "save_config");
  assert.equal(gateUnused.text, "保存配置");
  assert.equal("schema" in gateUnused, false);
  // 本步用到过的工具保留完整 Schema
  const gateUsed = summarizeGateMaterials(b, {
    stepOutput: { decisions: [{ name: "save_config", argsText: '{"mode":"list"}' }] },
  }).tools[0];
  assert.equal(gateUsed.usedInStep, true);
  assert.deepEqual(gateUsed.schema, schema);
  // 装配节点：未用到的工具不重复带完整 Schema（名字+描述全文仍在，不是截断）
  const assemblyUnused = summarizeAssemblyMaterials(b).tools[0];
  assert.equal(assemblyUnused.label, "save_config");
  assert.equal(assemblyUnused.text, "保存配置");
  assert.equal("schema" in assemblyUnused, false);
  // 本步用到的工具保留完整 Schema
  const usedInput = {
    ...input,
    messages: [
      ...input.messages,
      {
        role: "assistant",
        content: "",
        tool_calls: [
          { id: "call-a", function: { name: "save_config", arguments: '{"mode":"list"}' } },
        ],
      },
    ],
  };
  const assemblyUsed = summarizeAssemblyMaterials(
    desk.deskInputBreakdown(usedInput),
  ).tools[0];
  assert.equal(assemblyUsed.usedInRound, true);
  assert.deepEqual(assemblyUsed.schema, schema);
  // 模型判断：本步调用过的工具（usedInStep）保留完整 Schema
  assert.deepEqual(
    summarizeDecisionMaterials(desk.deskDecisionBreakdown({ input, output }))
      .tools[0].schema,
    schema,
  );
  // 模型判断：参数摘要与 Schema 同规则——没用过的工具只有名字+描述，用过的才带
  const twoTools = {
    ...input,
    tools: [
      ...input.tools,
      {
        type: "function",
        function: { name: "other_tool", description: "另一个工具", parameters: schema },
      },
    ],
  };
  const decisionTools = summarizeDecisionMaterials(
    desk.deskDecisionBreakdown({ input: twoTools, output }),
  ).tools;
  const decisionUsed = decisionTools.find((item) => item.label === "save_config");
  const decisionUnused = decisionTools.find((item) => item.label === "other_tool");
  assert.equal("paramsNote" in decisionUsed, true);
  assert.deepEqual(decisionUsed.schema, schema);
  assert.equal("paramsNote" in decisionUnused, false);
  assert.equal("schema" in decisionUnused, false);
  assert.deepEqual(
    summarizeExecutionMaterials(desk.deskExecutionBreakdown({ input, output }))
      .calls[0].catalogSchema,
    schema,
  );
});
test("完整证据：多条消息不会被摘要函数压成最后一条", () => {
  const text = JSON.stringify({
    messages: [
      { role: "user", content: "FIRST_RECORD" },
      { role: "assistant", content: "LAST_RECORD" },
    ],
  });
  const m = summarizeGateMaterials({ rules: [{ text, empty: false }] });
  assert.match(m.rules[0], /FIRST_RECORD/);
  assert.match(m.rules[0], /LAST_RECORD/);
});
test("工具返回：明确不同的 call id 不可凭工具名或唯一剩余记录配对", () => {
  const result = desk.deskExecutionBreakdown({
    input,
    output,
    stepResults: [
      {
        id: "o-b",
        name: "tools",
        text: JSON.stringify({
          messages: [
            {
              role: "tool",
              name: "save_config",
              tool_call_id: "call-b",
              content: "OTHER",
            },
          ],
        }),
      },
    ],
  });
  assert.equal(result.calls[0].result, null);
  assert.equal(result.orphanResults.length, 1);
});
test("工具返回：缺少 call id 时只能用唯一同名记录配对", () => {
  const result = desk.deskExecutionBreakdown({
    input,
    output,
    stepResults: [{ id: "o-a", name: "other_tool", text: "OTHER" }],
  });
  assert.equal(result.calls[0].result, null);
  const matching = desk.deskExecutionBreakdown({
    input,
    output,
    stepResults: [{ id: "o-a", name: "save_config", text: "OK" }],
  });
  assert.equal(matching.calls[0].result.text, "OK");
});
test("装配：保留实际消息顺序与角色，固定分类栏不能冒充原始装配", () => {
  const a = desk.deskAssemblyStructure(desk.deskInputBreakdown(input));
  const b = desk.deskAssemblyStructure(
    desk.deskInputBreakdown({
      ...input,
      messages: [...input.messages].reverse(),
    }),
  );
  assert.deepEqual(
    a.actualMessages.map((x) => x.role),
    ["system", "user"],
  );
  assert.notDeepEqual(a.actualMessages, b.actualMessages);
});
test("模型输入：执行后的对照材料有明确标记，不冒充模型收到的信息", () => {
  const m = summarizeGateMaterials(desk.deskInputBreakdown(input), {
    stepOutput: desk.deskStepOutput(output),
    stepResults: [{ name: "save_config", text: "AFTER" }],
  });
  assert.equal(
    m.taskFeedback.currentStep.materialRole,
    "comparison_after_model",
  );
  assert.equal(m.taskFeedback.task.text, "TASK");
});
test("环境：间接线索保留来源和作用范围", () => {
  const e = desk.deskEnvironmentBreakdown({
    stepObservations: [
      {
        id: "env-a",
        name: "runtime",
        level: "ERROR",
        statusMessage: "permission denied",
      },
    ],
    traceObservations: [
      {
        id: "env-b",
        name: "other",
        level: "ERROR",
        statusMessage: "other error",
      },
    ],
  });
  assert.equal(e.records[0].scope, "step");
  assert.equal(e.records[0].sourcePath, "observation:env-a");
  assert.equal(e.records[1].scope, "trace");
});
