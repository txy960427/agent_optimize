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
  const {
    applyCascadeSideJudgment,
    applyCascadeVerdict,
    cascadeActiveWork,
    cascadeFindingSource,
    cascadeMarkRunning,
    cascadePriorReasons,
    cascadeRecordDue,
    cascadeRunKey,
    createCascadeRun,
    stopCascadeRun,
  } = await server.ssrLoadModule("/src/domain/cascade-run.ts");

  test("createCascadeRun 从 D1 主线程开始", () => {
    const run = createCascadeRun();
    assert.equal(run.entry, "D1");
    assert.equal(run.threads[0].currentNodeId, "D1");
    assert.equal(cascadeActiveWork(run)?.nodeId, "D1");
  });

  test("D1 否前进到 H1；H3 否落 skill 后默认停（不开次要）", () => {
    let run = createCascadeRun();
    run = applyCascadeVerdict(run, {
      threadId: "main",
      nodeId: "D1",
      decision: "no",
      reason: "输入不足",
    });
    const main = run.threads.find((t) => t.id === "main");
    assert.equal(main?.currentNodeId, "H1");
    assert.equal(run.findings.length, 0);

    run = applyCascadeVerdict(run, {
      threadId: "main",
      nodeId: "H1",
      decision: "yes",
      reason: "历史已取回",
    });
    assert.equal(run.answers.H1, "yes");
    assert.equal(cascadeActiveWork(run)?.nodeId, "H2");

    run = applyCascadeVerdict(run, {
      threadId: "main",
      nodeId: "H2",
      decision: "yes",
      reason: "装配过",
    });
    run = applyCascadeVerdict(run, {
      threadId: "main",
      nodeId: "H3",
      decision: "no",
      reason: "选错 Skill",
    });
    assert.equal(run.findings[0].objectId, "skill");
    assert.equal(run.selectionFault, "");
    assert.equal(run.threads.some((t) => t.id === "main-cont"), false);
    assert.equal(run.status, "done");
    assert.deepEqual(
      cascadePriorReasons(run, "main").map((p) => p.nodeId),
      ["D1", "H1", "H2", "H3"],
    );
  });

  test("显式 continueAfterFinding 时 H3 否可开次要到 H4", () => {
    let run = createCascadeRun({ continueAfterFinding: true });
    run = applyCascadeVerdict(run, {
      threadId: "main",
      nodeId: "H3",
      decision: "no",
      reason: "选错",
    });
    assert.ok(
      run.threads.some((t) => t.id === "main-cont" && t.currentNodeId === "H4"),
    );
  });

  test("H4 否进 H4E；H4E 是落 tool，否落 environment", () => {
    let run = createCascadeRun();
    run = applyCascadeVerdict(run, {
      threadId: "main",
      nodeId: "H4",
      decision: "no",
      reason: "直连选错或执行不符",
    });
    assert.equal(run.findings.length, 0);
    assert.equal(run.threads[0].currentNodeId, "H4E");
    assert.equal(run.status, "running");
    run = applyCascadeVerdict(run, {
      threadId: "main",
      nodeId: "H4E",
      decision: "yes",
      reason: "运行条件够，仍属工具侧",
    });
    assert.equal(run.findings[0].objectId, "tool");
    assert.equal(run.status, "done");

    run = createCascadeRun();
    run = applyCascadeVerdict(run, {
      threadId: "main",
      nodeId: "H4",
      decision: "no",
      reason: "直连选错或执行不符",
    });
    run = applyCascadeVerdict(run, {
      threadId: "main",
      nodeId: "H4E",
      decision: "no",
      reason: "运行条件不支撑本次调用",
    });
    assert.equal(run.findings[0].objectId, "environment");
    assert.equal(run.status, "done");
  });

  test("D1 是后先进 E1；E1 否落 environment，显式继续扫时可开次要到 D2", () => {
    let run = createCascadeRun();
    run = applyCascadeVerdict(run, {
      threadId: "main",
      nodeId: "D1",
      decision: "yes",
      reason: "输入够",
    });
    assert.equal(cascadeActiveWork(run)?.nodeId, "E1");

    run = createCascadeRun({ continueAfterFinding: true });
    run = applyCascadeVerdict(run, {
      threadId: "main",
      nodeId: "D1",
      decision: "yes",
      reason: "输入够",
    });
    run = applyCascadeVerdict(run, {
      threadId: "main",
      nodeId: "E1",
      decision: "no",
      reason: "环境不可用",
    });
    assert.equal(run.findings[0].objectId, "environment");
    assert.ok(
      run.threads.some((t) => t.id === "main-cont" && t.currentNodeId === "D2"),
    );
  });
  test("各判断节点 askUser 优先于 yes/no：暂停且不灌入答案、不产出候选", () => {
    for (const nodeId of ["D1", "H1", "H2", "H3", "H4", "D2", "E1"]) {
      for (const decision of ["yes", "no"]) {
        const original = createCascadeRun({ entry: nodeId, continueAfterFinding: true });
        const detail = { source: "api", raw: "保留原始返回" };
        const run = applyCascadeVerdict(original, {
          threadId: "main", nodeId, decision,
          reason: "尚需核实", selectionFault: "tool",
          askUser: "请补充本步实际输入。", detail,
        });
        assert.equal(run.status, "paused", nodeId);
        assert.equal(cascadeActiveWork(run), null, nodeId);
        assert.deepEqual(run.answers, original.answers, nodeId);
        assert.deepEqual(run.findings, [], nodeId);
        assert.equal(run.selectionFault, original.selectionFault, nodeId);
        assert.equal(run.threads.length, 1, nodeId);
        assert.equal(run.steps[0].decision, "unknown", nodeId);
        assert.match(run.steps[0].reason, /请补充本步实际输入/);
        assert.deepEqual(run.steps[0].detail, detail);
      }
    }
  });

  test("上游已判结果保留；下游 askUser 不覆盖当前选项", () => {
    let run = createCascadeRun();
    run = applyCascadeVerdict(run, {
      threadId: "main", nodeId: "D1", decision: "yes", reason: "输入完整",
    });
    run = applyCascadeVerdict(run, {
      threadId: "main", nodeId: "E1", decision: "yes",
      reason: "", askUser: "还缺运行记录。",
    });
    assert.deepEqual(run.answers, { D1: "yes" });
    assert.equal(run.status, "paused");
    assert.equal(run.findings.length, 0);
  });
  test("引用待核实仍按模型结论推进；no 走 Harness，详情保留", () => {
    const detail = { source: "api", parsed: {decision:"no"}, citationContext: {
      version:1, requestId:"r", snapshotId:"s", mode:"short_quote", state:"needs_review",
      sources:[], resolutions:[], groups:[{state:"needs_review"}],
    } };
    const run = applyCascadeVerdict(createCascadeRun(), {
      threadId:"main",nodeId:"D1",decision:"no",reason:"标签不一致",detail,
    });
    assert.equal(run.steps[0].decision, "no");
    assert.equal(run.answers.D1, "no");
    assert.equal(cascadeActiveWork(run)?.nodeId, "H1");
    assert.deepEqual(run.findings,[]);
    assert.equal(run.steps[0].reason, "标签不一致");
    assert.deepEqual(run.steps[0].detail,detail);
  });
  test("旧 API 缺来源上下文仍按结论推进；unknown 本身暂停且不落答案", () => {
    const legacy=applyCascadeVerdict(createCascadeRun(),{threadId:"main",nodeId:"D1",decision:"yes",reason:"旧版结果",detail:{source:"api",parsed:{version:2,decision:"yes"}}});
    assert.equal(legacy.answers.D1,"yes");
    assert.equal(cascadeActiveWork(legacy)?.nodeId,"E1");
    const unknown=applyCascadeVerdict(createCascadeRun(),{threadId:"main",nodeId:"D1",decision:"unknown",reason:"材料不足",detail:{source:"api",citationContext:{version:1,requestId:"r",snapshotId:"s",mode:"short_quote",state:"pending",sources:[],resolutions:[],groups:[{state:"pending"}]}}});
    assert.equal(unknown.status,"paused");assert.deepEqual(unknown.answers,{});
  });

  test("问题出处：H4E 是落 tool，出处为上游 H4 的否（排除式归因）", () => {
    let run = createCascadeRun();
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "D1", decision: "yes", reason: "输入够" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "E1", decision: "yes", reason: "环境支撑" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "D2", decision: "yes", reason: "决策符合预期" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H4", decision: "no", reason: "返回无对应字段，属工具能力缺口" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H4E", decision: "yes", reason: "无运行类阻碍，归工具" });
    const finding = run.findings[0];
    assert.equal(finding.objectId, "tool");
    assert.equal(finding.nodeId, "H4E");
    const source = cascadeFindingSource(run, finding);
    assert.equal(source.nodeId, "H4");
    assert.equal(source.reason, "返回无对应字段，属工具能力缺口");
  });

  test("问题出处取同线程最近的否：H1A 是落 memory，出处为 H1 而非 D1", () => {
    let run = createCascadeRun();
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "D1", decision: "no", reason: "输入不齐" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H1", decision: "no", reason: "依赖历史但取回缺失" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H1A", decision: "yes", reason: "已见取回调用" });
    const finding = run.findings[0];
    assert.equal(finding.objectId, "memory");
    const source = cascadeFindingSource(run, finding);
    assert.equal(source.nodeId, "H1");
    assert.equal(source.reason, "依赖历史但取回缺失");
  });

  test("落对象那步自判否：出处维持它自己（不追上游否）", () => {
    let run = createCascadeRun();
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "D1", decision: "no", reason: "输入不齐" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H1", decision: "yes", reason: "历史取回正常" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H2", decision: "no", reason: "缺装系统提示词" });
    const finding = run.findings[0];
    assert.equal(finding.objectId, "prompt");
    const source = cascadeFindingSource(run, finding);
    assert.equal(source.nodeId, "H2");
    assert.equal(source.reason, "缺装系统提示词");
  });

  test("一路判是落 architecture：线程内无否步，出处维持落点自己", () => {
    let run = createCascadeRun();
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "D1", decision: "yes", reason: "输入够" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "E1", decision: "yes", reason: "环境支撑" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "D2", decision: "yes", reason: "决策符合预期" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H4", decision: "yes", reason: "无直连可核" });
    const finding = run.findings[0];
    assert.equal(finding.objectId, "architecture");
    const source = cascadeFindingSource(run, finding);
    assert.equal(source.nodeId, "H4");
    assert.equal(source.reason, "无直连可核");
  });

  test("落对象那步判 na：同样按排除式找最近否步", () => {
    let run = createCascadeRun();
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "D1", decision: "no", reason: "输入不齐" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H1", decision: "yes", reason: "历史取回正常" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H2", decision: "yes", reason: "装配规范" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H3", decision: "yes", reason: "无 Skill 场景" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H4", decision: "na", reason: "无直连可核" });
    const finding = run.findings[0];
    assert.equal(finding.objectId, "architecture");
    const source = cascadeFindingSource(run, finding);
    assert.equal(source.nodeId, "D1");
    assert.equal(source.reason, "输入不齐");
  });

  test("次要线程的问题出处只在本线程找：不借主线程的否", () => {
    let run = createCascadeRun({ continueAfterFinding: true });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H3", decision: "no", reason: "选错 Skill" });
    assert.equal(run.threads.find((t) => t.id === "main-cont")?.currentNodeId, "H4");
    run = applyCascadeVerdict(run, { threadId: "main-cont", nodeId: "H4", decision: "no", reason: "能力缺口" });
    run = applyCascadeVerdict(run, { threadId: "main-cont", nodeId: "H4E", decision: "yes", reason: "无运行类阻碍" });
    const toolFinding = run.findings.find((f) => f.objectId === "tool");
    assert.equal(toolFinding?.threadId, "main-cont");
    const source = cascadeFindingSource(run, toolFinding);
    assert.equal(source.nodeId, "H4");
    assert.equal(source.reason, "能力缺口");

    let run2 = createCascadeRun({ continueAfterFinding: true });
    run2 = applyCascadeVerdict(run2, { threadId: "main", nodeId: "H3", decision: "no", reason: "选错 Skill" });
    run2 = applyCascadeVerdict(run2, { threadId: "main-cont", nodeId: "H4", decision: "yes", reason: "无直连可核" });
    const archFinding = run2.findings.find((f) => f.objectId === "architecture");
    assert.equal(archFinding?.threadId, "main-cont");
    const source2 = cascadeFindingSource(run2, archFinding);
    assert.equal(source2.nodeId, "H4");
    assert.equal(source2.reason, "无直连可核");
  });

  test("落点那步不在记录里（异常旧档）：兜底用条目自己", () => {
    let run = createCascadeRun();
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "D1", decision: "yes", reason: "输入够" });
    const legacy = {
      id: "f-1",
      objectId: "tool",
      nodeId: "H4E",
      threadId: "main",
      reason: "旧档理由",
      primary: true,
    };
    const source = cascadeFindingSource(run, legacy);
    assert.equal(source.nodeId, "H4E");
    assert.equal(source.reason, "旧档理由");
  });

  test("旁挂判定：判是落次优化对象；不进 steps/threads、不占 maxSteps", () => {
    let run = createCascadeRun();
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "D1", decision: "yes", reason: "输入够" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "E1", decision: "yes", reason: "条件可用" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "D2", decision: "no", reason: "输入已够用仍选错" });
    assert.equal(run.findings[0].objectId, "model");
    const stepsBefore = run.steps.length;
    const threadsBefore = run.threads.length;
    run = applyCascadeSideJudgment(run, {
      decision: "yes",
      secondary: "prompt",
      reason: "输入超长且关键约束被淹没，先精简/置顶该约束",
    });
    assert.equal(run.sideJudgment.decision, "yes");
    assert.equal(run.sideJudgment.secondary, "prompt");
    assert.match(run.sideJudgment.reason, /精简/);
    // 旁挂不进走图循环：steps/threads 不变，不产生新线程
    assert.equal(run.steps.length, stepsBefore);
    assert.equal(run.threads.length, threadsBefore);
    assert.equal(run.threads.some((t) => t.id.includes("side")), false);
  });

  test("旁挂判定：判否/证据不足不落对象；追问按证据不足处理", () => {
    let run = createCascadeRun();
    run = applyCascadeSideJudgment(run, { decision: "no", secondary: null, reason: "输入已精简，先改模型" });
    assert.equal(run.sideJudgment.decision, "no");
    assert.equal(run.sideJudgment.secondary, null);

    let run2 = createCascadeRun();
    run2 = applyCascadeSideJudgment(run2, { decision: "unknown", secondary: null, reason: "看不出错在哪" });
    assert.equal(run2.sideJudgment.decision, "unknown");
    assert.equal(run2.sideJudgment.secondary, null);

    let run3 = createCascadeRun();
    run3 = applyCascadeSideJudgment(run3, {
      decision: "yes",
      secondary: "memory",
      reason: "",
      askUser: "请补充本步实际输入全文。",
    });
    assert.equal(run3.sideJudgment.decision, "unknown");
    assert.equal(run3.sideJudgment.secondary, null);
    assert.match(run3.sideJudgment.reason, /需要补充/);
  });

  test("旁挂判定：单次不级联，已有记录不再覆盖；非法对象不落", () => {
    let run = createCascadeRun();
    run = applyCascadeSideJudgment(run, { decision: "yes", secondary: "tool", reason: "入参描述含糊" });
    run = applyCascadeSideJudgment(run, { decision: "no", secondary: null, reason: "后来改判否" });
    assert.equal(run.sideJudgment.decision, "yes");
    assert.equal(run.sideJudgment.secondary, "tool");

    let run2 = createCascadeRun();
    run2 = applyCascadeSideJudgment(run2, { decision: "yes", secondary: "model", reason: "越界对象" });
    assert.equal(run2.sideJudgment.secondary, null);
  });

  test("cascadeRecordDue：终态且有 findings 才自动生成排查记录", () => {
    let run = createCascadeRun();
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H4", decision: "no", reason: "直连选错" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H4E", decision: "yes", reason: "归工具" });
    assert.equal(run.status, "done");
    assert.ok(run.findings.length > 0);
    assert.equal(cascadeRecordDue(run, {}), true);
  });

  test("cascadeRecordDue：运行中/暂停/无 findings 不生成", () => {
    const running = { status: "running", findings: [{ id: "f1" }] };
    assert.equal(cascadeRecordDue(running, {}), false);
    const paused = { status: "paused", findings: [{ id: "f1" }] };
    assert.equal(cascadeRecordDue(paused, {}), false);
    const idleNoFindings = { status: "done", findings: [] };
    assert.equal(cascadeRecordDue(idleNoFindings, {}), false);
  });

  test("cascadeRecordDue：同一次结论已生成过（marker）或改人工后不重复生成", () => {
    let run = createCascadeRun();
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H4", decision: "no", reason: "直连选错" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H4E", decision: "yes", reason: "归工具" });
    const key = cascadeRunKey(run);
    assert.equal(cascadeRecordDue(run, { practice: { cascadeAppliedKey: key } }), false);
    assert.equal(cascadeRecordDue(run, { practice: { reviewMode: "manual" } }), false);
  });

  test("cascadeRecordDue：重跑后结论有变则再次生成", () => {
    let run = createCascadeRun();
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H4", decision: "no", reason: "直连选错" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H4E", decision: "yes", reason: "归工具" });
    const key = cascadeRunKey(run);
    let rerun = createCascadeRun();
    rerun = applyCascadeVerdict(rerun, { threadId: "main", nodeId: "H4", decision: "no", reason: "另一次直连选错" });
    rerun = applyCascadeVerdict(rerun, { threadId: "main", nodeId: "H4E", decision: "no", reason: "转环境" });
    assert.notEqual(cascadeRunKey(rerun), key);
    assert.equal(cascadeRecordDue(rerun, { practice: { cascadeAppliedKey: key } }), true);
  });

  test("cascadeRecordDue：H4 入口无 gateAnswer，靠 marker 防循环", () => {
    let run = createCascadeRun({ entry: "H4" });
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "H4", decision: "yes", reason: "归架构" });
    assert.equal(run.status, "done");
    assert.ok(run.findings.length > 0);
    assert.equal(cascadeRecordDue(run, {}), true);
    assert.equal(
      cascadeRecordDue(run, { practice: { cascadeAppliedKey: cascadeRunKey(run) } }),
      false,
    );
  });

  test("cascadeRecordDue：stopped 终态带 findings 也生成（与原写入按钮同口径）", () => {
    const stopped = { status: "stopped", findings: [{ id: "f1" }] };
    assert.equal(cascadeRecordDue(stopped, {}), true);
  });

  test("stopCascadeRun：running 复位 stopped 并剔除判断中步骤；终态原样", () => {
    let run = createCascadeRun();
    run = cascadeMarkRunning(run, "main", "D1");
    run = applyCascadeVerdict(run, { threadId: "main", nodeId: "D1", decision: "yes", reason: "输入没问题" });
    run = cascadeMarkRunning(run, "main", "H1");
    assert.equal(run.status, "running");
    assert.ok(run.steps.some((s) => s.status === "running"));

    const stopped = stopCascadeRun(run);
    assert.equal(stopped.status, "stopped");
    assert.equal(stopped.steps.some((s) => s.status === "running"), false);
    assert.equal(stopped.steps.filter((s) => s.nodeId === "D1").length, 1);
    // 线程不动：停在哪一问仍可从 currentNodeId 看出
    assert.equal(stopped.threads.find((t) => t.id === "main")?.currentNodeId, "H1");

    // 已停止且无进行中步骤 → 同引用原样返回
    assert.equal(stopCascadeRun(stopped), stopped);
    // done / paused 终态不被改写
    assert.equal(stopCascadeRun({ ...stopped, status: "done" }).status, "done");
    assert.equal(stopCascadeRun({ ...stopped, status: "paused" }).status, "paused");
    // 旧缓存：stopped 但残留「判断中」步骤 → 一并清掉
    const legacy = {
      ...stopped,
      steps: [...stopped.steps, { id: "s-x", threadId: "main", nodeId: "H2", status: "running" }],
    };
    assert.equal(stopCascadeRun(legacy).steps.some((s) => s.status === "running"), false);
  });
} finally {
  await server.close();
}
