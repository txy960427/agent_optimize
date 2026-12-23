// 证据范围身份隔离：整轮/单条、项目、材料指纹互不复用、互不覆盖；旧单条记录保持只读兼容。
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
  const scopeMod = await server.ssrLoadModule("/src/domain/evidence-scope.ts");
  const storeMod = await server.ssrLoadModule("/src/domain/investigation-store.ts");
  const settle = await server.ssrLoadModule("/src/domain/settle-record-storage.ts");
  const storage = settle;

  const P1 = "source=live&project=p1";
  const P2 = "source=live&project=p2";

  test("单条与整轮范围身份可区分：模式、来源或指纹变化均视为漂移", () => {
    const single = scopeMod.scopeOfTrace(
      { source: { fingerprint: "fp-single" } },
      P1,
    );
    const round = scopeMod.scopeOfTrace(
      { memberIds: ["t1", "t2"], source: { fingerprint: "fp-round" } },
      P1,
    );
    assert.equal(scopeMod.scopeOfTrace({ source: {} }, P1), null);
    assert.equal(single.kind, "single");
    assert.equal(round.kind, "round");

    const rawInv = {
      sourceScope: P1,
      evidenceKind: "single",
      sourceFingerprint: "fp-single",
    };
    const roundInv = {
      sourceScope: P1,
      evidenceKind: "round",
      sourceFingerprint: "fp-round",
    };
    assert.equal(scopeMod.scopeDrift(rawInv, single), null);
    assert.equal(scopeMod.scopeDrift(roundInv, round), null);
    // 模式切换：整轮与单条互不认作同一结论
    assert.equal(scopeMod.scopeDrift(rawInv, round), "kind");
    assert.equal(scopeMod.scopeDrift(roundInv, single), "kind");
    // 切换项目
    assert.equal(
      scopeMod.scopeDrift(rawInv, { ...single, sourceScope: P2 }),
      "source",
    );
    // 材料变化（仅末段输出或增加成员都会改变整轮指纹）
    assert.equal(
      scopeMod.scopeDrift({ ...roundInv, sourceFingerprint: "fp-old" }, round),
      "fingerprint",
    );
    // 整轮模式遇到缺范围字段的旧记录：待复核
    assert.equal(
      scopeMod.scopeDrift({ evidenceKind: "single", sourceFingerprint: "fp-single" }, round),
      "missing",
    );
    assert.equal(
      scopeMod.scopeDrift({ sourceFingerprint: "fp-single" }, round),
      "missing",
    );
    // 旧单条记录在原始单条模式且指纹一致时保持可读
    assert.equal(scopeMod.scopeDrift({ sourceFingerprint: "fp-single" }, single), null);
  });

  test("辅助定位与判断缓存按材料范围隔离槽位", () => {
    const base = scopeMod.scopedDataScope('["a"]', P1);
    assert.ok(base.startsWith(P1 + "#"));
    assert.equal(base, scopeMod.scopedDataScope('["a"]', P1));
    assert.notEqual(base, scopeMod.scopedDataScope('["b"]', P1));
    assert.notEqual(base, scopeMod.scopedDataScope('["a"]', P2));
  });

  test("排查复用时整轮与原始、旧记录与新材料互不复用（传入范围时）", () => {
    const single = scopeMod.scopeOfTrace(
      { source: { fingerprint: "fp-single" } },
      P1,
    );
    const round = scopeMod.scopeOfTrace(
      { memberIds: ["t1", "t2"], source: { fingerprint: "fp-round" } },
      P1,
    );
    const legacy = {
      id: "inv-legacy",
      traceId: "t1",
      stage: 3,
      updatedAt: "2026-12-21T08:00:00.000Z",
      sourceFingerprint: "fp-single",
    };
    const raw = {
      id: "inv-raw",
      traceId: "t1",
      stage: 3,
      updatedAt: "2026-12-21T09:00:00.000Z",
      sourceScope: P1,
      evidenceKind: "single",
      sourceFingerprint: "fp-single",
    };
    const roundInv = {
      id: "inv-round",
      traceId: "t1",
      stage: 3,
      updatedAt: "2026-12-21T10:00:00.000Z",
      sourceScope: P1,
      evidenceKind: "round",
      sourceFingerprint: "fp-round",
    };
    const pick = (list, traceId, scope) =>
      storeMod.pickExistingInvestigation(list, traceId, scope);

    assert.equal(pick([legacy, raw], "t1", round), null);
    assert.equal(pick([legacy, roundInv], "t1", round)?.id, "inv-round");
    assert.equal(pick([raw, roundInv], "t1", single)?.id, "inv-raw");
    assert.equal(pick([legacy, raw], "t1", single)?.id, "inv-raw");
    // 旧记录缺范围字段：不自动复用
    assert.equal(pick([legacy], "t1", single), null);
    // 其他项目记录不复用
    assert.equal(
      pick([{ ...raw, sourceScope: P2 }], "t1", single),
      null,
    );
    // 无范围参数的既有调用保持原行为
    assert.equal(pick([legacy], "t1")?.id, "inv-legacy");
  });

  test("整轮与单条排查记录按版本化键共存，旧 v1 槽位键值不被覆盖", () => {
    const mem = memoryStorage();
    const legacy = {
      id: "inv-old",
      traceId: "t1",
      stage: 3,
      updatedAt: "2026-12-21T08:00:00.000Z",
      issueBrief: "旧单条",
    };
    storage.saveTraceRecord(legacy, mem);
    const v1Before = mem.getItem(storage.SETTLE_RECORD_STORAGE_KEY);
    assert.ok(v1Before);

    const round = {
      id: "inv-round",
      traceId: "t1",
      stage: 3,
      updatedAt: "2026-12-21T09:00:00.000Z",
      issueBrief: "整轮",
      sourceScope: P1,
      evidenceKind: "round",
      sourceFingerprint: "fp-round",
    };
    storage.saveTraceRecord(round, mem);
    // 旧格式存储键与内容保持原样
    assert.equal(mem.getItem(storage.SETTLE_RECORD_STORAGE_KEY), v1Before);
    assert.ok(mem.getItem(storage.SETTLE_RECORD_STORAGE_KEY_V2));

    storage.saveTraceRecord(
      {
        id: "inv-raw",
        traceId: "t1",
        stage: 3,
        updatedAt: "2026-12-21T10:00:00.000Z",
        issueBrief: "单条",
        sourceScope: P1,
        evidenceKind: "single",
        sourceFingerprint: "fp-single",
      },
      mem,
    );
    let all = storage.readTraceRecords(mem);
    assert.equal(all.length, 3);
    assert.equal(all.find((x) => x.id === "inv-old")?.issueBrief, "旧单条");
    assert.equal(all.find((x) => x.id === "inv-round")?.issueBrief, "整轮");
    assert.equal(all.find((x) => x.id === "inv-raw")?.issueBrief, "单条");

    // 同范围再次保存只覆盖同槽，旧记录与另一模式记录不动
    storage.saveTraceRecord(
      { ...round, id: "inv-round-2", updatedAt: "2026-12-21T11:00:00.000Z" },
      mem,
    );
    all = storage.readTraceRecords(mem);
    assert.equal(all.length, 3);
    assert.equal(all.find((x) => x.id === "inv-old")?.issueBrief, "旧单条");
    assert.equal(all.find((x) => x.id === "inv-raw")?.issueBrief, "单条");
    assert.equal(all.find((x) => x.id === "inv-round-2")?.issueBrief, "整轮");
    assert.equal(all.find((x) => x.id === "inv-round"), undefined);
  });

  test("v2 坏数据不影响旧记录读取", () => {
    const mem = memoryStorage();
    storage.saveTraceRecord(
      { id: "inv-old", traceId: "t1", stage: 3, updatedAt: "2026-12-21T08:00:00.000Z" },
      mem,
    );
    mem.setItem(storage.SETTLE_RECORD_STORAGE_KEY_V2, "not-json");
    const all = storage.readTraceRecords(mem);
    assert.equal(all.length, 1);
    assert.equal(all[0].id, "inv-old");
  });
} finally {
  await server.close();
}

function memoryStorage() {
  const values = new Map();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}
