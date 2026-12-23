import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

// Node 环境没有 IndexedDB，测试里显式置空以覆盖「回退存储也不可用」的降级路径。
const originalIndexedDB = globalThis.indexedDB;
test.beforeEach(() => {
  globalThis.indexedDB = undefined;
});
test.after(() => {
  if (originalIndexedDB === undefined) delete globalThis.indexedDB;
  else globalThis.indexedDB = originalIndexedDB;
});

const server = await createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});

try {
  const cache = await server.ssrLoadModule("/src/domain/local-cache-storage.ts");
  const locate = await server.ssrLoadModule("/src/domain/assist-locate-result-storage.ts");
  const assist = await server.ssrLoadModule("/src/domain/assist-result-storage.ts");
  const settle = await server.ssrLoadModule("/src/domain/settle-record-storage.ts");
  const maintenance = await server.ssrLoadModule("/src/domain/assist-cache-maintenance.ts");
  const cascadeRun = await server.ssrLoadModule("/src/domain/cascade-run.ts");

  function memoryStorage(seed = {}) {
    const map = new Map(Object.entries(seed));
    return {
      getItem(key) {
        return map.has(key) ? map.get(key) : null;
      },
      setItem(key, value) {
        map.set(key, String(value));
      },
      removeItem(key) {
        map.delete(key);
      },
      _map: map,
    };
  }

  function quotaStorage() {
    const memory = memoryStorage();
    return {
      ...memory,
      setItem() {
        throw new Error("QuotaExceededError");
      },
    };
  }

  test("写入成功走本地存储，清理键同时删除主记录", async () => {
    const storage = memoryStorage();
    const persistence = await cache.writeLocalOrFallback("k-a", "raw-a", storage, null);
    assert.equal(persistence, "local");
    assert.equal(storage.getItem("k-a"), "raw-a");
    await cache.clearCacheKeys(["k-a"], storage, null);
    assert.equal(storage.getItem("k-a"), null);
  });

  test("合并记录映射时回退记录优先", () => {
    assert.deepEqual(
      cache.mergeRecordMaps({ a: { v: 1 }, b: { v: 2 } }, { b: { v: 3 }, c: { v: 4 } }),
      { a: { v: 1 }, b: { v: 3 }, c: { v: 4 } },
    );
  });

  test("异步写入成功返回 local，异步读取与同步读取一致", async () => {
    const storage = memoryStorage();
    const scope = "source=live&project=p1";
    const locateResult = await locate.writeAssistLocateResultAsync(
      {
        kind: "locate-trace",
        ownerId: "session-1",
        scopeKey: "scope-1",
        result: { candidates: [{ traceId: "t1" }] },
        applied: true,
        dataScope: scope,
      },
      storage,
    );
    assert.equal(locateResult.persistence, "local");
    assert.ok(locateResult.entry);
    const nodeResult = await assist.writeAssistNodeResultAsync(
      {
        traceId: "trace-1",
        stepKey: "step:1",
        nodeId: "D1",
        result: { decision: "yes", reason: "r" },
        applied: true,
        dataScope: scope,
      },
      storage,
    );
    assert.equal(nodeResult.persistence, "local");
    const cascade = await assist.writeAssistCascadeResultAsync(
      {
        traceId: "trace-1",
        stepKey: "step:2",
        cascade: cascadeRun.createCascadeRun({ entry: "D1", continueAfterFinding: false }),
        dataScope: scope,
      },
      storage,
    );
    assert.equal(cascade.persistence, "local");
    const saved = await settle.saveTraceRecordAsync(
      { id: "inv-1", traceId: "trace-1", stage: 3, updatedAt: "2026-12-22T00:00:00.000Z" },
      storage,
    );
    assert.equal(saved, "local");

    assert.equal(
      (await locate.readAssistLocateResultAsync(
        { kind: "locate-trace", ownerId: "session-1", dataScope: scope },
        storage,
      ))?.result?.candidates?.[0]?.traceId,
      "t1",
    );
    assert.equal(
      (await assist.readAssistNodeResultAsync(
        { traceId: "trace-1", stepKey: "step:1", nodeId: "D1", dataScope: scope },
        storage,
      ))?.result?.reason,
      "r",
    );
    assert.equal(
      (await assist.readAssistStepBundleAsync("trace-1", "step:2", storage, scope))?.cascade?.entry,
      "D1",
    );
    assert.equal(
      (await settle.readTraceRecordsAsync(storage)).find((r) => r.traceId === "trace-1")?.id,
      "inv-1",
    );
  });

  test("本地配额不足且回退存储不可用时返回 failed，不抛异常", async () => {
    const storage = quotaStorage();
    const scope = "source=live&project=p1";
    const locateResult = await locate.writeAssistLocateResultAsync(
      { kind: "locate-trace", ownerId: "s1", scopeKey: "k", result: {}, dataScope: scope },
      storage,
    );
    assert.equal(locateResult.persistence, "failed");
    assert.equal(locateResult.entry, null);
    const nodeResult = await assist.writeAssistNodeResultAsync(
      { traceId: "t1", stepKey: "step:1", nodeId: "D1", result: {}, dataScope: scope },
      storage,
    );
    assert.equal(nodeResult.persistence, "failed");
    assert.equal(nodeResult.entry, null);
    const cascade = await assist.writeAssistCascadeResultAsync(
      {
        traceId: "t1",
        stepKey: "step:1",
        cascade: cascadeRun.createCascadeRun({ entry: "D1", continueAfterFinding: false }),
        dataScope: scope,
      },
      storage,
    );
    assert.equal(cascade.persistence, "failed");
    assert.equal(cascade.bundle, null);
    const saved = await settle.saveTraceRecordAsync(
      { id: "inv-2", traceId: "t2", stage: 3, updatedAt: "2026-12-22T00:00:00.000Z" },
      storage,
    );
    assert.equal(saved, "failed");
  });

  test("连续异步写入排队执行，不会互相覆盖丢失", async () => {
    const storage = memoryStorage();
    const scope = "source=live&project=p1";
    await Promise.all([
      locate.writeAssistLocateResultAsync(
        { kind: "locate-trace", ownerId: "session-a", scopeKey: "k", result: { n: 1 }, dataScope: scope },
        storage,
      ),
      locate.writeAssistLocateResultAsync(
        { kind: "locate-trace", ownerId: "session-b", scopeKey: "k", result: { n: 2 }, dataScope: scope },
        storage,
      ),
    ]);
    const a = await locate.readAssistLocateResultAsync(
      { kind: "locate-trace", ownerId: "session-a", dataScope: scope },
      storage,
    );
    const b = await locate.readAssistLocateResultAsync(
      { kind: "locate-trace", ownerId: "session-b", dataScope: scope },
      storage,
    );
    assert.equal(a?.result?.n, 1);
    assert.equal(b?.result?.n, 2);
  });

  test("清理 AI 辅助缓存删除三类缓存键，保留已生成的排查记录", async () => {
    const storage = memoryStorage();
    const scope = "source=live&project=p1";
    await locate.writeAssistLocateResultAsync(
      { kind: "locate-trace", ownerId: "s1", scopeKey: "k", result: {}, dataScope: scope },
      storage,
    );
    await assist.writeAssistNodeResultAsync(
      { traceId: "t1", stepKey: "step:1", nodeId: "D1", result: {}, dataScope: scope },
      storage,
    );
    storage.setItem(maintenance.ASSIST_CACHE_KEYS[2], JSON.stringify({ x: 1 }));
    await settle.saveTraceRecordAsync(
      { id: "inv-keep", traceId: "trace-keep", stage: 3, updatedAt: "2026-12-22T00:00:00.000Z" },
      storage,
    );
    await maintenance.clearAssistCaches(storage);
    for (const key of maintenance.ASSIST_CACHE_KEYS) {
      assert.equal(storage.getItem(key), null, `${key} 应已清理`);
    }
    const kept = await settle.readTraceRecordsAsync(storage);
    assert.equal(kept.find((r) => r.traceId === "trace-keep")?.id, "inv-keep");
  });
} finally {
  await server.close();
}
