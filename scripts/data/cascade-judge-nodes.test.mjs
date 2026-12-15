// 2-5 级联台分发表驱动化的特征测试：把 judgeNode 里 9 个同构 if 块的行为逐节点钉死——
// 每节点的路由、判断标准常量、材料哨兵（真实 desk 构造器 + 哨兵输入）、专属字段
// （历史取回发起的 historyActionBreakdown、工具运行条件的 toolRuntimeBreakdown）、
// 决策读取兜底（模型输入读 gate、Prompt 装配读 assembly、其余读 decision）、
// 判定映射（失败抛错、成功信封、raw 兜底、非法决策归证据不足）与未知节点占位判定。
// 先写红（domain/cascade-judge-nodes.ts 尚不存在），再抽表驱动迁移；迁移后本文件
// 必须保持全绿——这是「改结构不改行为」的分发级合同。
//
// 脚手架注意（踩过的坑，勿改回）：
// - cacheDir 独立 + noDiscovery：避免与 4173 开发服务器共用 node_modules/.vite 互相踢
//   配置哈希（会触发依赖预优化器，其 esbuild 子进程在 server.close() 后仍占事件循环）。
// - hmr: false：中间件模式默认仍会起 HMR WebSocket（24678 端口），并行跑多个 SSR 测试
//   文件时会互相抢端口；关掉后也少一个残留句柄。
// - fetch 恢复必须走 after() 钩子：finally 块在测试真正运行「之前」就执行，在 finally 里
//   恢复会让测试打到真实网络；且 try/finally 是两个块级作用域，finally 里引用 try 内的
//   const 会直接 ReferenceError（server.close() 因此不执行 → vite 句柄不释放 → 永挂）。
import test, { after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
import { DEFAULT_GATE_CRITERIA_TEXT } from "@agent-optimize/shared/assist-gate.mjs";
import { DEFAULT_HISTORY_CRITERIA_TEXT } from "@agent-optimize/shared/assist-history.mjs";
import { DEFAULT_HISTORY_ACTION_CRITERIA_TEXT } from "@agent-optimize/shared/assist-history-action.mjs";
import { DEFAULT_ASSEMBLY_CRITERIA_TEXT } from "@agent-optimize/shared/assist-assembly.mjs";
import { DEFAULT_SELECTION_CRITERIA_TEXT } from "@agent-optimize/shared/assist-selection.mjs";
import { DEFAULT_DECISION_CRITERIA_TEXT } from "@agent-optimize/shared/assist-decision.mjs";
import { DEFAULT_EXECUTION_CRITERIA_TEXT } from "@agent-optimize/shared/assist-execution.mjs";
import { DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT } from "@agent-optimize/shared/assist-tool-runtime.mjs";
import { DEFAULT_ENVIRONMENT_CRITERIA_TEXT } from "@agent-optimize/shared/assist-environment.mjs";

const server = await createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
  configFile: false,
  cacheDir: "node_modules/.vite-ssr-test",
  optimizeDeps: { noDiscovery: true },
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});

