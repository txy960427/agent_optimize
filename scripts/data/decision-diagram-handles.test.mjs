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
  const { decisionTarget } = await server.ssrLoadModule("/src/domain/data.ts");

  test("H1A/H4E 出口语义：是/否不得颠倒", () => {
    assert.equal(decisionTarget("H1A", "yes"), "@memory");
    assert.equal(decisionTarget("H1A", "no"), "D2");
    assert.equal(decisionTarget("H4E", "yes"), "@tool");
    assert.equal(decisionTarget("H4E", "no"), "@environment");
    // 禁止「工具→环境」这种误接：环境只来自 H4E 否或 E1 否
    assert.equal(decisionTarget("H4", "no"), "H4E");
    assert.notEqual(decisionTarget("H4", "no"), "@environment");
  });
} finally {
  await server.close();
}
