// 共享级联状态机：服务端编排与前端展示共用一份实现。
// 先在共享包缺失时红灯；实现后转绿，且前端 cascade-run.ts 必须重导出同一实现。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const shared = await import("@agent-optimize/shared/cascade-run.mjs");

test("共享状态机：D1 否 → H1 是 → H2 否落 @prompt", () => {
  let run = shared.createCascadeRun();
  assert.equal(run.entry, "D1");
  assert.deepEqual(shared.cascadeActiveWork(run), { threadId: "main", nodeId: "D1" });
  run = shared.applyCascadeVerdict(run, { threadId: "main", nodeId: "D1", decision: "no", reason: "输入不足" });
  assert.equal(shared.cascadeActiveWork(run)?.nodeId, "H1");
  run = shared.applyCascadeVerdict(run, { threadId: "main", nodeId: "H1", decision: "yes", reason: "取回正常" });
  run = shared.applyCascadeVerdict(run, { threadId: "main", nodeId: "H2", decision: "no", reason: "装配缺失" });
  assert.equal(run.status, "done");
  assert.equal(run.answers.H1, "yes");
  assert.deepEqual(
    run.findings.map((f) => ({ objectId: f.objectId, nodeId: f.nodeId, primary: f.primary })),
    [{ objectId: "prompt", nodeId: "H2", primary: true }],
  );
  assert.equal(shared.cascadeActiveWork(run), null);
});

test("共享状态机：askUser 转 unknown 暂停、error 暂停、stop 清理 running", () => {
  let run = shared.createCascadeRun();
  run = shared.cascadeMarkRunning(run, "main", "D1");
  run = shared.applyCascadeVerdict(run, {
    threadId: "main",
    nodeId: "D1",
    decision: "yes",
    reason: "",
    askUser: "请补充问题预期",
  });
  assert.equal(run.status, "paused");
  assert.equal(run.steps.at(-1).decision, "unknown");
  assert.match(run.steps.at(-1).reason, /需要补充/);

  let stopped = shared.createCascadeRun();
  stopped = shared.cascadeMarkRunning(stopped, "main", "D1");
  stopped = shared.stopCascadeRun(stopped);
  assert.equal(stopped.status, "stopped");
  assert.equal(stopped.steps.some((s) => s.status === "running"), false);
});

test("共享状态机：旁挂只写一次，判是保留次对象；runKey 稳定", () => {
  let run = shared.createCascadeRun();
  run = shared.applyCascadeSideJudgment(run, {
    decision: "yes",
    secondary: "prompt",
    reason: "补充示例即可",
  });
  assert.equal(run.sideJudgment.decision, "yes");
  assert.equal(run.sideJudgment.secondary, "prompt");
  const key = shared.cascadeRunKey(run);
  const again = shared.applyCascadeSideJudgment(run, {
    decision: "no",
    secondary: null,
    reason: "第二次",
  });
  assert.equal(again, run);
  assert.equal(shared.cascadeRunKey(again), key);
});

test("前端 cascade-run.ts 重导出共享状态机", () => {
  const source = readFileSync(new URL("../../apps/web/src/domain/cascade-run.ts", import.meta.url), "utf8");
  assert.match(source, /@agent-optimize\/shared\/cascade-run\.mjs/);
  assert.equal(source.includes("function applyCascadeVerdict"), false);
});
