import assert from "node:assert/strict";
import test from "node:test";
import * as service from "../../services/api/assist-locate.mjs";
import { loadConfig } from "../../services/api/config.mjs";
import { readNodePromptOverride } from "@agent-optimize/shared/assist-node-prompt.mjs";

const config = loadConfig({
  DATA_SOURCE: "export", ASSIST_LLM_MODE: "mock", ASSIST_LLM_MODEL: "contract-test",
});
const nodes = [
  ["D1", "Gate", "gate"], ["H1", "History", "history"], ["H2", "Assembly", "assembly"],
  ["H3", "Selection", "selection"], ["H4", "Execution", "execution"], ["D2", "Decision", "decision"],
  ["D2S", "HarnessSpace", "harness-space"], ["E1", "Environment", "environment"],
];
const context = {
  issueBrief: "应完成配置修改并保存",
  sessionId: "session-contract",
  traceId: "trace-contract",
  stepLabel: "修改配置", stepIndex: 3, stepCount: 4, observationName: "配置助手",
  traceStepsJson: [{ index: 3, label: "修改配置", agentName: "配置助手", isCurrent: true }],
  sessionNeighborsJson: [{ traceId: "trace-before", time: "2026-12-01", relative: "before", stepCount: 2 }],
  cascadePriorJson: [{ nodeId: "D1", label: "输入", decision: "no", reason: "缺少必要约束" }],
};

for (const [nodeId, name, file] of nodes) {
  const mod = await import(`@agent-optimize/shared/assist-${file}.mjs`);
  const judge = service[`judge${name}Input`];
  const parse = mod[`parse${name}Result`];
  const apply = mod[`apply${name}AssistToForm`];

  test(`${nodeId} 服务调用保留公共上下文与完整材料，输出遵守同一合同`, async () => {
    const longText = "完整材料".repeat(1500) + "材料尾部标记";
    // 同一材料包覆盖七节点的原生槽位，用尾标记检测任何意外截断。
    const materials = {
      taskFeedback: { task: { text: longText } }, rules: [longText], historyRelated: [],
      tools: [{ kind: "tool", label: "save_config", text: longText }],
      history: [{ text: longText }], knowledge: [], taskState: [],
      assembly: { specText: longText, slots: [] },
      selection: { scene: "直连工具", calls: [{ name: "save_config", argsText: longText }] },
      calls: [{ name: "save_config", argsText: longText, resultText: longText }],
      decision: { reply: longText, calls: [] }, items: [{ name: "运行条件", text: longText }],
    };
    const verdict = nodeId === "D2S"
      ? { version: 2, decision: "yes", secondary: "prompt", reason: "材料支持本节点结论", selectionFault: null, askUser: null }
      : { version: 2, decision: "yes", reason: "材料支持本节点结论", selectionFault: null, askUser: null };
    let captured;
    const judged = await judge({
      config, ...context, materials,
      chat: async (_config, prompt) => {
        captured = prompt;
        return { mock: false, text: JSON.stringify(verdict) };
      },
    });
    assert.equal(judged.ok, true);
    assert.equal(judged.value.decision, "yes");
    assert.equal(judged.value.reason, verdict.reason);
    assert.equal(judged.value.selectionFault, null);
    assert.equal(judged.value.askUser, null);
    if (nodeId === "D2S") {
      assert.equal(judged.value.secondary, "prompt");
    }
    for (const text of ["session-contract", "trace-contract", "缺少必要约束", longText]) {
      assert.ok(captured.user.includes(text), `${nodeId} 未保留 ${text.slice(0, 25)}`);
    }
    assert.match(captured.user, /当前第 3\/|本 Trace 位置/);
    assert.match(captured.user, /同 Session/);
    assert.doesNotMatch(captured.user, /## 判断标准/);
    assert.match(captured.system, /# 排查步骤|# 概念/);
    assert.doesNotMatch(captured.user, /\{\{\w+\}\}/);
    if (nodeId === "D1") {
      assert.doesNotMatch(captured.user, /## 本步背景（通用只读）/);
    } else {
      assert.match(captured.user, /## 本步背景（通用只读）/);
      assert.match(captured.system, /本步背景（通用只读）/);
    }
  });

  test(`${nodeId} 单点配置可供级联读取，且覆盖实际 system/user`, async () => {
    const storage = {
      values: new Map(),
      getItem(key) { return this.values.get(key) ?? null; },
      setItem(key, value) { this.values.set(key, value); },
      removeItem(key) { this.values.delete(key); },
    };
    assert.equal(readNodePromptOverride(storage, nodeId), undefined);
    mod[`write${name}PromptConfig`](storage, {
      system: `${nodeId} 自定义 SOP`,
      userTemplate: "{{issueBrief}}\n{{traceStepsJson}}\n{{sessionNeighborsJson}}\n{{cascadePriorJson}}",
    });
    const override = readNodePromptOverride(storage, nodeId);
    assert.equal(override.system, `${nodeId} 自定义 SOP`);
    await judge({
      config, ...context, materials: {}, ...override,
      chat: async (_config, prompt) => {
        assert.ok(prompt.system.startsWith(override.system));
        assert.match(prompt.system, /# 来源引用说明/);
        assert.ok(prompt.user.includes(context.issueBrief));
        assert.match(prompt.user, /同 Session|trace-before/);
        assert.ok(prompt.user.includes("缺少必要约束"));
        return { mock: false, text: JSON.stringify({ decision: "unknown", reason: "需补充材料" }) };
      },
    });
    mod[`restore${name}PromptConfig`](storage);
    assert.equal(readNodePromptOverride(storage, nodeId), undefined);
  });

  test(`${nodeId} 追问不灌表单；拆掉「不适用」后各节点均不再接受 na`, () => {
    const parsed = parse({ decision: "yes", reason: "", askUser: "请补充运行记录。" });
    assert.equal(parsed.ok, true);
    const form = apply(parsed.value);
    assert.equal(form.applied, false);
    assert.equal(form.draft ?? form.gateDraft, "");
    assert.match(form.note ?? form.gateNote, /请补充运行记录/);
    assert.equal(parse({ decision: "na", reason: "不适用" }).ok, false);
  });
}

test("H3 否归 Skill；selectionFault 恒为 null；说明正确仍选错用 unknown + askUser 暂停", async () => {
  for (const [decision, askUser] of [
    ["no", null],
    ["unknown", "说明正确，请回查输入与模型决策。"],
  ]) {
    const judged = await service.judgeSelectionInput({
      config, ...context, materials: {},
      chat: async () => ({ mock: false, text: JSON.stringify({
        decision, selectionFault: "skill", askUser, reason: "区分来源说明与模型选用",
      }) }),
    });
    assert.equal(judged.ok, true);
    assert.equal(judged.value.decision, decision);
    assert.equal(judged.value.selectionFault, null);
    assert.equal(judged.value.askUser, askUser);
  }
});
