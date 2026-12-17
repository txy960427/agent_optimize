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
    decisionTarget,
    decisionQuestionShortLabel,
    decisionQuestionLabel,
    decisionQuestionIndex,
    deriveDecision,
  } = await server.ssrLoadModule("/src/domain/data.ts");

  const noGate = { complete: "no", precise: "yes", consistent: "yes" };

  test("H1 否进入 H1A，不再直接落 memory", () => {
    assert.equal(decisionTarget("H1", "no"), "H1A");
    const r = deriveDecision(noGate, { H1: "no" }, "D1", { gate: "no" });
    assert.equal(r.candidate, null);
    assert.equal(r.current, "H1A");
    assert.deepEqual(
      r.path.map((p) => p.id),
      ["D1", "H1"],
    );
  });

  test("H1A 是 → memory；否 → 停在模型判断", () => {
    assert.equal(decisionTarget("H1A", "yes"), "@memory");
    assert.equal(decisionTarget("H1A", "no"), "D2");
    const mem = deriveDecision(
      noGate,
      { H1: "no", H1A: "yes" },
      "D1",
      { gate: "no" },
    );
    assert.equal(mem.candidate, "memory");
    const model = deriveDecision(
      noGate,
      { H1: "no", H1A: "no" },
      "D1",
      { gate: "no" },
    );
    assert.equal(model.candidate, null);
    assert.equal(model.current, "D2");
  });

  test("H4 否进入 H4E；H4E 是→tool，否→environment", () => {
    assert.equal(decisionTarget("H4", "no"), "H4E");
    assert.equal(decisionTarget("H4E", "yes"), "@tool");
    assert.equal(decisionTarget("H4E", "no"), "@environment");
    const tool = deriveDecision(
      noGate,
      { H1: "yes", H2: "yes", H3: "yes", H4: "no", H4E: "yes" },
      "D1",
      { gate: "no" },
    );
    assert.equal(tool.candidate, "tool");
    const env = deriveDecision(
      noGate,
      { H1: "yes", H2: "yes", H3: "yes", H4: "no", H4E: "no" },
      "D1",
      { gate: "no" },
    );
    assert.equal(env.candidate, "environment");
  });

  test("题名与短名", () => {
    assert.equal(decisionQuestionLabel("H1A"), "本步是否已发起历史取回？");
    assert.equal(
      decisionQuestionLabel("H4E"),
      "工具的运行条件是否支撑本次调用？",
    );
    assert.equal(decisionQuestionShortLabel("H1A"), "历史取回发起");
    assert.equal(decisionQuestionShortLabel("H4E"), "工具运行条件");
    assert.equal(decisionQuestionIndex("H1A"), 3);
    assert.equal(decisionQuestionIndex("H4E"), 7);
  });
} finally {
  await server.close();
}
