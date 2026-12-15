// 等级 3 批 1 特征测试：10 个辅助面板 → 1 张规格表（assist-judge-specs）。
// 把每个面板与骨架的差异逐条钉死——判断客户端路由、判断标准常量、材料构造
// （真实 desk 构造器 + 哨兵输入）、专属请求字段（历史取回发起/工具运行条件）、
// 落库映射（applyToForm 样例输出：草稿型/总问型/次优化型）、落库形状、决策兜底
// 字段（模型输入读 gate、Prompt 装配读 assembly）、判定行前缀、核对清单开关、
// 文案（按钮提示/面板标题/引用标签/外层类名/按钮文字）。
// 先写红（pages/work/assist-judge-specs.ts 尚不存在），再建通用面板逐面板切换；
// 迁移后本文件必须保持全绿——这是「改结构不改行为」的面板级合同。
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
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
import { DEFAULT_GATE_CRITERIA_TEXT } from "@agent-optimize/shared/assist-gate.mjs";
import { DEFAULT_HISTORY_CRITERIA_TEXT } from "@agent-optimize/shared/assist-history.mjs";
import { DEFAULT_HISTORY_ACTION_CRITERIA_TEXT } from "@agent-optimize/shared/assist-history-action.mjs";
import { DEFAULT_ASSEMBLY_CRITERIA_TEXT } from "@agent-optimize/shared/assist-assembly.mjs";
import { DEFAULT_SELECTION_CRITERIA_TEXT } from "@agent-optimize/shared/assist-selection.mjs";
import { DEFAULT_DECISION_CRITERIA_TEXT } from "@agent-optimize/shared/assist-decision.mjs";
import { DEFAULT_HARNESS_SPACE_CRITERIA_TEXT } from "@agent-optimize/shared/assist-harness-space.mjs";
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
  const specsMod = await server.ssrLoadModule("/src/pages/work/assist-judge-specs.ts");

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

  // 真实 desk 构造器 + 哨兵输入（与实操台各 useMemo 同参）。哨兵落点沿用级联台
  // 测试已探针核实过的结论：SENTINEL_OUTPUT 经步骤背景进全部面板；SENTINEL_TOOL_RESULT
  // 进模型输入/历史取回发起/工具侧；SENTINEL_PRIOR_REASON 只进工具运行条件。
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
  const inputBreakdown = desk.deskInputBreakdown(input, source.inputPrefix);
  const env = desk.deskEnvironmentBreakdown({ stepObservations: [], traceObservations: [] });
  const deps = {
    inputBreakdown,
    stepOutput: desk.deskStepOutput(output),
    stepResults: tools,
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
    environmentRecords: env.records,
    assemblyStructure: desk.deskAssemblyStructure(inputBreakdown),
  };

  // 10 个面板规格的期望：路由、判断标准常量、材料哨兵、落库形状、决策兜底、
  // 判定行前缀（applied=三元「建议结果：/已写入：」、written=固定「已写入：」）、
  // 核对清单开关、专属请求字段。
  const specExpect = {
    D1: {
      label: "模型输入",
      route: "judge-gate",
      criteria: DEFAULT_GATE_CRITERIA_TEXT,
      sentinels: ["SENTINEL_OUTPUT", "SENTINEL_TOOL_RESULT"],
      applyKind: "gate",
      decisionFallback: "gate",
      verdictPrefix: "applied",
      hasChecks: false,
    },
    H1: {
      label: "历史信息取回",
      route: "judge-history",
      criteria: DEFAULT_HISTORY_CRITERIA_TEXT,
      sentinels: ["SENTINEL_OUTPUT"],
      applyKind: "draft",
      verdictPrefix: "written",
      hasChecks: false,
    },
    H1A: {
      label: "历史取回发起",
      route: "judge-history-action",
      criteria: DEFAULT_HISTORY_ACTION_CRITERIA_TEXT,
      sentinels: ["SENTINEL_OUTPUT", "SENTINEL_TOOL_RESULT"],
      applyKind: "draft",
      verdictPrefix: "written",
      hasChecks: false,
      extraField: "historyActionBreakdown",
    },
    H2: {
      label: "Prompt 装配",
      route: "judge-assembly",
      criteria: DEFAULT_ASSEMBLY_CRITERIA_TEXT,
      sentinels: ["SENTINEL_OUTPUT"],
      applyKind: "draft",
      decisionFallback: "assembly",
      verdictPrefix: "applied",
      hasChecks: true,
    },
    H3: {
      label: "Skill 选用",
      route: "judge-selection",
      criteria: DEFAULT_SELECTION_CRITERIA_TEXT,
      sentinels: ["SENTINEL_OUTPUT"],
      applyKind: "draft",
      verdictPrefix: "written",
      hasChecks: true,
    },
    D2: {
      label: "模型判断",
      route: "judge-decision",
      criteria: DEFAULT_DECISION_CRITERIA_TEXT,
      sentinels: ["SENTINEL_OUTPUT"],
      applyKind: "draft",
      verdictPrefix: "applied",
      hasChecks: true,
    },
    D2S: {
      label: "harness 优化空间",
      route: "judge-harness-space",
      criteria: DEFAULT_HARNESS_SPACE_CRITERIA_TEXT,
      sentinels: ["SENTINEL_OUTPUT"],
      applyKind: "secondary",
      verdictPrefix: "applied",
      hasChecks: false,
    },
    H4: {
      label: "工具侧",
      route: "judge-execution",
      criteria: DEFAULT_EXECUTION_CRITERIA_TEXT,
      sentinels: ["SENTINEL_OUTPUT", "SENTINEL_TOOL_RESULT"],
      applyKind: "draft",
      verdictPrefix: "written",
      hasChecks: true,
    },
    H4E: {
      label: "工具运行条件",
      route: "judge-tool-runtime",
      criteria: DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT,
      sentinels: ["SENTINEL_OUTPUT", "SENTINEL_PRIOR_REASON"],
      applyKind: "draft",
      verdictPrefix: "written",
      hasChecks: false,
      extraField: "toolRuntimeBreakdown",
    },
    E1: {
      label: "运行条件",
      route: "judge-environment",
      criteria: DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
      sentinels: ["SENTINEL_OUTPUT"],
      applyKind: "draft",
      verdictPrefix: "written",
      hasChecks: false,
    },
  };

  const commonRequest = {
    issueBrief: "SENTINEL_BRIEF 打开 Viewer 应前台打开",
    sessionId: "s-1",
    traceId: "t-1",
    stepLabel: "步骤 2",
    stepIndex: 2,
    stepCount: 5,
    observationName: "obs-1",
    sourceContext: { sourceFingerprint: "fp-1", sourceVersion: 1, positionKey: "k1", modelObservationId: "o1" },
    traceStepsJson: [{ index: 1, name: "打开 Viewer" }],
    sessionNeighborsJson: [{ id: "t-0" }],
    cascadePriorJson: [{ nodeId: "D1", decision: "yes" }],
  };

  test("10 个面板规格：路由、判断标准、材料哨兵、公共字段透传、专属字段", async () => {
    const specs = specsMod.assistJudgeSpecs;
    assert.deepEqual(
      Object.keys(specs).sort(),
      Object.keys(specExpect).sort(),
      "规格表恰好覆盖 10 个在用面板",
    );
    for (const [id, expect] of Object.entries(specExpect)) {
      const spec = specs[id];
      assert.ok(spec, `${expect.label} 规格存在`);
      assert.equal(spec.nodeId, id, `${expect.label} nodeId`);
      const materials = spec.buildMaterials(deps);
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
      const response = await spec.run({ ...commonRequest, materials }, deps);
      assert.equal(response.ok, true, `${expect.label} 客户端成功分支`);
      const call = calls.find((c) => c.url === `/api/assist/${expect.route}?source=live`);
      assert.ok(call, `${expect.label} 应请求 ${expect.route}`);
      const body = JSON.parse(call.init.body);
      assert.equal(body.criteriaText, expect.criteria, `${expect.label} 判断标准常量`);
      const materialsJson = JSON.stringify(body.materials);
      for (const sentinel of expect.sentinels) {
        assert.ok(materialsJson.includes(sentinel), `${expect.label} 材料应含 ${sentinel}`);
      }
      assert.equal(body.issueBrief, commonRequest.issueBrief, `${expect.label} issueBrief 透传`);
      assert.equal(body.traceId, "t-1", `${expect.label} traceId 透传`);
      assert.equal(body.sessionId, "s-1", `${expect.label} sessionId 透传`);
      // 面板不显式传 configRevision：客户端注入当前运行时版本（与 409 守卫对齐）
      assert.equal(body.configRevision, "rev-test", `${expect.label} configRevision 注入`);
      assert.deepEqual(body.sourceContext, commonRequest.sourceContext, `${expect.label} sourceContext 透传`);
      assert.deepEqual(body.traceStepsJson, commonRequest.traceStepsJson, `${expect.label} traceStepsJson 透传`);
      assert.deepEqual(body.sessionNeighborsJson, commonRequest.sessionNeighborsJson, `${expect.label} sessionNeighborsJson 透传`);
      assert.deepEqual(body.cascadePriorJson, commonRequest.cascadePriorJson, `${expect.label} cascadePriorJson 透传`);
    }
    // 两个带专属请求字段的面板：明细随请求体透传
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

  test("落库形状、决策兜底、判定行前缀、核对清单开关逐规格钉死", async () => {
    const specs = specsMod.assistJudgeSpecs;
    for (const [id, expect] of Object.entries(specExpect)) {
      const spec = specs[id];
      assert.equal(spec.applyKind, expect.applyKind, `${expect.label} 落库形状`);
      assert.equal(spec.decisionFallback ?? null, expect.decisionFallback ?? null, `${expect.label} 决策兜底字段`);
      assert.equal(spec.verdictPrefix, expect.verdictPrefix, `${expect.label} 判定行前缀`);
      assert.equal(spec.hasChecks, expect.hasChecks, `${expect.label} 核对清单开关`);
    }
    // 判定行后缀与结果区插槽：仅 harness 优化空间走专属分支
    assert.equal(specs.D2S.verdictSpan, "harnessSpace", "harness 优化空间判定行后缀");
    assert.equal(specs.D2S.resultExtra, "harnessSpace", "harness 优化空间结果区插槽");
    assert.equal(specs.D2S.className, "pt-assist pt-harness-space-assist", "harness 优化空间外层类名");
    for (const id of Object.keys(specExpect)) {
      if (id === "D2S") continue;
      assert.equal(specs[id].verdictSpan, "apply", `${specExpect[id].label} 判定行后缀`);
      assert.equal(specs[id].resultExtra, "none", `${specExpect[id].label} 结果区插槽`);
      assert.equal(specs[id].className, "pt-assist pt-gate-assist", `${specExpect[id].label} 外层类名`);
    }
  });

  test("落库映射样例：草稿型/总问型/次优化型 + 需补充分支不落库", async () => {
    const specs = specsMod.assistJudgeSpecs;
    const sample = { decision: "no", reason: "理由R", askUser: null };
    for (const [id, expect] of Object.entries(specExpect)) {
      const spec = specs[id];
      if (expect.applyKind === "gate") {
        assert.deepEqual(
          spec.applyToForm(sample),
          { gateDraft: "no", gateNote: "理由R", applied: true },
          `${expect.label} 总问型落库映射`,
        );
      } else if (expect.applyKind === "secondary") {
        assert.deepEqual(
          spec.applyToForm(sample),
          { draft: "no", secondary: null, note: "理由R", applied: true },
          `${expect.label} 判否不记次优化`,
        );
        assert.deepEqual(
          spec.applyToForm({ decision: "yes", secondary: "prompt", reason: "理由R", askUser: null }),
          { draft: "yes", secondary: "prompt", note: "理由R", applied: true },
          `${expect.label} 判是记次优化对象`,
        );
      } else if (id === "H3") {
        // Skill 选用的映射带固定空字段 selectionFault（原面板照搬）
        assert.deepEqual(
          spec.applyToForm(sample),
          { draft: "no", note: "理由R", selectionFault: "", applied: true },
          `${expect.label} 草稿型落库映射`,
        );
      } else {
        assert.deepEqual(
          spec.applyToForm(sample),
          { draft: "no", note: "理由R", applied: true },
          `${expect.label} 草稿型落库映射`,
        );
      }
      assert.equal(
        spec.applyToForm({ decision: "yes", reason: "R", askUser: "缺X" }).applied,
        false,
        `${expect.label} 需补充分支不落库`,
      );
    }
  });

  test("文案逐规格钉死：按钮提示、面板标题、引用标签、按钮文字", async () => {
    const specs = specsMod.assistJudgeSpecs;
    const texts = {
      D1: {
        buttonTitle: "根据四 Tab 材料与问题与预期，建议总问选项；已填写问题与预期时直接开始",
        panelAriaLabel: "辅助判断本步输入",
        nodeLabel: "输入",
      },
      H1: {
        buttonTitle: "根据历史材料与问题与预期，建议是否正确取回；已填写问题与预期时直接开始",
        panelAriaLabel: "辅助判断历史取回",
        nodeLabel: "历史取回",
      },
      H1A: {
        buttonTitle: "根据取回类调用与历史旁证，建议是否已发起取回；已填写问题与预期时直接开始",
        panelAriaLabel: "辅助判断历史取回发起",
        nodeLabel: "历史取回发起",
      },
      H2: {
        buttonTitle: "根据本步装配与问题与预期，建议是否按规范；已填写问题与预期时直接开始",
        panelAriaLabel: "辅助判断 Prompt 装配",
        nodeLabel: "装配",
      },
      H3: {
        buttonTitle: "根据本步 Skill 选用与问题与预期，建议是否合理；已填写问题与预期时直接开始",
        panelAriaLabel: "辅助判断 Skill 选用",
        nodeLabel: "Skill 选用",
      },
      D2: {
        buttonTitle: "根据本步决策与问题与预期，建议是否正确；已填写问题与预期时直接开始",
        panelAriaLabel: "辅助判断本步决策",
        nodeLabel: "决策",
      },
      D2S: {
        buttonTitle: "模型判断已判否；判断动手改模型前，harness 侧是否还有低成本改进可试；已填写问题与预期时直接开始",
        panelAriaLabel: "harness是否有优化空间旁挂判断",
        nodeLabel: "harness是否有优化空间",
      },
      H4: {
        buttonTitle: "根据本步执行配对与问题与预期，建议是否按约定完成；已填写问题与预期时直接开始",
        panelAriaLabel: "辅助判断工具执行",
        nodeLabel: "执行",
      },
      H4E: {
        buttonTitle: "根据失败线索判断运行条件是否支撑；已填写问题与预期时直接开始",
        panelAriaLabel: "辅助判断工具运行条件",
        nodeLabel: "工具运行条件",
      },
      E1: {
        buttonTitle: "根据环境与安全监测材料，建议环境是否正常；已填写问题与预期时直接开始",
        panelAriaLabel: "辅助判断环境",
        nodeLabel: "环境",
      },
    };
    for (const [id, expect] of Object.entries(texts)) {
      const spec = specs[id];
      assert.equal(spec.buttonTitle, expect.buttonTitle, `${specExpect[id].label} 按钮提示`);
      assert.equal(spec.panelAriaLabel, expect.panelAriaLabel, `${specExpect[id].label} 面板标题`);
      assert.equal(spec.nodeLabel, expect.nodeLabel, `${specExpect[id].label} 引用标签`);
      assert.equal(spec.buttonLabel, id === "D2S" ? "AI辅助旁挂判断" : "AI辅助判断", `${specExpect[id].label} 按钮文字`);
      assert.equal(spec.buttonLoadingLabel, id === "D2S" ? "旁挂判断中…" : "判断中…", `${specExpect[id].label} 按钮加载文字`);
    }
  });

  // 批 2/3/4 接线特征：实操台 10 个在用节点的接线收进 assistJudgeRows 一张表，
  // 渲染经规格表按行取规格；旧面板文件删除且全仓无组件引用。共享层的类型名与
  // apply*AssistToForm 函数名不在本断言范围（模块说明符不同，不会命中）。
  test("实操台接线：10 个在用节点全部收入接线表，旧面板文件删除且无引用", () => {
    const webRoot = fileURLToPath(new URL("../../apps/web/", import.meta.url));
    const practice = readFileSync(join(webRoot, "src", "pages", "work", "PracticeDecision.tsx"), "utf8");
    const tableMatch = practice.match(/const assistJudgeRows[\s\S]*?\n\s*\];/);
    assert.ok(tableMatch, "应存在 assistJudgeRows 接线表");
    for (const id of ["D1", "H1", "H1A", "H2", "H3", "H4", "H4E", "E1", "D2", "D2S"]) {
      assert.ok(
        new RegExp(`nodeId: "${id}"`).test(tableMatch[0]),
        `${specExpect[id].label} 应在接线表中`,
      );
    }
    assert.ok(
      /assistJudgeSpecs\[row\.nodeId\]/.test(practice),
      "渲染应经规格表按行取规格",
    );
    // 模型输入是总问型：走 onApplyGate 落库通道；harness 优化空间是次优化型：走 onApplySecondary
    assert.ok(/onApplyGate:/.test(tableMatch[0]), "模型输入 总问型落库通道 onApplyGate");
    assert.ok(/onApplySecondary:/.test(tableMatch[0]), "harness 优化空间 次优化型落库通道 onApplySecondary");
    // 旧面板文件已删除（批 1 两个 + 批 2 七个 + 批 3 一个）
    const removedPanels = [
      "AssemblyAssist",
      "SelectionAssist",
      "GateAssist",
      "HistoryAssist",
      "HistoryActionAssist",
      "ExecutionAssist",
      "ToolRuntimeAssist",
      "EnvironmentAssist",
      "DecisionAssist",
      "HarnessSpaceAssist",
    ];
    for (const name of removedPanels) {
      assert.equal(
        existsSync(join(webRoot, "src", "pages", "work", `${name}.tsx`)),
        false,
        `${name}.tsx 应删除`,
      );
    }
    // 全仓无旧面板组件引用
    const panelImportPattern =
      /from\s+["'][^"']*\b(AssemblyAssist|SelectionAssist|GateAssist|HistoryAssist|HistoryActionAssist|ExecutionAssist|ToolRuntimeAssist|EnvironmentAssist|DecisionAssist|HarnessSpaceAssist)\b["']/;
    function listSourceFiles(dir) {
      const out = [];
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) out.push(...listSourceFiles(path));
        else if (/\.(ts|tsx)$/.test(entry.name)) out.push(path);
      }
      return out;
    }
    for (const file of listSourceFiles(join(webRoot, "src"))) {
      assert.equal(
        panelImportPattern.test(readFileSync(file, "utf8")),
        false,
        `${file} 不应引用旧面板组件`,
      );
    }
  });

  // 批 4 收表特征：实操台只保留一处 AssistJudgePanel 渲染点，由接线表驱动；
  // 10 个调用块不再逐节点散写。
  test("实操台调用块收表：单一渲染点，10 块不再散写", () => {
    const webRoot = fileURLToPath(new URL("../../apps/web/", import.meta.url));
    const practice = readFileSync(join(webRoot, "src", "pages", "work", "PracticeDecision.tsx"), "utf8");
    const panelTagCount = (practice.match(/<AssistJudgePanel\b/g) || []).length;
    assert.equal(
      panelTagCount,
      1,
      `AssistJudgePanel JSX 应只出现 1 次（表驱动渲染），实际 ${panelTagCount}`,
    );
    assert.ok(
      /assistJudgeRows\s*\.filter\(/.test(practice),
      "渲染应经 assistJudgeRows.filter 按可见行驱动",
    );
  });
} finally {
  await server.close();
}
