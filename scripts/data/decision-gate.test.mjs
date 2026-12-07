import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import { transformWithOxc } from "../../apps/web/node_modules/vite/dist/node/index.js";

const source = await fs.readFile(new URL("../../apps/web/src/domain/data.ts", import.meta.url), "utf8");
const { code: compiled } = await transformWithOxc(source, "data.ts");
const {
  deriveDecision,
  gateFromVerdicts,
  decisionNodes,
} = await import("data:text/javascript;base64," + Buffer.from(compiled).toString("base64"));

test("gateFromVerdicts：任一否→不能；全是→能；其余→证据不足口径", () => {
  assert.equal(gateFromVerdicts({ complete: "no", precise: "yes", consistent: "yes" }), "no");
  assert.equal(gateFromVerdicts({ complete: "yes", precise: "yes", consistent: "yes" }), "yes");
  assert.equal(gateFromVerdicts({ complete: "yes", precise: "unknown", consistent: "yes" }), "unknown");
  assert.equal(gateFromVerdicts({ complete: "", precise: "yes", consistent: "yes" }), "unknown");
});

test("总问直接传 gate：能进模型支路，不能进历史相关，不足则待补", () => {
  assert.equal(deriveDecision({}, {}, "D1", { gate: "yes" }).current, "E1");
  assert.equal(deriveDecision({}, {}, "D1", { gate: "no" }).current, "H1");
  const pending = deriveDecision({}, {}, "D1", { gate: "unknown" });
  assert.equal(pending.pending, true);
  assert.equal(pending.candidate, null);
  assert.deepEqual(pending.path.map((item) => item.id), ["D1"]);
});

test("H3 否：默认 Skill；selectionFault.tool → 工具", () => {
  const base = { H1: "yes", H2: "yes", H3: "no" };
  assert.equal(
    deriveDecision({}, base, "D1", { gate: "no" }).candidate,
    "skill",
  );
  assert.equal(
    deriveDecision({}, base, "D1", { gate: "no", selectionFault: { H3: "tool" } }).candidate,
    "tool",
  );
});

test("节点标题对齐口径用词", () => {
  const byId = Object.fromEntries(decisionNodes.map((node) => [node.id, node.title]));
  assert.match(byId.H1, /历史相关信息/);
  assert.match(byId.H2, /Prompt 装配|装配/);
  assert.match(byId.H3, /选用|能力/);
  assert.match(byId.H4, /执行/);
  assert.match(byId.D2, /模型/);
  assert.match(byId.E1, /运行条件|环境/);
});

const deskServer = await (await import("../../apps/web/node_modules/vite/dist/node/index.js")).createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
  configFile: false,
  server: { middlewareMode: true },
  appType: "custom",
});
try {
  const { deskSubmitError } = await deskServer.ssrLoadModule("/src/domain/decision-desk.ts");
  test("总问提交：未选/缺依据会拦截；H3 否须选 fault", () => {
    assert.match(deskSubmitError({ kind: "gate", gate: "" }) ?? "", /先回答/);
    assert.match(deskSubmitError({ kind: "gate", gate: "no", note: "" }) ?? "", /依据|缺/);
    assert.equal(deskSubmitError({ kind: "gate", gate: "yes" }), null);
    assert.match(
      deskSubmitError({ kind: "node", answer: "no", nodeId: "H3", note: "x" }) ?? "",
      /Skill|直连|选用/,
    );
    assert.equal(
      deskSubmitError({
        kind: "node",
        answer: "no",
        nodeId: "H3",
        note: "x",
        selectionFault: "tool",
      }),
      null,
    );
  });
} finally {
  await deskServer.close();
}
