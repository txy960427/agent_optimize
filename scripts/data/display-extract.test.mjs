// 展示提取纯函数（L1总览文本/L2事件摘要/左树动作标签）的失败测试：先红后绿。
// 数据事实：rawOutput.messages 可能多条（user/assistant/tool/assistant），最终回复=最后一条assistant。
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
import { createExportStore } from "../../services/api/export-store.mjs";
import { deriveSemanticTree } from "../../services/api/derive-semantic-tree.mjs";
import { nestedSubagentA, skillRetryParallel, asObservations } from "./semantic-fixtures.mjs";

const server = await createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
  configFile: false,
  server: { middlewareMode: true },
  appType: "custom",
});
try {
  const { userRequestText, finalReplyText, recordDigest, stepActionLabel, observationBreakdown } =
    await server.ssrLoadModule("/src/domain/display-extract.ts");
  const store = createExportStore();
  const trace = await store.detail("57c4084a5554aa917049a6be681df62a");

  test("L1 用户请求：messages形态取最后一条user纯文本", () => {
    const r = userRequestText(trace.rawInput);
    assert.equal(r.text, "帮我打开当前选中患者的扫描");
    assert.equal(r.structured, false);
  });

  test("L1 用户请求：正文本身是JSON时格式化并标记structured", () => {
    const raw = { messages: [{ role: "user", content: '{"signal":"env","data":[1,2]}' }] };
    const r = userRequestText(raw);
    assert.equal(r.structured, true);
    assert(r.text.includes('"signal": "env"'), "JSON正文应格式化为可读缩进");
  });

  test("L1 用户请求：无messages/无user时回退结构化摘要，不硬造", () => {
    const r = userRequestText({ foo: "bar" });
    assert.equal(r.structured, true);
    assert(r.text.includes("foo"));
    assert.equal(userRequestText(null).text, "");
  });

  test("L1 最终回复：取最后一条assistant，不是第一条开场白", () => {
    const r = finalReplyText(trace.rawOutput);
    assert(r.text.includes("没有选中任何患者"), "应取最终回复而非开场白");
    assert(!r.text.startsWith("我来帮您打开"), "第一条assistant是开场白，不应选它");
  });

  test("L1 最终回复：无assistant时给出回退提示", () => {
    const r = finalReplyText({ messages: [{ role: "user", content: "问" }] });
    assert.equal(r.fallback, true);
    assert(r.text.length > 0, "回退也要有可读内容");
  });

  test("L2 事件摘要：GENERATION显示输出文本；null输出显示无独立输出", () => {
    const gen = trace.observations.find((o) => o.id === trace.semanticTree.boundaryIn.recordIds.find((id) => trace.observations.find((x) => x.id === id)?.type === "GENERATION"));
    const genDigest = recordDigest(gen);
    assert(genDigest.includes("打开患者扫描"), "标题生成调用摘要应含产出文本");
    const mw = trace.observations.find((o) => o.name === "ModeMiddleware.before_agent");
    assert.equal(recordDigest(mw), "无独立输出记录");
  });

  test("L2 事件摘要：skills元数据注入显示skill数量", () => {
    const skills = trace.observations.find((o) => o.name === "SkillsMiddleware.before_agent");
    const d = recordDigest(skills);
    assert(d.includes("skill"), "应概述注入的skill元数据：" + d);
  });

  test("左树动作标签：动作名去重计数；无动作=最终回复", () => {
    const rows = asObservations(skillRetryParallel());
    const tree = deriveSemanticTree(rows);
    const steps = tree.sections[0].steps.filter((s) => s.kind === "step");
    assert.equal(stepActionLabel(steps[0]), "read_file · SKILL.md");
    assert.equal(stepActionLabel(steps[1]), "get_module_state ×2");
    assert.equal(stepActionLabel(steps[3]), "最终回复");
  });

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

  test("左树动作标签：task派发显示子agent名", () => {
    const tree = deriveSemanticTree(asObservations(nestedSubagentA()));
    const dispatch = tree.sections[0].steps.find((s) => s.kind === "step" && s.actions.some((a) => a.child));
    const label = stepActionLabel(dispatch);
    assert(label.includes("task"), label);
    assert(label.includes("planning-subagent"), "派发动作应提示子运行：" + label);
  });
} finally {
  await server.close();
}
