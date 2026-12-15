import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

const server = await createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});

try {
  const {
    assistLocateStorageKey,
    readAssistLocateResult,
    writeAssistLocateResult,
  } = await server.ssrLoadModule("/src/domain/assist-locate-result-storage.ts");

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
    };
  }

  test("按 dataScope+kind+owner 隔离，同 scope 可回填", () => {
    const storage = memoryStorage();
    const dataScope = "source=live&project=p1";
    const scopeKey = JSON.stringify(["应前台打开", "session-1", ["t1", "t2"]]);
    writeAssistLocateResult(
      {
        kind: "locate-trace",
        ownerId: "session-1",
        scopeKey,
        result: { candidates: [{ traceId: "t1", reason: "首偏" }] },
        applied: true,
        candidateIndex: 0,
        raw: "raw-1",
        dataScope,
      },
      storage,
    );

    const hit = readAssistLocateResult(
      {
        kind: "locate-trace",
        ownerId: "session-1",
        scopeKey,
        dataScope,
      },
      storage,
    );
    assert.equal(hit?.result?.candidates?.[0]?.traceId, "t1");
    assert.equal(hit?.applied, true);
    assert.equal(hit?.candidateIndex, 0);
    assert.equal(hit?.raw, "raw-1");

    // 换问题（scopeKey）不再判过期：同 owner 同 kind 仍直接回填（scopeKey 仅作记录）
    const otherIssue = readAssistLocateResult(
      {
        kind: "locate-trace",
        ownerId: "session-1",
        dataScope,
      },
      storage,
    );
    assert.equal(otherIssue?.result?.candidates?.[0]?.traceId, "t1");

    const missOwner = readAssistLocateResult(
      {
        kind: "locate-trace",
        ownerId: "session-2",
        dataScope,
      },
      storage,
    );
    assert.equal(missOwner, null);

    // 换数据源（dataScope）隔离
    const missScope = readAssistLocateResult(
      {
        kind: "locate-trace",
        ownerId: "session-1",
        dataScope: "source=export",
      },
      storage,
    );
    assert.equal(missScope, null);
  });

  test("步骤定位与 Trace 定位互不覆盖；再跑覆盖同槽", () => {
    const storage = memoryStorage();
    const dataScope = "source=export";
    const scopeKey = JSON.stringify(["应前台打开", "trace-1"]);
    writeAssistLocateResult(
      {
        kind: "locate-step",
        ownerId: "trace-1",
        scopeKey,
        result: { candidates: [{ positionKey: "step:1" }] },
        applied: true,
        candidateIndex: 0,
        dataScope,
      },
      storage,
    );
    writeAssistLocateResult(
      {
        kind: "locate-trace",
        ownerId: "trace-1",
        scopeKey,
        result: { candidates: [{ traceId: "trace-1" }] },
        applied: false,
        dataScope,
      },
      storage,
    );

    const step = readAssistLocateResult(
      { kind: "locate-step", ownerId: "trace-1", scopeKey, dataScope },
      storage,
    );
    const trace = readAssistLocateResult(
      { kind: "locate-trace", ownerId: "trace-1", scopeKey, dataScope },
      storage,
    );
    assert.equal(step?.result?.candidates?.[0]?.positionKey, "step:1");
    assert.equal(trace?.result?.candidates?.[0]?.traceId, "trace-1");
    assert.notEqual(
      assistLocateStorageKey("locate-step", "trace-1", dataScope),
      assistLocateStorageKey("locate-trace", "trace-1", dataScope),
    );

    writeAssistLocateResult(
      {
        kind: "locate-step",
        ownerId: "trace-1",
        scopeKey,
        result: { candidates: [{ positionKey: "step:3" }] },
        applied: true,
        candidateIndex: 0,
        dataScope,
      },
      storage,
    );
    const overwritten = readAssistLocateResult(
      { kind: "locate-step", ownerId: "trace-1", scopeKey, dataScope },
      storage,
    );
    assert.equal(overwritten?.result?.candidates?.[0]?.positionKey, "step:3");
  });
} finally {
  await server.close();
}
