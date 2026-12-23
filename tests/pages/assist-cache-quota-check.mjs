import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { chromium } from "../../apps/web/node_modules/@playwright/test/index.mjs";
import {
  prepareSourceBundle,
  bindSourcePrompt,
  resolveSourceReferences,
} from "@agent-optimize/shared/assist-sources.mjs";

const root = process.env.ASSIST_TEST_BASE_URL || "http://127.0.0.1:4182";
const bundle = prepareSourceBundle({
  nodeId: "D2",
  materials: { tools: [{ label: "open", text: "原文只能打开配置，不能保存。" }] },
});
bindSourcePrompt({ system: "", user: JSON.stringify(bundle.materials) }, bundle);
const context = resolveSourceReferences(
  {
    decision: "no",
    references: [{ sourceId: bundle.sources[0].sourceId, quote: "只能打开配置" }],
  },
  bundle,
);

const browser = await chromium.launch({ channel: "msedge", headless: true });
try {
  const page = await browser.newPage();
  await page.goto(root);
  const result = await page.evaluate(async (citeContext) => {
    const cache = await import("/src/domain/local-cache-storage.ts");
    const locate = await import("/src/domain/assist-locate-result-storage.ts");
    const assist = await import("/src/domain/assist-result-storage.ts");
    const settle = await import("/src/domain/settle-record-storage.ts");
    const maintenance = await import("/src/domain/assist-cache-maintenance.ts");
    const sourceStore = await import("/src/domain/assist-source-storage.ts");
    const cascadeRun = await import("/src/domain/cascade-run.ts");

    const scope = "source=live&project=p-quota";
    const locatorScope = "source=live&project=p-quota";
    const quotaKeys = new Set([
      "agent-tuning-assist-locate-results-v1",
      "agent-tuning-assist-results-v1",
      "agent-tuning-settle-records-v1",
      "agent-tuning-settle-records-v2",
      "agent-assist-locator-source-indices-v1",
    ]);
    const proto = Storage.prototype;
    const originalSet = proto.setItem;
    proto.setItem = function (key, value) {
      if (quotaKeys.has(key)) {
        throw new DOMException(
          `Setting the value of '${key}' exceeded the quota.`,
          "QuotaExceededError",
        );
      }
      return originalSet.call(this, key, value);
    };

    let locateWrite;
    let nodeWrite;
    let cascadeWrite;
    let settleWrite;
    let locatorRecord;
    try {
      locateWrite = await locate.writeAssistLocateResultAsync({
        kind: "locate-trace",
        ownerId: "owner-quota",
        scopeKey: "scope-quota",
        result: { candidates: [{ traceId: "tq" }] },
        applied: true,
        dataScope: scope,
      });
      nodeWrite = await assist.writeAssistNodeResultAsync({
        traceId: "trace-quota",
        stepKey: "step:1",
        nodeId: "D1",
        result: { decision: "yes", reason: "配额回退" },
        applied: true,
        dataScope: scope,
      });
      cascadeWrite = await assist.writeAssistCascadeResultAsync({
        traceId: "trace-quota",
        stepKey: "step:2",
        cascade: cascadeRun.createCascadeRun({ entry: "D1", continueAfterFinding: false }),
        syncNodes: true,
        dataScope: scope,
      });
      settleWrite = await settle.saveTraceRecordAsync({
        id: "inv-quota",
        traceId: "trace-quota",
        stage: 3,
        updatedAt: "2026-12-22T00:00:00.000Z",
      });
      locatorRecord = await sourceStore.archiveLocatorCitation(
        "trace-quota",
        locatorScope,
        "locate-trace",
        citeContext,
        "manual",
      );
    } finally {
      proto.setItem = originalSet;
    }

    const readLocate = await locate.readAssistLocateResultAsync({
      kind: "locate-trace",
      ownerId: "owner-quota",
      dataScope: scope,
    });
    const readNode = await assist.readAssistNodeResultAsync({
      traceId: "trace-quota",
      stepKey: "step:1",
      nodeId: "D1",
      dataScope: scope,
    });
    const readCascade = await assist.readAssistStepBundleAsync(
      "trace-quota",
      "step:2",
      undefined,
      scope,
    );
    const readSettle = (await settle.readTraceRecordsAsync()).find(
      (item) => item.id === "inv-quota",
    );
    const readLocatorBefore = await sourceStore.readLocatorCitationsAsync(
      "trace-quota",
      locatorScope,
    );
    const fallbackRows = {
      locate: !!(await cache.readFallbackRaw("agent-tuning-assist-locate-results-v1")),
      assist: !!(await cache.readFallbackRaw("agent-tuning-assist-results-v1")),
      settle: !!(await cache.readFallbackRaw("agent-tuning-settle-records-v1")),
    };
    const localEmpty = [
      "agent-tuning-assist-locate-results-v1",
      "agent-tuning-assist-results-v1",
      "agent-tuning-settle-records-v1",
      "agent-tuning-settle-records-v2",
      "agent-assist-locator-source-indices-v1",
    ].every((key) => window.localStorage.getItem(key) === null);

    // 本地恢复可写后：先前的回退数据合并进新写入的本地缓存，并清理同键回退行
    const locateSecond = await locate.writeAssistLocateResultAsync({
      kind: "locate-trace",
      ownerId: "owner-local",
      scopeKey: "scope-quota",
      result: { candidates: [{ traceId: "tl" }] },
      applied: true,
      dataScope: scope,
    });
    const mergedLocate = await locate.readAssistLocateResultAsync({
      kind: "locate-trace",
      ownerId: "owner-quota",
      dataScope: scope,
    });
    const fallbackLocateAfterLocal = await cache.readFallbackRaw(
      "agent-tuning-assist-locate-results-v1",
    );

    // 清理 AI 辅助缓存：只删辅助缓存，已生成的排查记录保留
    await maintenance.clearAssistCaches();
    const afterClean = {
      localLocate: window.localStorage.getItem("agent-tuning-assist-locate-results-v1"),
      localAssist: window.localStorage.getItem("agent-tuning-assist-results-v1"),
      localLocator: window.localStorage.getItem(
        "agent-assist-locator-source-indices-v1",
      ),
      fallbackLocate: await cache.readFallbackRaw(
        "agent-tuning-assist-locate-results-v1",
      ),
      fallbackAssist: await cache.readFallbackRaw(
        "agent-tuning-assist-results-v1",
      ),
      fallbackSettle: await cache.readFallbackRaw(
        "agent-tuning-settle-records-v1",
      ),
      locatorAfterClean: Object.keys(
        await sourceStore.readLocatorCitationsAsync("trace-quota", locatorScope),
      ),
      settleKept:
        (await settle.readTraceRecordsAsync()).find((item) => item.id === "inv-quota")
          ?.traceId ?? null,
    };

    return {
      writes: {
        locate: locateWrite.persistence,
        node: nodeWrite.persistence,
        cascade: cascadeWrite.persistence,
        settle: settleWrite,
        locatorPersistence: locatorRecord.persistence,
        locatorError: locatorRecord.error || "",
      },
      reads: {
        locate: readLocate?.result?.candidates?.[0]?.traceId ?? null,
        node: readNode?.result?.reason ?? null,
        cascade: readCascade?.cascade?.entry ?? null,
        settle: readSettle?.traceId ?? null,
        locatorKeys: Object.keys(readLocatorBefore).length,
      },
      fallbackRows,
      localEmpty,
      afterLocal: {
        locateSecond: locateSecond.persistence,
        mergedLocate: mergedLocate?.result?.candidates?.[0]?.traceId ?? null,
        fallbackLocateAfterLocal,
      },
      afterClean,
    };
  }, context);

  assert.equal(result.writes.locate, "idb", "定位结果配额不足应回退 IndexedDB");
  assert.equal(result.writes.node, "idb", "判断结果配额不足应回退 IndexedDB");
  assert.equal(result.writes.cascade, "idb", "级联结果配额不足应回退 IndexedDB");
  assert.equal(result.writes.settle, "idb", "排查记录配额不足应回退 IndexedDB");
  assert.equal(result.writes.locatorPersistence, "saved");
  assert.equal(result.writes.locatorError, "");
  assert.equal(result.reads.locate, "tq");
  assert.equal(result.reads.node, "配额回退");
  assert.equal(result.reads.cascade, "D1");
  assert.equal(result.reads.settle, "trace-quota");
  assert.ok(result.reads.locatorKeys >= 1, "定位引用索引应可读回");
  assert.deepEqual(result.fallbackRows, { locate: true, assist: true, settle: true });
  assert.equal(result.localEmpty, true);
  assert.equal(result.afterLocal.locateSecond, "local");
  assert.equal(result.afterLocal.mergedLocate, "tq");
  assert.equal(result.afterLocal.fallbackLocateAfterLocal, null);
  assert.equal(result.afterClean.localLocate, null);
  assert.equal(result.afterClean.localAssist, null);
  assert.equal(result.afterClean.localLocator, null);
  assert.equal(result.afterClean.fallbackLocate, null);
  assert.equal(result.afterClean.fallbackAssist, null);
  assert.ok(result.afterClean.fallbackSettle, "排查记录的 IndexedDB 回退不应被 AI 辅助缓存清理删除");
  assert.equal(result.afterClean.locatorAfterClean.length, 0);
  assert.equal(result.afterClean.settleKept, "trace-quota");

  console.log(JSON.stringify(result));
  await fs.mkdir(new URL("../../apps/web/test-results/assist-sources/", import.meta.url), {
    recursive: true,
  });
  await fs.writeFile(
    new URL("../../apps/web/test-results/assist-sources/cache-quota-report.json", import.meta.url),
    JSON.stringify(result, null, 2),
  );
} finally {
  await browser.close();
}
