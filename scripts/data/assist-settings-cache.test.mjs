import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
const server = await createServer({
  root: new URL("../../apps/web", import.meta.url).pathname.replace(
    /^\/([A-Z]:)/i,
    "$1",
  ),
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});
const storage = await server.ssrLoadModule(
  "/src/domain/assist-result-storage.ts",
);
await server.close();
test("结果：保存后直接回填，不再按配置或材料指纹判过期", () => {
  const memory = {
    values: new Map(),
    getItem(k) {
      return this.values.get(k) ?? null;
    },
    setItem(k, v) {
      this.values.set(k, v);
    },
  };
  storage.writeAssistNodeResult(
    {
      traceId: "t1",
      stepKey: "s1",
      nodeId: "D1",
      dataScope: "export",
      applied: true,
      result: { decision: "yes", reason: "ok" },
      prompt: { system: "sys", user: "usr", configRevision: "r1", model: "m1" },
    },
    memory,
  );
  const saved = storage.readAssistNodeResult(
    { traceId: "t1", stepKey: "s1", nodeId: "D1", dataScope: "export" },
    memory,
  );
  assert.equal(saved.result.decision, "yes");
  assert.equal(saved.prompt.configRevision, "r1");
});
