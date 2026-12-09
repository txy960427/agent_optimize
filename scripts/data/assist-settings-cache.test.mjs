import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
import { assistValueFingerprint } from "@agent-optimize/shared/assist-settings.mjs";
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
test("结果：模型配置、问题或材料变化后必须重核，旧数据仍保留", () => {
  const memory = {
    values: new Map(),
    getItem(k) {
      return this.values.get(k) ?? null;
    },
    setItem(k, v) {
      this.values.set(k, v);
    },
  };
  const scope = "issue-and-materials";
  storage.writeAssistNodeResult(
    {
      traceId: "t1",
      stepKey: "s1",
      nodeId: "D1",
      dataScope: "export",
      applied: true,
      result: { decision: "yes", reason: "ok" },
      scopeFingerprint: assistValueFingerprint(scope),
      prompt: { system: "sys", user: "usr", configRevision: "r1", model: "m1" },
    },
    memory,
  );
  const saved = storage.readAssistNodeResult(
    { traceId: "t1", stepKey: "s1", nodeId: "D1", dataScope: "export" },
    memory,
  );
  assert.equal(
    storage.assistResultFreshness(saved, { revision: "r1", scope }),
    "current",
  );
  assert.equal(
    storage.assistResultFreshness(saved, { revision: "r2", scope }),
    "config_changed",
  );
  assert.equal(
    storage.assistResultFreshness(saved, { revision: "r1", scope: "changed" }),
    "materials_changed",
  );
  assert.equal(
    storage.assistResultFreshness({ result: {} }, { revision: "r1", scope }),
    "legacy",
  );
  assert.equal(saved.result.decision, "yes");
});
