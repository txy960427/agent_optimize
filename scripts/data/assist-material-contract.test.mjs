import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
import { summarizeGateMaterials } from "@agent-optimize/shared/assist-gate.mjs";
import { summarizeSelectionMaterials } from "@agent-optimize/shared/assist-selection.mjs";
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

test("公共材料：顶层工具定义与完整 JSON Schema 到达三个判断节点", () => {
  const b = desk.deskInputBreakdown(input);
  assert.equal(b.tools[0].label, "save_config");
  assert.deepEqual(b.tools[0].schema, schema);
  assert.equal(b.tools[0].sourcePath, "input.tools[0]");
  assert.deepEqual(summarizeGateMaterials(b).tools[0].schema, schema);
  assert.deepEqual(summarizeAssemblyMaterials(b).tools[0].schema, schema);
  assert.deepEqual(
    summarizeSelectionMaterials(
      desk.deskDirectToolSelectionBreakdown({ input, output }),
    ).tools[0].schema,
    schema,
  );
  assert.deepEqual(
    summarizeDecisionMaterials(desk.deskDecisionBreakdown({ input, output }))
      .tools[0].schema,
    schema,
  );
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
