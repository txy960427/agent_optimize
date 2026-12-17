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
    ASSIST_RESULT_STORAGE_KEY,
    assistStepStorageKey,
    readAssistNodeResult,
    readAssistStepBundle,
    resolveAssistStepKey,
    writeAssistCascadeResult,
    writeAssistNodeResult,
  } = await server.ssrLoadModule("/src/domain/assist-result-storage.ts");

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

  test("stepKey 优先用 location.key，否则 step:index", () => {
    assert.equal(resolveAssistStepKey({ locationKey: "step:abc", stepIndex: 2 }), "step:abc");
    assert.equal(resolveAssistStepKey({ locationKey: "  ", stepIndex: 2 }), "step:2");
    assert.equal(resolveAssistStepKey({ stepIndex: 0 }), "step:0");
  });

  test("按 dataScope+trace+step 隔离，再点同一节点会覆盖", () => {
    const storage = memoryStorage();
    const scope = "source=live&project=p1";
    writeAssistNodeResult(
      {
        traceId: "tr-1",
        stepKey: "step:1",
        nodeId: "D1",
        result: { decision: "yes", reason: "first" },
        applied: true,
        dataScope: scope,
      },
      storage,
    );
    writeAssistNodeResult(
      {
        traceId: "tr-1",
        stepKey: "step:1",
        nodeId: "D1",
        result: { decision: "no", reason: "overwrite" },
        applied: true,
        raw: "raw-2",
        dataScope: scope,
      },
      storage,
    );
    const saved = readAssistNodeResult(
      { traceId: "tr-1", stepKey: "step:1", nodeId: "D1", dataScope: scope },
      storage,
    );
    assert.equal(saved?.result?.decision, "no");
    assert.equal(saved?.result?.reason, "overwrite");
    assert.equal(saved?.raw, "raw-2");
    assert.equal(saved?.source, "assist");

    const otherScope = readAssistNodeResult(
      { traceId: "tr-1", stepKey: "step:1", nodeId: "D1", dataScope: "source=export" },
      storage,
    );
    assert.equal(otherScope, null);

    const otherStep = readAssistNodeResult(
      { traceId: "tr-1", stepKey: "step:2", nodeId: "D1", dataScope: scope },
      storage,
    );
    assert.equal(otherStep, null);
  });

  test("级联结果落盘并同步覆盖节点结果", () => {
    const storage = memoryStorage();
    const scope = "source=live";
    writeAssistNodeResult(
      {
        traceId: "tr-2",
        stepKey: "step:x",
        nodeId: "D1",
        result: { decision: "yes", reason: "manual" },
        applied: true,
        dataScope: scope,
      },
      storage,
    );
    const cascade = {
      status: "done",
      entry: "D1",
      threads: [],
      steps: [
        {
          id: "cs-1",
          threadId: "main",
          nodeId: "D1",
          status: "done",
          decision: "no",
          reason: "cascade-d1",
          detail: {
            source: "api",
            parsed: { decision: "no", reason: "cascade-d1" },
            raw: "cascade-raw",
            prompt: { system: "s", user: "u" },
          },
        },
        {
          id: "cs-2",
          threadId: "main",
          nodeId: "H1",
          status: "done",
          decision: "yes",
          reason: "ok",
          detail: { source: "api", parsed: { decision: "yes", reason: "ok" } },
        },
      ],
      findings: [],
      answers: { D1: "no", H1: "yes" },
      selectionFault: "",
      continueAfterFinding: false,
      maxFindings: 4,
      maxSteps: 16,
    };
    writeAssistCascadeResult(
      {
        traceId: "tr-2",
        stepKey: "step:x",
        cascade,
        syncNodes: true,
        dataScope: scope,
      },
      storage,
    );
    const bundle = readAssistStepBundle("tr-2", "step:x", storage, scope);
    assert.equal(bundle?.cascade?.status, "done");
    assert.equal(bundle?.nodes?.D1?.source, "cascade");
    assert.equal(bundle?.nodes?.D1?.result?.decision, "no");
    assert.equal(bundle?.nodes?.H1?.result?.decision, "yes");
    assert.equal(
      storage.getItem(ASSIST_RESULT_STORAGE_KEY)?.includes("cascade-raw"),
      true,
    );
    assert.equal(
      assistStepStorageKey("tr-2", "step:x", scope),
      JSON.stringify([scope, "tr-2", "step:x"]),
    );
  });
} finally {
  await server.close();
}