try {
  const desk = await server.ssrLoadModule("/src/domain/decision-desk.ts");
  const judgeNodes = await server.ssrLoadModule("/src/domain/cascade-judge-nodes.ts");

  const originalFetch = globalThis.fetch;
  const calls = [];
  const queue = [];
  function stubResponse(status, data) {
    return {
      ok: status >= 200 && status < 300,
      status,
      async json() {
        return data;
      },
      clone() {
        return stubResponse(status, data);
      },
    };
  }
  globalThis.fetch = async (url, init) => {
    const href = String(url);
    calls.push({ url: href, init });
    if (href.includes("/api/assist/status")) {
      return stubResponse(200, { configured: true, mode: "mock", model: "mock-model", configRevision: "rev-test" });
    }
    const next = queue.shift();
    if (next == null) throw new Error("测试脚本缺少响应: " + href);
    return typeof next === "function" ? next(href, init) : stubResponse(next.status ?? 200, next.data);
  };
  after(() => {
    globalThis.fetch = originalFetch;
  });

  // 真实 desk 构造器 + 哨兵输入（与组件 useMemo 同参）。哨兵落点已用探针核实：
  // SENTINEL_OUTPUT 经步骤背景进全部 9 个节点；SENTINEL_TOOL_RESULT 进
  // 模型输入 / 历史取回发起 / 工具侧；SENTINEL_PRIOR_REASON 只进工具运行条件。
  const input = "SENTINEL_INPUT 用户要求打开 Viewer 查看检查";
  const output = "SENTINEL_OUTPUT 已在后台打开 Viewer";
  const tools = [{ id: "r1", name: "open_app", text: "SENTINEL_TOOL_RESULT 打开成功" }];
  const source = {
    input,
    output,
    tools,
    inputPrefix: "observation:o1.input",
    outputPrefix: "observation:o1.output",
    issueBrief: "SENTINEL_BRIEF 打开 Viewer 应前台打开",
    stepResults: tools,
  };
  const env = desk.deskEnvironmentBreakdown({ stepObservations: [], traceObservations: [] });
  const deps = {
    inputBreakdown: desk.deskInputBreakdown(input, source.inputPrefix),
    stepOutput: desk.deskStepOutput(output),
    historyBreakdown: desk.deskHistoryBreakdown(input, source.inputPrefix),
    historyActionBreakdown: desk.deskHistoryActionBreakdown({ ...source, stepResults: tools }),
    skillSelectionBreakdown: desk.deskSkillSelectionBreakdown({
      input,
      output,
      inputPrefix: source.inputPrefix,
      outputPrefix: source.outputPrefix,
    }),
    decisionBreakdown: desk.deskDecisionBreakdown({ ...source, stepResults: tools }),
    executionBreakdown: desk.deskExecutionBreakdown({ ...source, stepResults: tools }),
    toolRuntimeBreakdown: desk.deskToolRuntimeBreakdown(
      { ...source, stepResults: tools, stepObservations: [], traceObservations: [] },
      "SENTINEL_PRIOR_REASON",
    ),
    stepResults: tools,
    environment: env.records,
  };

  const common = {
    // 与 /api/assist/status stub 的 configRevision 对齐：assistRequestFetch 会校验
    // 请求体版本与运行时版本一致，不一致直接拦成 409「配置已重新加载」。
    configRevision: "rev-test",
    issueBrief: "SENTINEL_BRIEF 打开 Viewer 应前台打开",
    sourceContext: { sourceFingerprint: "fp-1", sourceVersion: 1, positionKey: "k1", modelObservationId: "o1" },
    sessionId: "s-1",
    traceId: "t-1",
    stepLabel: "步骤 2",
    stepIndex: 2,
    stepCount: 5,
    observationName: "obs-1",
    traceStepsJson: [{ index: 1, name: "打开 Viewer" }],
    sessionNeighborsJson: [{ id: "t-0" }],
    cascadePriorJson: [{ nodeId: "D1", decision: "yes" }],
  };

  // 9 个在用节点：路由、判断标准常量、材料哨兵（探针核实过的落点）
  const nodeSpecs = {
    D1: { label: "模型输入", route: "judge-gate", criteria: DEFAULT_GATE_CRITERIA_TEXT, sentinels: ["SENTINEL_OUTPUT", "SENTINEL_TOOL_RESULT"] },
    H1: { label: "历史信息取回", route: "judge-history", criteria: DEFAULT_HISTORY_CRITERIA_TEXT, sentinels: ["SENTINEL_OUTPUT"] },
    H1A: { label: "历史取回发起", route: "judge-history-action", criteria: DEFAULT_HISTORY_ACTION_CRITERIA_TEXT, sentinels: ["SENTINEL_OUTPUT", "SENTINEL_TOOL_RESULT"] },
    H2: { label: "Prompt 装配", route: "judge-assembly", criteria: DEFAULT_ASSEMBLY_CRITERIA_TEXT, sentinels: ["SENTINEL_OUTPUT"] },
    H3: { label: "Skill 选用", route: "judge-selection", criteria: DEFAULT_SELECTION_CRITERIA_TEXT, sentinels: ["SENTINEL_OUTPUT"] },
    D2: { label: "模型判断", route: "judge-decision", criteria: DEFAULT_DECISION_CRITERIA_TEXT, sentinels: ["SENTINEL_OUTPUT"] },
    H4: { label: "工具侧", route: "judge-execution", criteria: DEFAULT_EXECUTION_CRITERIA_TEXT, sentinels: ["SENTINEL_OUTPUT", "SENTINEL_TOOL_RESULT"] },
    H4E: { label: "工具运行条件", route: "judge-tool-runtime", criteria: DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT, sentinels: ["SENTINEL_OUTPUT", "SENTINEL_PRIOR_REASON"] },
    E1: { label: "运行条件", route: "judge-environment", criteria: DEFAULT_ENVIRONMENT_CRITERIA_TEXT, sentinels: ["SENTINEL_OUTPUT"] },
  };

  test("9 个节点分发表：路由、判断标准、材料哨兵、公共字段透传", async () => {
    const nodes = judgeNodes.buildCascadeJudgeNodes(deps);
    assert.deepEqual(
      Object.keys(nodes).sort(),
      Object.keys(nodeSpecs).sort(),
      "分发表恰好覆盖 9 个在用节点",
    );
    for (const [id, spec] of Object.entries(nodeSpecs)) {
      queue.push((href, init) => {
        const body = JSON.parse(init.body);
        return stubResponse(200, {
          ok: true,
          mode: "mock",
          model: "mock-model",
          result: { decision: "yes", reason: "R", askUser: null },
          raw: "RAW-TEXT",
          citationContext: { requestId: body.requestId },
        });
      });
      const response = await nodes[id].run(common);
      assert.equal(response.ok, true, `${spec.label} 客户端成功分支`);
      const call = calls.find((c) => c.url === `/api/assist/${spec.route}?source=live`);
      assert.ok(call, `${spec.label} 应请求 ${spec.route}`);
      const body = JSON.parse(call.init.body);
      assert.equal(body.criteriaText, spec.criteria, `${spec.label} 判断标准常量`);
      const materialsJson = JSON.stringify(body.materials);
      for (const sentinel of spec.sentinels) {
        assert.ok(materialsJson.includes(sentinel), `${spec.label} 材料应含 ${sentinel}`);
      }
      assert.equal(body.issueBrief, common.issueBrief, `${spec.label} issueBrief 透传`);
      assert.equal(body.traceId, "t-1", `${spec.label} traceId 透传`);
      assert.equal(body.configRevision, "rev-test", `${spec.label} configRevision 透传`);
      assert.deepEqual(body.cascadePriorJson, common.cascadePriorJson, `${spec.label} cascadePriorJson 透传`);
      assert.deepEqual(body.sourceContext, common.sourceContext, `${spec.label} sourceContext 透传`);
      assert.deepEqual(body.traceStepsJson, common.traceStepsJson, `${spec.label} traceStepsJson 透传`);
      assert.deepEqual(body.sessionNeighborsJson, common.sessionNeighborsJson, `${spec.label} sessionNeighborsJson 透传`);
    }
    // 两个带专属字段的节点：旁证明细随请求体透传
    const h1aCall = calls.find((c) => c.url === "/api/assist/judge-history-action?source=live");
    const h1aBody = JSON.parse(h1aCall.init.body);
    assert.ok(
      JSON.stringify(h1aBody.historyActionBreakdown).includes("SENTINEL_TOOL_RESULT"),
      "历史取回发起 historyActionBreakdown 透传",
    );
    assert.ok(
      JSON.stringify(h1aBody.historyActionBreakdown).includes("open_app"),
      "历史取回发起 调用名透传",
    );
    const h4eCall = calls.find((c) => c.url === "/api/assist/judge-tool-runtime?source=live");
    const h4eBody = JSON.parse(h4eCall.init.body);
    assert.equal(
      h4eBody.toolRuntimeBreakdown.priorReason,
      "SENTINEL_PRIOR_REASON",
      "工具运行条件 toolRuntimeBreakdown.priorReason 透传",
    );
  });

  test("决策读取兜底：模型输入读 gate、Prompt 装配读 assembly、其余读 decision", async () => {
    const nodes = judgeNodes.buildCascadeJudgeNodes(deps);
    assert.equal(nodes.D1.readDecision({ gate: "no" }), "no", "模型输入缺 decision 时读 gate");
    assert.equal(nodes.D1.readDecision({ decision: "yes", gate: "no" }), "yes", "模型输入 decision 优先");
    assert.equal(nodes.H2.readDecision({ assembly: "yes" }), "yes", "Prompt 装配缺 decision 时读 assembly");
    assert.equal(nodes.H2.readDecision({ decision: "no", assembly: "yes" }), "no", "Prompt 装配 decision 优先");
    for (const id of ["H1", "H1A", "H3", "D2", "H4", "H4E", "E1"]) {
      assert.equal(nodes[id].readDecision({ decision: "no" }), "no", `${id} 读 decision`);
    }
  });

  test("判定映射：失败抛错、成功信封、raw 兜底、非法决策归证据不足", async () => {
    await assert.rejects(
      judgeNodes.cascadeJudgeVerdict({ ok: false, error: "尚未配置" }, (result) => result.decision),
      /尚未配置/,
      "失败分支应抛 response.error",
    );
    const result = { decision: "no", reason: "理由原文", askUser: "需要补充 X" };
    const verdict = await judgeNodes.cascadeJudgeVerdict(
      {
        ok: true,
        mode: "mock",
        model: "mock-model",
        result,
        raw: "RAW-TEXT",
        prompt: { system: "S", user: "U" },
        citationContext: { requestId: "r-1" },
      },
      (r) => r.decision,
    );
    assert.deepEqual(
      verdict,
      {
        decision: "no",
        reason: "理由原文",
        askUser: "需要补充 X",
        detail: {
          source: "api",
          parsed: result,
          citationContext: { requestId: "r-1" },
          prompt: { system: "S", user: "U" },
          raw: "RAW-TEXT",
        },
      },
      "成功分支信封",
    );
    const noRaw = await judgeNodes.cascadeJudgeVerdict(
      { ok: true, mode: "mock", model: "m", result: { decision: "yes", reason: "R", askUser: null } },
      (r) => r.decision,
    );
    assert.equal(
      noRaw.detail.raw,
      JSON.stringify({ decision: "yes", reason: "R", askUser: null }, null, 2),
      "raw 兜底",
    );
    assert.equal(noRaw.reason, "R", "reason 直传");
    assert.equal(noRaw.askUser, null, "askUser 直传");
    const na = await judgeNodes.cascadeJudgeVerdict(
      { ok: true, mode: "mock", model: "m", result: { decision: "na", reason: "R", askUser: null } },
      (r) => r.decision,
    );
    assert.equal(na.decision, "na", "na 决策保留");
    const invalid = await judgeNodes.cascadeJudgeVerdict(
      { ok: true, mode: "mock", model: "m", result: { decision: "乱填", reason: "R", askUser: null } },
      (r) => r.decision,
    );
    assert.equal(invalid.decision, "unknown", "非法决策归证据不足");
    const missing = await judgeNodes.cascadeJudgeVerdict(
      { ok: true, mode: "mock", model: "m", result: { reason: "R", askUser: null } },
      (r) => r.decision,
    );
    assert.equal(missing.decision, "unknown", "缺决策归证据不足");
  });

  test("未知节点占位判定：按「是」继续、来源标记 stub", async () => {
    const stub = await judgeNodes.stubNodeVerdict("D2S");
    const parsed = { source: "stub", nodeId: "D2S", decision: "yes", reason: stub.reason };
    assert.deepEqual(
      stub,
      {
        decision: "yes",
        reason: "「harness是否有优化空间」暂无专用 AI辅助核对，级联按「是」继续。",
        detail: { source: "stub", parsed, raw: JSON.stringify(parsed, null, 2) },
      },
      "占位判定形状",
    );
  });
} finally {
  await server.close();
}
