// 证据台第一阶段：工作区只呈现当前路线，不铺开分叉图。先写失败测试。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../web/node_modules/vite/dist/node/index.js";

const server = await createServer({
  root: new URL("../../web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
  configFile: false,
  server: { middlewareMode: true },
  appType: "custom",
});

const yes = { complete: "yes", precise: "yes", consistent: "yes" };
const no = { ...yes, complete: "no" };
const blankNotes = { complete: "", precise: "", consistent: "" };

try {
  const {
    deskSurface,
    deskSubmitError,
    deskEvidence,
    deskContrast,
    EMPTY_GROUP,
    EMPTY_ENVIRONMENT,
    EMPTY_CONTRAST,
  } = await server.ssrLoadModule("/src/domain/decision-desk.ts");

  test("未提交时停在模型输入，轨迹只有这一问，工作区没有分叉图", () => {
    const surface = deskSurface({
      submitted: false,
      verdicts: { complete: "", precise: "", consistent: "" },
      answers: {},
    });
    assert.equal(surface.panel, "criteria");
    assert.equal(surface.nodeId, "D1");
    assert.equal(surface.candidateId, null);
    assert.equal(surface.stopped, false);
    assert.equal(surface.graphOnWorkingSurface, false);
    assert.deepEqual(
      surface.trail.map((item) => [item.id, item.state, item.title]),
      [["D1", "current", "节点 1 · 模型输入"]],
    );
  });

  test("没有决策模型时从工具执行开始，轨迹不含模型输入", () => {
    const surface = deskSurface({
      submitted: false,
      verdicts: { complete: "", precise: "", consistent: "" },
      answers: {},
      entry: "H4",
    });
    assert.equal(surface.panel, "node");
    assert.equal(surface.nodeId, "H4");
    assert.deepEqual(
      surface.trail.map((item) => item.id),
      ["H4"],
    );
    assert.equal(surface.trail[0].state, "current");
    assert.equal(surface.graphOnWorkingSurface, false);
  });

  test("三项都满足后只走到模型判断，不出现历史取回", () => {
    const surface = deskSurface({ submitted: true, verdicts: yes, answers: {} });
    assert.equal(surface.panel, "node");
    assert.equal(surface.nodeId, "D2");
    assert.equal(surface.stopped, false);
    assert.deepEqual(
      surface.trail.map((item) => [item.id, item.state, item.answer ?? ""]),
      [
        ["D1", "answered", "yes"],
        ["D2", "current", ""],
      ],
    );
  });

  test("任一项不满足后只走到历史取回，不预列后续分叉", () => {
    const surface = deskSurface({ submitted: true, verdicts: no, answers: {} });
    assert.equal(surface.nodeId, "H1");
    assert.deepEqual(
      surface.trail.map((item) => [item.id, item.state]),
      [
        ["D1", "answered"],
        ["H1", "current"],
      ],
    );
    assert.equal(surface.trail[0].answer, "no");
  });

  test("模型输入证据不足时停在原节点，不产生候选", () => {
    const surface = deskSurface({
      submitted: true,
      verdicts: { complete: "unknown", precise: "yes", consistent: "yes" },
      answers: { H1: "no" },
    });
    assert.equal(surface.panel, "criteria");
    assert.equal(surface.nodeId, "D1");
    assert.equal(surface.stopped, true);
    assert.equal(surface.candidateId, null);
    assert.deepEqual(
      surface.trail.map((item) => [item.id, item.state]),
      [["D1", "stopped"]],
    );
  });

  test("后续节点证据不足时停住，旧分支答案不进入轨迹", () => {
    const surface = deskSurface({
      submitted: true,
      verdicts: yes,
      answers: { D2: "unknown", E1: "yes", H1: "no" },
    });
    assert.equal(surface.stopped, true);
    assert.equal(surface.nodeId, "D2");
    assert.equal(surface.candidateId, null);
    assert.deepEqual(
      surface.trail.map((item) => [item.id, item.state]),
      [
        ["D1", "answered"],
        ["D2", "stopped"],
      ],
    );
  });

  test("八条终点只保留已答节点，并给出对应候选", () => {
    const cases = [
      [no, { H1: "no" }, "memory", ["D1", "H1"]],
      [no, { H1: "yes", H2: "no" }, "prompt", ["D1", "H1", "H2"]],
      [no, { H1: "yes", H2: "yes", H3: "no" }, "skill", ["D1", "H1", "H2", "H3"]],
      [no, { H1: "yes", H2: "yes", H3: "yes", H4: "no" }, "tool", ["D1", "H1", "H2", "H3", "H4"]],
      [no, { H1: "yes", H2: "yes", H3: "yes", H4: "yes" }, "architecture", ["D1", "H1", "H2", "H3", "H4"]],
      [yes, { D2: "no" }, "model", ["D1", "D2"]],
      [yes, { D2: "yes", E1: "no" }, "environment", ["D1", "D2", "E1"]],
      [yes, { D2: "yes", E1: "yes" }, "architecture", ["D1", "D2", "E1"]],
    ];
    for (const [verdicts, answers, candidate, ids] of cases) {
      const surface = deskSurface({ submitted: true, verdicts, answers });
      assert.equal(surface.panel, "candidate", candidate);
      assert.equal(surface.candidateId, candidate);
      assert.equal(surface.nodeId, null);
      assert.equal(surface.stopped, false);
      assert.equal(surface.graphOnWorkingSurface, false);
      assert.deepEqual(
        surface.trail.map((item) => item.id),
        ids,
      );
      assert.ok(surface.trail.every((item) => item.state === "answered"));
      assert.ok(surface.trail.every((item) => item.title.length > 0));
    }
  });

  test("改判后残留的另一支答案不会留在当前轨迹上", () => {
    const surface = deskSurface({
      submitted: true,
      verdicts: yes,
      answers: { H1: "no", H2: "yes" },
    });
    assert.deepEqual(
      surface.trail.map((item) => item.id),
      ["D1", "D2"],
    );
  });

  test("提交校验沿用原来的拦截文案", () => {
    assert.equal(
      deskSubmitError({ kind: "criteria", verdicts: { complete: "yes" }, notes: blankNotes }),
      "请先完成三个标准的判断。",
    );
    assert.equal(
      deskSubmitError({
        kind: "criteria",
        verdicts: { complete: "no", precise: "yes", consistent: "unknown" },
        notes: { complete: "缺登记号", precise: "", consistent: "   " },
      }),
      "请为不符合或资料不足的标准补充依据。",
    );
    assert.equal(
      deskSubmitError({
        kind: "criteria",
        verdicts: no,
        notes: { complete: "缺登记号", precise: "", consistent: "" },
      }),
      null,
    );
    assert.equal(deskSubmitError({ kind: "node", answer: "", note: "有依据" }), "先选择判断结果。");
    assert.equal(deskSubmitError({ kind: "node", answer: "yes", note: "  " }), "请写下判断依据或需要补充的信息。");
    assert.equal(deskSubmitError({ kind: "node", answer: "na", note: "这一步没有历史" }), null);
  });

  const input = {
    messages: [
      { role: "system", content: "查询前必须带登记号" },
      { role: "user", content: "先看别的会话" },
      { role: "user", content: "打开登记号后四位是 6498 的数据" },
      { role: "tool", name: "memory.lookup", content: "取回的登记号" },
      { role: "tool", content: { type: "function", function: { name: "open_viewer" } } },
      { role: "assistant", content: "上一轮回复" },
      { role: "tool", content: "执行反馈正文", tool_call_id: "call-1" },
    ],
  };
  const output = {
    messages: [
      {
        role: "assistant",
        content: "模型最终回复",
        tool_calls: [
          { function: { name: "lookup", arguments: "{\"q\":1}" } },
          { name: "open_viewer", args: { id: 2 } },
        ],
      },
    ],
  };

  test("模型输入按六类材料呈现，空的写明没有，工具保留说明和参数", () => {
    const onlyTask = deskEvidence("D1", {
      input: { messages: [{ role: "user", content: "只剩任务" }] },
      output,
      tools: [{ id: "other-step", name: "别处工具", text: "不应出现" }],
      environment: [],
    });
    assert.deepEqual(
      onlyTask.map((item) => [item.part, item.label, item.empty, item.text]),
      [
        ["rules", "系统规则", true, "这次输入里没有。"],
        ["task", "任务要求", false, "只剩任务"],
        ["tools", "工具与 Skill 说明", true, "这次输入里没有。"],
        ["history", "历史与状态", true, "这次输入里没有。"],
        ["knowledge", "记忆与检索", true, "这次输入里没有。"],
        ["feedback", "执行反馈", true, "这次输入里没有。"],
      ],
    );
    const headed = deskEvidence("D1", {
      input: {
        messages: [
          { role: "system", content: "先看登记号。\n## 检索\n多条结果要列出编号。" },
          { role: "user", content: "打开这条" },
        ],
      },
      output,
      tools: [],
      environment: [],
    });
    assert.deepEqual(headed.find((item) => item.part === "rules")?.blocks, [
      { heading: "上文", text: "先看登记号。" },
      { heading: "检索", text: "多条结果要列出编号。" },
    ]);
    const specified = deskEvidence("D1", {
      input: {
        messages: [
          { role: "user", content: "打开" },
          {
            role: "tool",
            content: {
              type: "function",
              function: {
                name: "open_viewer",
                description: "打开指定检查",
                parameters: {
                  type: "object",
                  properties: { study_id: { type: "string", description: "检查编号" } },
                },
              },
            },
          },
        ],
      },
      output,
      tools: [],
      environment: [],
    });
    const tool = specified.find((item) => item.part === "tools" && !item.empty);
    assert.equal(tool?.label, "open_viewer");
    assert.equal(tool?.kind, "tool");
    assert.equal(tool?.text, "打开指定检查");
    assert.deepEqual(tool?.parameters, [{ name: "study_id", detail: "检查编号" }]);
    const full = deskEvidence("D1", { input, output, tools: [], environment: [] });
    assert.deepEqual(
      full.filter((item) => !item.empty).map((item) => [item.part, item.label, item.text]),
      [
        ["rules", "系统规则", "查询前必须带登记号"],
        ["task", "任务要求", "打开登记号后四位是 6498 的数据"],
        ["tools", "open_viewer", ""],
        ["history", "用户", "先看别的会话"],
        ["history", "模型", "上一轮回复"],
        ["knowledge", "memory.lookup", "取回的登记号"],
        ["feedback", "工具返回", "执行反馈正文"],
      ],
    );
    assert.ok(full.every((item) => item.text !== "不应出现" && item.text !== "模型最终回复"));
  });

  test("历史取回只留记忆与历史，规则与 Skill 只留说明", () => {
    const history = deskEvidence("H1", { input, output, tools: [], environment: [] });
    assert.deepEqual(
      history.map((item) => item.text),
      ["取回的登记号", "先看别的会话", "上一轮回复"],
    );
    const rules = deskEvidence("H2", { input, output, tools: [], environment: [] });
    assert.deepEqual(
      rules.filter((item) => !item.empty).map((item) => item.text),
      ["查询前必须带登记号", "open_viewer"],
    );
    assert.equal(rules.find((item) => item.label === "工具与技能说明")?.empty, false);
    assert.ok(rules.some((item) => item.empty && item.text === EMPTY_GROUP) === false);
  });

  test("Skill 选择只取模型返回里的动作顺序", () => {
    const calls = deskEvidence("H3", { input, output, tools: [], environment: [] });
    assert.deepEqual(
      calls.map((item) => item.text),
      ["lookup", "open_viewer"],
    );
    assert.match(calls[0].label, /1/);
    assert.match(calls[1].label, /2/);
    const none = deskEvidence("H3", {
      input,
      output: { messages: [{ role: "assistant", content: "只有回复" }] },
      tools: [],
      environment: [],
    });
    assert.deepEqual(none.map((item) => [item.empty, item.text]), [[true, EMPTY_GROUP]]);
  });

  test("工具执行只用传入的当前步骤记录", () => {
    const rows = deskEvidence("H4", {
      input,
      output,
      tools: [{ id: "step-tool", name: "lookup", text: "本步返回" }],
      environment: [{ id: "env", name: "沙箱", text: "环境记录" }],
    });
    assert.deepEqual(
      rows.map((item) => [item.label, item.text, item.empty]),
      [["lookup", "本步返回", false]],
    );
    const empty = deskEvidence("H4", { input, output, tools: [], environment: [] });
    assert.deepEqual(empty.map((item) => item.text), [EMPTY_GROUP]);
  });

  test("模型判断展示本次输出，环境没有原文时给出明确空状态", () => {
    const model = deskEvidence("D2", { input, output, tools: [], environment: [] });
    assert.ok(model.some((item) => item.text.includes("模型最终回复")));
    assert.ok(model.every((item) => !item.text.includes("只是输入")));
    assert.ok(model.every((item) => item.text !== "查询前必须带登记号"));
    const missing = deskEvidence("E1", { input, output, tools: [], environment: [] });
    assert.deepEqual(
      missing.map((item) => [item.empty, item.text]),
      [[true, EMPTY_ENVIRONMENT]],
    );
    const found = deskEvidence("E1", {
      input,
      output,
      tools: [],
      environment: [{ id: "env-1", name: "沙箱", text: "内存不足" }],
    });
    assert.deepEqual(
      found.map((item) => [item.label, item.text, item.empty]),
      [["沙箱", "内存不足", false]],
    );
  });

  test("对照条：D1 看本步动作与文本，D2 看任务要求，H4 看调用参数，其余节点不挂", () => {
    const source = { input, output, tools: [{ id: "step-tool", name: "lookup", text: "本步返回" }], environment: [] };
    const d1 = deskContrast("D1", source);
    assert.equal(d1?.title, "对照 · 本步模型输出");
    assert.equal(d1?.empty, false);
    assert.match(d1?.summary ?? "", /lookup/);
    assert.match(d1?.summary ?? "", /open_viewer|模型最终回复/);
    assert.deepEqual(
      d1?.lines.map((line) => [line.label, line.text]),
      [
        ["动作", "lookup、open_viewer"],
        ["文本", "模型最终回复"],
      ],
    );
    assert.ok(!(d1?.summary ?? "").includes("查询前必须带登记号"));

    const blankD1 = deskContrast("D1", {
      input,
      output: { messages: [{ role: "assistant", content: "" }] },
      tools: [],
      environment: [],
    });
    assert.equal(blankD1?.empty, true);
    assert.equal(blankD1?.summary, EMPTY_CONTRAST);
    assert.deepEqual(blankD1?.lines, []);

    const d2 = deskContrast("D2", source);
    assert.equal(d2?.title, "对照 · 本步任务要求");
    assert.equal(d2?.empty, false);
    assert.match(d2?.summary ?? "", /6498/);
    assert.deepEqual(
      d2?.lines.map((line) => [line.label, line.text]),
      [["任务要求", "打开登记号后四位是 6498 的数据"]],
    );
    assert.ok(!(d2?.summary ?? "").includes("模型最终回复"));

    const blankD2 = deskContrast("D2", {
      input: { messages: [{ role: "system", content: "只有规则" }] },
      output,
      tools: [],
      environment: [],
    });
    assert.equal(blankD2?.empty, true);
    assert.equal(blankD2?.summary, EMPTY_CONTRAST);

    const h4 = deskContrast("H4", source);
    assert.equal(h4?.title, "对照 · 本步调用与参数");
    assert.equal(h4?.empty, false);
    assert.match(h4?.summary ?? "", /lookup/);
    assert.deepEqual(
      h4?.lines.map((line) => line.label),
      ["lookup", "open_viewer"],
    );
    assert.match(h4?.lines[0].text ?? "", /q/);
    assert.ok(!(h4?.summary ?? "").includes("本步返回"));

    assert.equal(deskContrast("H1", source), null);
    assert.equal(deskContrast("H2", source), null);
    assert.equal(deskContrast("H3", source), null);
    assert.equal(deskContrast("E1", source), null);

    const single = deskContrast("D1", {
      input,
      output: {
        type: "ai",
        kwargs: {
          content: "我先查工作区状态。",
          tool_calls: [{ function: { name: "get_workspace_status", arguments: "{}" } }],
        },
      },
      tools: [],
      environment: [],
    });
    assert.equal(single?.empty, false);
    assert.match(single?.summary ?? "", /get_workspace_status/);
    assert.deepEqual(
      single?.lines.map((line) => [line.label, line.text]),
      [
        ["动作", "get_workspace_status"],
        ["文本", "我先查工作区状态。"],
      ],
    );
  });
} finally {
  await server.close();
}
