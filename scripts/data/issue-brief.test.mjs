import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

const server = await createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
  configFile: false,
  server: { middlewareMode: true },
  appType: "custom",
});

try {
  const {
    newInvestigation,
    issueBriefOf,
    migrateIssueBrief,
    normalizeIssueBrief,
  } = await server.ssrLoadModule("/src/domain/data.ts");

  test("normalizeIssueBrief 去掉首尾空白并合并多段", () => {
    assert.equal(normalizeIssueBrief("  a  ", "", " b "), "a；b");
    assert.equal(normalizeIssueBrief("   "), "");
  });

  test("newInvestigation 写入 issueBrief，权威来自 expected 或 symptom", () => {
    const a = newInvestigation("t1", [], "现象A", "预期应打开扫描");
    assert.equal(a.issueBrief, "预期应打开扫描");
    assert.equal(a.expected, "预期应打开扫描");
    assert.equal(a.symptom, "现象A");

    const b = newInvestigation("t1", [], "只有现象", "");
    assert.equal(b.issueBrief, "只有现象");

    const c = newInvestigation("t1", [], "", "");
    assert.equal(c.issueBrief, "");
  });

  test("issueBriefOf 优先 issueBrief，否则 expected，再否则 symptom", () => {
    assert.equal(issueBriefOf({ issueBrief: "新", expected: "旧预", symptom: "旧症" }), "新");
    assert.equal(issueBriefOf({ expected: "旧预", symptom: "旧症" }), "旧预");
    assert.equal(issueBriefOf({ symptom: "旧症" }), "旧症");
    assert.equal(issueBriefOf({}), "");
  });

  test("migrateIssueBrief 为旧记录补上 issueBrief 且不覆盖已有", () => {
    const migrated = migrateIssueBrief({
      id: "inv-1",
      symptom: "症",
      expected: "预",
    });
    assert.equal(migrated.issueBrief, "预");
    const kept = migrateIssueBrief({
      id: "inv-2",
      issueBrief: "已有",
      symptom: "症",
      expected: "预",
    });
    assert.equal(kept.issueBrief, "已有");
  });
} finally {
  await server.close();
}
