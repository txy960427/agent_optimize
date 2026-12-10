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
    applyCascadeVerdict,
    cascadeActiveWork,
    cascadePriorReasons,
    createCascadeRun,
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
} finally {
  await server.close();
}
