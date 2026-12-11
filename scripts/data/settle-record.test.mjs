// 结案弹窗：SOP 排查记录纯函数。先写失败测试。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

const server = await createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
  configFile: false,
  server: { middlewareMode: true },
  appType: "custom",
});

try {
  const { deskSettleRecord, formatSettleExport } = await server.ssrLoadModule(
    "/src/domain/decision-desk.ts",
  );

  const yes = { complete: "yes", precise: "yes", consistent: "yes" };

  test("deskSettleRecord 按 SOP 组装定位、问题、路径与结案，不含验证编辑字段", () => {
    const record = deskSettleRecord({
      submitted: true,
      verdicts: yes,
      answers: { E1: "yes", D2: "no" },
      gate: "yes",
      issueBrief: "我希望直接前台就打开",
      pending: "",
      decisionNotes: { E1: "运行条件可用", D2: "不该先查再开，应直接打开" },
      reviewMode: "llm",
      locationLabel: "步骤 1",
      modelLabel: "ChatOpenAI",
      sessionId: "sess-1",
      sessionTraceCount: 3,
      traceId: "trace-abc",
      traceStartTime: "2026-12-01T15:54:54.000Z",
      platform: "内网 Langfuse v4 API",
      inputSummary: "查询登记号后四位6498",
      outputSummary: "调用工具打开应用",
      stepCount: 2,
      toolOrder: ["pa_query_study", "open_viewer_background"],
    });

    assert.equal(record.badge, "形成候选 · 模型");
    assert.deepEqual(record.session, { id: "sess-1", traceCount: 3 });
    assert.equal(record.trace.id, "trace-abc");
    assert.equal(record.trace.stepCount, 2);
    assert.deepEqual(record.trace.toolOrder, [
      "pa_query_study",
      "open_viewer_background",
    ]);
    assert.equal(record.locate.stepLabel, "步骤 1");
    assert.equal(record.locate.modelLabel, "ChatOpenAI");
    assert.equal(record.issueBrief, "我希望直接前台就打开");
    assert.equal(record.reviewMode, "llm");
    assert.deepEqual(
      record.path.map((item) => [item.id, item.answerLabel, item.note]),
      [
        ["D1", "是", ""],
        ["E1", "是", "运行条件可用"],
        ["D2", "否", "不该先查再开，应直接打开"],
      ],
    );
    assert.equal(record.path[1].llmAssisted, true);
    assert.equal(record.outcome.kind, "candidate");
    assert.equal(record.outcome.name, "模型");
    assert.match(record.outcome.summary, /模型/);
    assert.equal("verification" in record, false);
    assert.equal("references" in record, false);
  });

  test("deskSettleRecord 待补结案不展示对象名，保留缺项说明", () => {
    const record = deskSettleRecord({
      submitted: true,
      verdicts: {
        complete: "unknown",
        precise: "unknown",
        consistent: "unknown",
      },
      answers: {},
      gate: "unknown",
      issueBrief: "缺材料",
      pending: "还缺状态字段",
      decisionNotes: { D1: "看不清" },
      reviewMode: "manual",
      locationLabel: "步骤 2",
      modelLabel: "未记录",
      sessionId: "",
      traceId: "t2",
      traceStartTime: "",
      platform: "本地",
      inputSummary: "",
      outputSummary: "",
      stepCount: 1,
      toolOrder: [],
    });
    assert.equal(record.badge, "待补材料");
    assert.equal(record.outcome.kind, "pending");
    assert.equal(record.outcome.name, "");
    assert.equal(record.outcome.missing, "还缺状态字段");
    assert.equal(record.path[0].llmAssisted, false);
  });

  test("formatSettleExport 输出可读摘要且不含验证计划标题", () => {
    const record = deskSettleRecord({
      submitted: true,
      verdicts: yes,
      answers: { D2: "no" },
      gate: "yes",
      issueBrief: "期望打开前台",
      pending: "",
      decisionNotes: {},
      reviewMode: "manual",
      locationLabel: "步骤 1",
      modelLabel: "m",
      sessionId: "s",
      traceId: "t",
      traceStartTime: "2026-01-01",
      platform: "本地",
      inputSummary: "in",
      outputSummary: "out",
      stepCount: 1,
      toolOrder: ["tool_a"],
    });
    const text = formatSettleExport(record);
    assert.match(text, /Session/);
    assert.match(text, /Trace/);
    assert.match(text, /期望打开前台/);
    assert.match(text, /模型/);
    assert.equal(text.includes("验证计划"), false);
    assert.equal(text.includes("原始记录"), false);
    // 无 secondary 不出「次优化」行
    assert.equal(record.secondary, undefined);
    assert.equal(text.includes("次优化"), false);
  });

  test("模型判断答否且旁挂判是时，结案记录带次优化对象并导出该行；非否不带", () => {
    const base = {
      submitted: true,
      verdicts: yes,
      answers: { D2: "no" },
      gate: "yes",
      issueBrief: "期望打开前台",
      pending: "",
      decisionNotes: {},
      reviewMode: "llm",
      locationLabel: "步骤 1",
      modelLabel: "m",
      sessionId: "s",
      traceId: "t",
      traceStartTime: "",
      platform: "本地",
      inputSummary: "",
      outputSummary: "",
      stepCount: 1,
      toolOrder: [],
    };
    const withSecondary = deskSettleRecord({
      ...base,
      secondary: { object: "prompt", note: "输入超长且关键约束被淹没，先精简/置顶该约束" },
    });
    assert.equal(withSecondary.secondary.object, "prompt");
    assert.equal(withSecondary.secondary.name, "Prompt");
    assert.match(withSecondary.secondary.note, /精简/);
    const text = formatSettleExport(withSecondary);
    assert.match(text, /次优化：Prompt —— 输入超长且关键约束被淹没/);
    assert.match(text, /主因仍是模型/);

    // 模型判断非否（答是）时即使误传 secondary 也不成立
    const notNo = deskSettleRecord({
      ...base,
      answers: { D2: "yes", H4: "yes" },
      secondary: { object: "tool", note: "误留" },
    });
    assert.equal(notNo.secondary, undefined);
    assert.equal(formatSettleExport(notNo).includes("次优化"), false);
  });
} finally {
  await server.close();
}
