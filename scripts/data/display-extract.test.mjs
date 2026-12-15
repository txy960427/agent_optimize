// 展示提取纯函数（埋点构成分组）的测试。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
import { createExportStore } from "../../services/api/export-store.mjs";
import { skillRetryParallel, asObservations } from "./semantic-fixtures.mjs";

const server = await createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
  configFile: false,
  server: { middlewareMode: true },
  appType: "custom",
});
try {
  const { observationBreakdown } =
    await server.ssrLoadModule("/src/domain/display-extract.ts");
  const store = createExportStore();
  const trace = await store.detail("57c4084a5554aa917049a6be681df62a");

  test("埋点构成：按用户可懂的类别分组，总数守恒且模型/工具单列", () => {
    const rows = observationBreakdown(trace.observations);
    const total = rows.reduce((n, r) => n + r.count, 0);
    assert.equal(total, trace.observations.length, "分组总数必须等于埋点总数");
    const byKey = Object.fromEntries(rows.map((r) => [r.key, r]));
    assert(byKey.model, "应有模型调用类别");
    assert(byKey.model.count >= 1);
    assert(byKey.framework && byKey.framework.count >= 1, "中间件应归框架处理");
    assert(byKey.overview && byKey.overview.count === 1, "根记录=运行整体");
    // 每类都有人话标签与一句话解释，不露英文类型名。
    for (const r of rows) {
      assert(r.label && !/^[A-Z_]+$/.test(r.label), "类别标签应是人话：" + r.label);
      assert(r.hint && r.hint.length > 4, "类别应有解释：" + r.key);
    }
    // 工具执行夹具：TOOL记录单列，不混入框架。
    const toolRows = asObservations(skillRetryParallel());
    const tb = observationBreakdown(toolRows);
    const tools = tb.find((r) => r.key === "tool");
    assert(tools && tools.count >= 3, "skill夹具的工具执行应单列");
  });
} finally {
  await server.close();
}
