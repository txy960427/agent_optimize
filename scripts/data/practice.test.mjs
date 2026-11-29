import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../web/node_modules/vite/dist/node/index.js";
import { createExportStore } from "../../server/export-store.mjs";
const server = await createServer({
  root: new URL("../../web/", import.meta.url).pathname.replace(
    /^\/([A-Z]:)/i,
    "$1",
  ),
  configFile: false,
  server: { middlewareMode: true },
  appType: "custom",
});
try {
  const { keepAnswersBefore, associatedModels, resetDecisions, practiceState } =
    await server.ssrLoadModule("/src/domain/practice.ts");
  const { newInvestigation } = await server.ssrLoadModule(
    "/src/domain/data.ts",
  );
  const { contextGroup } = await server.ssrLoadModule("/src/api/realData.ts");
  const trace = await createExportStore().detail(
    "57c4084a5554aa917049a6be681df62a",
  );
  test("非安全上下文（内网IP http）没有crypto.randomUUID时仍能创建排查记录", () => {
    const original = globalThis.crypto;
    // 浏览器在 http://10.x 等非安全上下文只暴露 getRandomValues，没有 randomUUID。
    Object.defineProperty(globalThis, "crypto", {
      configurable: true,
      value: { getRandomValues: (arr) => original.getRandomValues(arr) },
    });
    try {
      const inv = newInvestigation(trace.id, [], "", "");
      assert.match(inv.id, /^inv-[0-9a-f-]{36}$/);
      const other = newInvestigation(trace.id, [], "", "");
      assert.notEqual(inv.id, other.id);
    } finally {
      Object.defineProperty(globalThis, "crypto", {
        configurable: true,
        value: original,
      });
    }
  });
  test("提交新节点保留已走路径；改判先前节点清除后续答案", () => {
    const inv = newInvestigation(trace.id, [], "", "");
    inv.verdicts = { complete: "no", precise: "yes", consistent: "yes" };
    inv.answers = { H1: "na" };
    inv.decisionNotes = { H1: "当前无需历史" };
    assert.deepEqual(keepAnswersBefore(inv, "H2").answers, { H1: "na" });
    inv.answers = { H1: "na", H2: "yes", H3: "na", H4: "no" };
    assert.deepEqual(keepAnswersBefore(inv, "H2").answers, { H1: "na" });
    assert.deepEqual(keepAnswersBefore(inv, "H1").answers, {});
  });
  test("上下文分组：带tool_call_id的执行反馈归feedback，schema说明归tools", () => {
    const model = trace.observations.find(
      (o) => o.id === "58c0bfb7499f9b0e",
    );
    const messages = model.input;
    // 真实内网形态：步骤2输入35条=1 system+1 user+1 assistant+32 tool，
    // 其中31条role=tool实为工具schema说明（content={type:function}，无tool_call_id），
    // 1条为真实执行反馈（带tool_call_id）。分组不能按role=tool一刀切。
    const feedback = messages.filter(
      (m, i) => contextGroup(m, i, messages) === "feedback",
    );
    const toolDefs = messages.filter(
      (m, i) => contextGroup(m, i, messages) === "tools",
    );
    // feedback组=1条assistant动作请求（带tool_calls）+1条真实执行反馈（带tool_call_id）。
    assert.equal(feedback.length, 2, "动作请求+执行反馈归feedback组");
    assert.equal(
      feedback.filter((m) => typeof m.tool_call_id === "string").length,
      1,
      "仅1条真实执行反馈带tool_call_id",
    );
    assert.equal(toolDefs.length, 31, "schema说明归工具与技能说明组");
    assert(
      toolDefs.every((m) => !m.tool_call_id),
      "工具schema说明不带tool_call_id",
    );
  });
  test("跨步骤模型关联依实际tool_call_id，辅助调用不混入主步骤", () => {
    const inv = newInvestigation(trace.id, [], "", "");
    // 语义树规则1：D1候选=本步决策调用+同agent接收本步动作反馈的后续调用；
    // 子agent决策不混入（通过跳转线索下钻），辅助调用不混入。
    assert.deepEqual(
      associatedModels(trace, inv).map((x) => [x.model.id, x.step, x.own]),
      [
        ["0ff59bea3601a125", 1, true],
        ["58c0bfb7499f9b0e", 2, false],
      ],
    );
    inv.loop = 2;
    assert.deepEqual(
      associatedModels(trace, inv).map((x) => [x.model.id, x.own]),
      [["58c0bfb7499f9b0e", true]],
    );
    // 无语义树（旧导出兼容路径）：保留 tool_call_id 跨步骤关联行为。
    const legacy = { ...trace, semanticTree: null };
    const inv2 = newInvestigation(trace.id, [], "", "");
    assert.deepEqual(
      associatedModels(legacy, inv2).map((x) => [x.model.id, x.step]),
      [
        ["0ff59bea3601a125", 1],
        ["58c0bfb7499f9b0e", 2],
      ],
    );
  });
  test("上游改变归档人工判断与验证结果，保留现有记录格式", () => {
    const inv = newInvestigation(trace.id, [], "现象", "预期");
    inv.answers = { H1: "no" };
    inv.verificationResult = "原验证";
    const reset = resetDecisions(inv, "改变关联调用");
    assert.deepEqual(reset.answers, {});
    assert.equal(reset.verificationResult, "");
    assert(reset.history[0].includes("原验证"));
    assert.equal(practiceState(inv).stepChecks[1].expected, "预期");
  });
} finally {
  await server.close();
}
