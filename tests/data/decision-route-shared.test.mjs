// 共享诊断路由表：前后端共用的单一事实源。
// 路由、分支、序号、短名与推导逻辑原在 apps/web/src/domain/data.ts；服务端编排下沉后，
// 两端必须 import 同一实现。本文件先在共享包缺失时红灯，实现后转绿。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

const shared = await import("@agent-optimize/shared/decision-route.mjs");

test("路由表：9 题顺序与 D1 分支", () => {
  assert.deepEqual(
    shared.decisionBranches.map((item) => item.id),
    ["D1", "H1", "H1A", "H2", "H3", "H4", "H4E", "D2", "E1"],
  );
  const d1 = shared.decisionBranches.find((item) => item.id === "D1");
  assert.equal(d1.yes, "E1");
  assert.equal(d1.no, "H1");
  assert.equal(shared.decisionNodes.length, 8);
  assert.equal(shared.decisionQuestionIndex("D1"), 1);
  assert.equal(shared.decisionQuestionIndex("D2"), 9);
  assert.equal(shared.decisionQuestionIndex("D2S"), null);
});

test("路由判定：是/否/旧档 na 兼容/未知", () => {
  assert.equal(shared.decisionTarget("D1", "yes"), "E1");
  assert.equal(shared.decisionTarget("D1", "no"), "H1");
  assert.equal(shared.decisionTarget("D1", "unknown"), null);
  assert.equal(shared.decisionTarget("H3", "no"), "@skill");
  assert.equal(shared.decisionTarget("H3", "na"), "H4");
  assert.equal(shared.decisionTarget("H4", "yes"), "@architecture");
  assert.equal(shared.decisionTarget("H4E", "yes"), "@tool");
  assert.equal(shared.decisionTarget("H4E", "no"), "@environment");
  assert.equal(shared.decisionTarget("D2", "no"), "@model");
  assert.equal(shared.decisionTarget("未知节点", "yes"), null);
});

test("短名与旁挂定义", () => {
  assert.equal(shared.decisionQuestionShortLabel("D1"), "模型输入");
  assert.equal(shared.decisionQuestionShortLabel("D2"), "模型判断");
  assert.equal(shared.decisionQuestionShortLabel("D2S"), "harness是否有优化空间");
  assert.equal(shared.decisionSideJudgment.id, "D2S");
  assert.deepEqual(
    shared.decisionSideJudgment.objects.map((item) => item.id),
    ["prompt", "skill", "tool", "memory"],
  );
  assert.equal(shared.gateFromVerdicts({ complete: "yes", precise: "yes", consistent: "yes" }), "yes");
  assert.equal(shared.gateFromVerdicts({ complete: "yes", precise: "no", consistent: "yes" }), "no");
  assert.equal(shared.gateFromVerdicts({ complete: "yes", precise: "yes", consistent: "" }), "unknown");
});

test("deriveDecision：沿路由表推导路径与候选", () => {
  const direct = shared.deriveDecision(
    { complete: "", precise: "", consistent: "" },
    {},
    "D1",
    { gate: "yes" },
  );
  assert.deepEqual(direct.path, [{ id: "D1", answer: "yes" }]);
  assert.equal(direct.current, "E1");

  const noHistory = shared.deriveDecision(
    { complete: "", precise: "", consistent: "" },
    { H1: "no", H1A: "yes" },
    "D1",
    { gate: "no" },
  );
  assert.equal(noHistory.candidate, "memory");
  assert.equal(noHistory.pending, false);

  const unknown = shared.deriveDecision(
    { complete: "", precise: "", consistent: "" },
    {},
    "D1",
    { gate: "unknown" },
  );
  assert.equal(unknown.pending, true);
  assert.equal(unknown.current, null);
});

test("前端 data.ts 与共享路由表同一实现（重导出奇偶一致）", async () => {
  const server = await createServer({
    root: new URL("../../apps/web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
    configFile: false,
    server: { middlewareMode: true },
    appType: "custom",
  });
  try {
    const data = await server.ssrLoadModule("/src/domain/data.ts");
    assert.deepEqual(data.decisionBranches, shared.decisionBranches);
    assert.equal(data.decisionTarget("H3", "no"), shared.decisionTarget("H3", "no"));
    assert.equal(data.decisionQuestionShortLabel("D2"), shared.decisionQuestionShortLabel("D2"));
    assert.deepEqual(
      data.deriveDecision({ complete: "", precise: "", consistent: "" }, { H1: "no" }, "D1", { gate: "no" }),
      shared.deriveDecision({ complete: "", precise: "", consistent: "" }, { H1: "no" }, "D1", { gate: "no" }),
    );
    // 单一事实源：data.ts 必须重导出共享模块，不得保留第二份定义。
    const source = readFileSync(new URL("../../apps/web/src/domain/data.ts", import.meta.url), "utf8");
    assert.match(source, /@agent-optimize\/shared\/decision-route\.mjs/);
    assert.equal(source.includes("interface DecisionNode"), false);
  } finally {
    await server.close();
  }
});
