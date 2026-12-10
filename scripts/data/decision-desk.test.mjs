// 证据台第一阶段：工作区只呈现当前路线，不铺开分叉图。先写失败测试。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

const server = await createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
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
    deskSettlement,
    deskStepOutput,
    deskInputBreakdown,
    deskAssemblyStructure,
    expectedRetrievalLines,
    deskHistoryBreakdown,
    deskDecisionBreakdown,
    deskExecutionBreakdown,
    deskEnvironmentBreakdown,
    deskSelectionBreakdown,
    deskSkillSelectionBreakdown,
    selectionMaterialParts,
    normalizeStepResults,
    EMPTY_GROUP,
    EMPTY_ENVIRONMENT,
    ENVIRONMENT_INDIRECT_NOTE,
    EMPTY_ASSEMBLY_SPEC,
    EMPTY_CONTRAST,
    EMPTY_TASK_STATE,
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
      [["D1", "current", "本步模型输入是否齐全、精准、一致？"]],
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

  test("三项都满足后先走到运行条件，不出现历史取回", () => {
    const surface = deskSurface({ submitted: true, verdicts: yes, answers: {} });
    assert.equal(surface.panel, "node");
    assert.equal(surface.nodeId, "E1");
    assert.equal(surface.stopped, false);
    assert.deepEqual(
      surface.trail.map((item) => [item.id, item.state, item.answer ?? ""]),
      [
        ["D1", "answered", "yes"],
        ["E1", "current", ""],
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
      answers: { E1: "yes", D2: "unknown", H1: "no" },
    });
    assert.equal(surface.stopped, true);
    assert.equal(surface.nodeId, "D2");
    assert.equal(surface.candidateId, null);
    assert.deepEqual(
      surface.trail.map((item) => [item.id, item.state]),
      [
        ["D1", "answered"],
        ["E1", "answered"],
        ["D2", "stopped"],
      ],
    );
  });

  test("终点只保留已答节点，并给出对应候选（含 H1A/H4E）", () => {
    const cases = [
      [no, { H1: "no", H1A: "yes" }, "memory", ["D1", "H1", "H1A"]],
      [no, { H1: "yes", H2: "no" }, "prompt", ["D1", "H1", "H2"]],
      [no, { H1: "yes", H2: "yes", H3: "no" }, "skill", ["D1", "H1", "H2", "H3"]],
      [
        no,
        { H1: "yes", H2: "yes", H3: "yes", H4: "no", H4E: "yes" },
        "tool",
        ["D1", "H1", "H2", "H3", "H4", "H4E"],
      ],
      [
        no,
        { H1: "yes", H2: "yes", H3: "yes", H4: "no", H4E: "no" },
        "environment",
        ["D1", "H1", "H2", "H3", "H4", "H4E"],
      ],
      [no, { H1: "yes", H2: "yes", H3: "yes", H4: "yes" }, "architecture", ["D1", "H1", "H2", "H3", "H4"]],
      [yes, { E1: "yes", D2: "no" }, "model", ["D1", "E1", "D2"]],
      [yes, { E1: "no" }, "environment", ["D1", "E1"]],
      [yes, { E1: "yes", D2: "yes", H4: "yes" }, "architecture", ["D1", "E1", "D2", "H4"]],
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
      ["D1", "E1"],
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
        notes: { complete: "", precise: "", consistent: "" },
      }),
      null,
    );
    assert.equal(
      deskSubmitError({
        kind: "criteria",
        verdicts: no,
        notes: { complete: "", precise: "", consistent: "" },
      }),
      null,
    );
    assert.equal(deskSubmitError({ kind: "node", answer: "", note: "有依据" }), "先选择判断结果。");
    assert.equal(deskSubmitError({ kind: "node", answer: "yes", note: "  " }), null);
    assert.equal(deskSubmitError({ kind: "node", answer: "no", note: "" }), null);
    assert.equal(deskSubmitError({ kind: "gate", gate: "no", note: "" }), null);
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

  test("模型输入：本轮任务 / 前序步骤 / 更早轮次 + 本步输出", () => {
    const onlyTask = deskInputBreakdown({ messages: [{ role: "user", content: "只剩任务" }] });
    assert.equal(onlyTask.task?.text, "只剩任务");
    assert.equal(onlyTask.priorSteps.length, 0);
    assert.equal(onlyTask.earlierTurns.length, 0);
    assert.equal(onlyTask.rules[0].empty, true);
    assert.equal(onlyTask.tools[0].empty, true);

    const stepOut = deskStepOutput(output);
    assert.equal(stepOut.empty, false);
    assert.equal(stepOut.text, "模型最终回复");
    assert.deepEqual(
      stepOut.decisions.map((decision) => decision.name),
      ["lookup", "open_viewer"],
    );
    assert.deepEqual(stepOut.decisions[0].args, { q: 1 });

    const headed = deskInputBreakdown({
      messages: [
        { role: "system", content: "先看登记号。\n## 检索\n多条结果要列出编号。" },
        { role: "user", content: "打开这条" },
      ],
    });
    assert.equal(headed.rules[0]?.text, "先看登记号。\n## 检索\n多条结果要列出编号。");
    assert.equal(headed.task?.text, "打开这条");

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

    const round = deskInputBreakdown({
      messages: [
        { role: "user", content: "上一轮用户话" },
        { role: "assistant", name: "host-agent", content: "上一轮回复" },
        { role: "user", content: "打开6498" },
        {
          role: "assistant",
          name: "host-agent",
          content: "我来查询",
          tool_calls: [{ function: { name: "pa_query_study" } }],
        },
        {
          role: "tool",
          name: "pa_query_study",
          content: "{\"total\":1}",
          tool_call_id: "c1",
        },
      ],
    });
    assert.equal(round.task?.label, "本轮任务");
    assert.equal(round.task?.text, "打开6498");
    assert.equal(round.priorSteps.length, 1);
    assert.equal(round.priorSteps[0].title, "（1） · pa_query_study");
    assert.equal(round.priorSteps[0].agentName, "host-agent");
    assert.equal(round.priorSteps[0].reply?.text, "我来查询");
    assert.deepEqual(
      round.priorSteps[0].decisions.map((decision) => [decision.name, decision.argsText]),
      [["pa_query_study", "无参数"]],
    );
    assert.deepEqual(
      round.priorSteps[0].results.map((item) => [item.label, item.format, item.data ?? null]),
      [["工具结果 · pa_query_study", "json", { total: 1 }]],
    );
    assert.equal(round.earlierTurns.length, 1);
    assert.equal(round.earlierTurns[0].entries[0].text, "上一轮用户话");
    assert.equal(round.earlierTurns[0].entries[1].label, "模型发言 · host-agent");

    const withCatalog = deskInputBreakdown({
      messages: [
        { role: "user", content: "打开6498" },
        {
          role: "assistant",
          name: "host-agent",
          content: "查询",
          tool_calls: [{ function: { name: "pa_query_study", arguments: "{\"q\":1}" } }],
        },
        {
          role: "tool",
          name: "pa_query_study",
          content: "{\"total\":1}",
          tool_call_id: "c1",
        },
        {
          role: "tool",
          content: {
            type: "function",
            function: {
              name: "pa_query_study",
              description: "查检查",
              parameters: { type: "object", properties: {} },
            },
          },
        },
        {
          role: "tool",
          content: {
            type: "function",
            function: {
              name: "open_app",
              description: "打开应用",
              parameters: { type: "object", properties: {} },
            },
          },
        },
      ],
    });
    assert.equal(withCatalog.tools[0]?.label, "pa_query_study");
    assert.equal(withCatalog.tools[0]?.usedInRound, true);
    assert.equal(withCatalog.tools[1]?.label, "open_app");
    assert.equal(withCatalog.tools[1]?.usedInRound, undefined);
  });

  test("H1 左栏：会话历史 / 记忆 / 任务状态 Tab，不再贴应当取回", () => {
    assert.deepEqual(expectedRetrievalLines("应看见选中状态；应带回登记号"), [
      "应看见选中状态",
      "应带回登记号",
    ]);
    const blank = deskHistoryBreakdown({});
    assert.ok(blank.history.every((item) => item.empty));
    assert.ok(blank.knowledge.every((item) => item.empty));
    assert.ok(blank.taskState.some((item) => item.empty && item.text === EMPTY_TASK_STATE));

    const history = deskEvidence("H1", {
      input,
      output,
      tools: [],
      environment: [],
      issueBrief: "应看见选中状态；应带回登记号",
    });
    assert.ok(history.every((item) => item.label !== "应当取回" && item.label !== "应当取回清单"));
    assert.ok(history.some((item) => item.text === "取回的登记号"));
    assert.ok(history.some((item) => item.text === "先看别的会话"));
    assert.ok(history.some((item) => item.label === "任务状态"));
    assert.ok(history.every((item) => item.text !== "查询前必须带登记号"));

    const tabs = deskHistoryBreakdown(input);
    assert.ok(tabs.history.some((item) => !item.empty && item.text === "先看别的会话"));
    assert.ok(tabs.knowledge.some((item) => !item.empty && item.text === "取回的登记号"));
    assert.ok(tabs.taskState.some((item) => item.empty));
  });

  test("H2 左栏：与 D1 同口径四块 + 固定装配顺序 + 规范待补", () => {
    const breakdown = deskInputBreakdown(input);
    const structure = deskAssemblyStructure(breakdown);
    assert.deepEqual(
      structure.slots.map((slot) => slot.id),
      ["rules", "historyRelated", "taskFeedback", "tools"],
    );
    assert.equal(structure.summary, "系统提示词 → 历史相关 → 任务与反馈 → Skill·工具");
    assert.equal(structure.specPending, true);
    assert.equal(structure.specText, EMPTY_ASSEMBLY_SPEC);
    assert.match(structure.specText, /暂无装配规范/);
    assert.match(structure.boundary, /装配≠源文/);
    assert.equal(structure.slots.find((slot) => slot.id === "rules")?.filled, true);
    assert.equal(structure.slots.find((slot) => slot.id === "taskFeedback")?.filled, true);
    assert.equal(structure.slots.find((slot) => slot.id === "tools")?.filled, true);
    assert.deepEqual(deskEvidence("H2", { input, output, tools: [], environment: [] }), []);
  });

  test("H3 左栏：Skill 选用材料；deskEvidence 空列表", () => {
    const skill = deskSkillSelectionBreakdown({ input, output });
    assert.match(skill.scene, /Skill|不适用|直连/);
    assert.equal(skill.hasSkill, false);
    assert.equal(skill.calls.length, 0);
    assert.deepEqual(
      selectionMaterialParts.map(([id]) => id),
      ["selection", "skills", "tools"],
    );
    assert.deepEqual(deskEvidence("H3", { input, output, tools: [], environment: [] }), []);
    const none = deskSelectionBreakdown({
      input,
      output: { messages: [{ role: "assistant", content: "只有回复" }] },
    });
    assert.equal(none.calls.length, 0);
  });

  test("H4 左栏：按调用配对说明/入参/返回；deskEvidence 空列表", () => {
    const withCatalog = {
      messages: [
        { role: "user", content: "打开6498" },
        {
          role: "tool",
          content: {
            type: "function",
            function: {
              name: "lookup",
              description: "按登记号查询检查",
              parameters: {
                type: "object",
                properties: { q: { type: "number", description: "查询条件" } },
              },
            },
          },
        },
        {
          role: "tool",
          content: {
            type: "function",
            function: {
              name: "open_viewer",
              description: "打开指定检查",
            },
          },
        },
      ],
    };
    const rows = deskExecutionBreakdown({
      input: withCatalog,
      output,
      stepResults: [{ id: "step-tool", name: "lookup", text: "本步返回" }],
    });
    assert.match(rows.summary, /2 次调用/);
    assert.equal(rows.calls[0]?.name, "lookup");
    assert.equal(rows.calls[0]?.status, "returned");
    assert.equal(rows.calls[0]?.catalog?.text, "按登记号查询检查");
    assert.deepEqual(rows.calls[0]?.catalog?.parameters, [{ name: "q", detail: "查询条件" }]);
    assert.ok(rows.calls[0]?.result);
    assert.equal(rows.calls[1]?.name, "open_viewer");
    assert.equal(rows.calls[1]?.status, "missing");
    assert.equal(rows.calls[1]?.catalog?.text, "打开指定检查");
    assert.deepEqual(deskEvidence("H4", { input: withCatalog, output, tools: [], environment: [] }), []);
    const empty = deskExecutionBreakdown({
      input: withCatalog,
      output: { messages: [] },
      stepResults: [],
    });
    assert.match(empty.summary, /无调用/);
    assert.equal(empty.calls.length, 0);
  });

  test("D2 左栏：本步决策展开说明/入参/结果 + 工具目录；E1 空态视为通过", () => {
    const model = deskEvidence("D2", {
      input,
      output,
      tools: [{ id: "step-tool", name: "lookup", text: "{\"ok\":1}" }],
      environment: [],
      issueBrief: "应打开 6498",
    });
    assert.ok(model.every((item) => item.label !== "合格输入摘要"));
    assert.ok(model.every((item) => item.label !== "与问题与预期对照"));
    assert.ok(model.some((item) => item.label === "发言" && item.text.includes("模型最终回复")));
    assert.ok(model.some((item) => item.label === "决策" && /lookup/.test(item.text)));
    assert.ok(model.some((item) => item.label === "调用入参"));
    assert.ok(model.some((item) => item.label.startsWith("工具结果")));
    assert.ok(model.some((item) => item.label === "open_viewer" || item.text === "open_viewer"));
    assert.ok(model.every((item) => item.text !== "应打开 6498"));

    const tabs = deskDecisionBreakdown({
      input,
      output,
      stepResults: [{ id: "step-tool", name: "lookup", text: "{\"ok\":1}" }],
    });
    assert.equal(tabs.stepOutput.decisions.map((item) => item.name).join(","), "lookup,open_viewer");
    assert.match(tabs.reply[0]?.text || "", /模型最终回复/);
    assert.equal(tabs.calls[0]?.name, "lookup");
    assert.ok(tabs.calls[0]?.result);
    assert.ok(tabs.tools.some((item) => !item.empty));

    const wrapped = normalizeStepResults(
      [
        {
          id: "tools-span",
          name: "tools",
          text: JSON.stringify({
            messages: [
              {
                content: "{\"message\":\"已后台加载 Viewer\"}",
                type: "tool",
                name: null,
                tool_call_id: "call_abc",
              },
            ],
          }),
        },
      ],
      new Map([["call_abc", "open_viewer_background"]]),
    );
    assert.equal(wrapped.length, 1);
    assert.equal(wrapped[0].name, "open_viewer_background");
    assert.match(wrapped[0].text, /已后台加载 Viewer/);

    const paired = deskDecisionBreakdown({
      input,
      output: {
        messages: [
          {
            role: "assistant",
            content: "",
            tool_calls: [
              {
                id: "call_abc",
                function: { name: "open_viewer_background", arguments: "{\"uid\":1}" },
              },
            ],
          },
        ],
      },
      stepResults: [
        {
          id: "tools-span",
          name: "tools",
          text: JSON.stringify({
            messages: [
              {
                content: "{\"message\":\"已后台加载 Viewer\"}",
                type: "tool",
                name: null,
                tool_call_id: "call_abc",
              },
            ],
          }),
        },
      ],
    });
    assert.equal(paired.calls[0]?.name, "open_viewer_background");
    assert.ok(paired.calls[0]?.result);
    assert.match(paired.calls[0]?.result?.text || "", /已后台加载 Viewer/);
    assert.equal(paired.stepResults.length, 0);

    assert.match(EMPTY_ENVIRONMENT, /无报错迹象即视为环境侧通过/);
    assert.match(EMPTY_ENVIRONMENT, /间接运行线索|本步也未见/);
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

  test("对照条：D1/H1/H2/H3/H4/D2/E1 均无对照条（E1 改走间接线索左栏）", () => {
    const source = {
      input,
      output,
      tools: [{ id: "step-tool", name: "lookup", text: "本步返回" }],
      environment: [],
      issueBrief: "应看见选中状态；应带回登记号",
    };
    assert.equal(deskContrast("D1", source), null);
    assert.equal(deskContrast("H1", source), null);
    assert.equal(deskContrast("D2", source), null);
    assert.equal(deskContrast("H2", source), null);
    assert.equal(deskContrast("H3", source), null);
    assert.equal(deskContrast("H4", source), null);
    assert.equal(deskContrast("E1", source), null);
  });

  test("E1 间接线索：本步 ERROR / 失败启发式；仅部署标签仍算空", () => {
    const empty = deskEnvironmentBreakdown({ stepObservations: [], traceObservations: [] });
    assert.equal(empty.empty, true);
    assert.equal(empty.summary, EMPTY_ENVIRONMENT);
    assert.match(empty.alertEmptyText, /未见 ERROR/);

    const tagsOnly = deskEnvironmentBreakdown({
      stepObservations: [
        {
          id: "obs-tag",
          name: "ChatOpenAI",
          level: "DEFAULT",
          environment: "default",
        },
      ],
    });
    assert.equal(tagsOnly.empty, true);
    assert.equal(tagsOnly.records.length, 0);
    assert.ok(tagsOnly.tags.some((item) => item.text === "default"));

    const filled = deskEnvironmentBreakdown({
      stepObservations: [
        {
          id: "obs-err",
          name: "tool_run",
          level: "ERROR",
          statusMessage: "permission denied",
          environment: "staging",
          version: "1.2.3",
          output: "ignored when ERROR",
        },
        {
          id: "obs-hint",
          name: "open_viewer",
          level: "DEFAULT",
          statusMessage: "",
          output: "Connection timed out to sandbox host",
        },
      ],
      traceObservations: [
        {
          id: "obs-other",
          name: "elsewhere",
          level: "WARNING",
          statusMessage: "quota almost exhausted",
        },
      ],
    });
    assert.equal(filled.empty, false);
    assert.match(filled.summary, /间接判据/);
    assert.equal(filled.note, ENVIRONMENT_INDIRECT_NOTE);
    assert.ok(filled.alerts.some((item) => /本步异常 · ERROR · tool_run/.test(item.name)));
    assert.ok(filled.alerts.some((item) => /同Trace异常 · WARNING · elsewhere/.test(item.name)));
    assert.ok(filled.failureHints.some((item) => /open_viewer/.test(item.name)));
    assert.ok(filled.tags.some((item) => item.text === "staging"));
    assert.equal(filled.records.length, 3);
    assert.ok(filled.records.every((item) => !/部署标签/.test(item.name)));
  });

  test("结案：单对象带 brief；待补无对象名且保留缺项", () => {
    const candidate = deskSettlement({
      submitted: true,
      verdicts: no,
      answers: { H1: "no", H1A: "yes" },
      issueBrief: "应看见选中状态",
      pending: "",
    });
    assert.equal(candidate.kind, "candidate");
    assert.equal(candidate.candidateId, "memory");
    assert.equal(candidate.issueBrief, "应看见选中状态");
    assert.equal(candidate.objectNameShown, true);

    const pending = deskSettlement({
      submitted: true,
      verdicts: { complete: "unknown", precise: "unknown", consistent: "unknown" },
      answers: {},
      gate: "unknown",
      issueBrief: "缺选中状态材料",
      pending: "还缺状态字段原文",
    });
    assert.equal(pending.kind, "pending");
    assert.equal(pending.candidateId, null);
    assert.equal(pending.objectNameShown, false);
    assert.equal(pending.issueBrief, "缺选中状态材料");
    assert.equal(pending.missing, "还缺状态字段原文");
    assert.equal(pending.stoppedNodeId, "D1");
  });
} finally {
  await server.close();
}
