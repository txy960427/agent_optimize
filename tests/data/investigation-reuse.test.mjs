// 同一 Trace 再次进入排查时复用已有排查：不新建空白排查记录（「切换页面回来记录丢失」修复）。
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
  const { pickExistingInvestigation } = await server.ssrLoadModule("/src/domain/investigation-store.ts");

  const inv = (id, traceId, stage, updatedAt = "2026-12-21T00:00:00.000Z") => ({
    id,
    traceId,
    stage,
    updatedAt,
  });

  test("没有同一 Trace 的排查时返回 null（走新建）", () => {
    assert.equal(pickExistingInvestigation([], "trace-a"), null);
    assert.equal(pickExistingInvestigation([inv("inv-1", "trace-b", 3)], "trace-a"), null);
  });

  test("同一 Trace 已有排查则复用那一条", () => {
    const hit = pickExistingInvestigation([inv("inv-1", "trace-a", 3)], "trace-a");
    assert.equal(hit?.id, "inv-1");
  });

  test("多条同 Trace 时优先阶段更深的，其次最近更新的", () => {
    const list = [
      inv("inv-new-empty", "trace-a", 0, "2026-12-21T10:00:00.000Z"),
      inv("inv-done", "trace-a", 3, "2026-12-21T08:00:00.000Z"),
      inv("inv-mid", "trace-a", 2, "2026-12-21T09:00:00.000Z"),
    ];
    assert.equal(pickExistingInvestigation(list, "trace-a")?.id, "inv-done");
    const sameStage = [
      inv("inv-old", "trace-a", 3, "2026-12-21T08:00:00.000Z"),
      inv("inv-late", "trace-a", 3, "2026-12-21T11:00:00.000Z"),
    ];
    assert.equal(pickExistingInvestigation(sameStage, "trace-a")?.id, "inv-late");
  });
} finally {
  await server.close();
}
