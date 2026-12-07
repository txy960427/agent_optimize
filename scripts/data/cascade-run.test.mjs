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
      selectionFault: "skill",
    });
    assert.equal(run.findings[0].objectId, "skill");
    assert.equal(run.selectionFault, "skill");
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
      selectionFault: "tool",
    });
    assert.ok(
      run.threads.some((t) => t.id === "main-cont" && t.currentNodeId === "H4"),
    );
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
} finally {
  await server.close();
}
