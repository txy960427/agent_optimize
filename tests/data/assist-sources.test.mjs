import test from "node:test";
import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";
import {
  prepareSourceBundle, bindSourcePrompt, resolveSourceReferences,
  canApplyCitations, matchSourceQuote, stripCitationBodies,
} from "@agent-optimize/shared/assist-sources.mjs";

const input = () => ({
  nodeId: "D2", issueBrief: "修改配置并保存", requestId: "req-1",
  context: { traceId: "t-1", stepIndex: 2, project: "demo" },
  materials: {
    tools: [
      { label: "open_config", text: "打开配置页面，不会修改或保存配置。", sourcePath: "input.tools[0]" },
      { label: "open_config", text: "另一份同名工具说明。", sourcePath: "input.tools[1]" },
    ],
    decision: { reply: "已打开", calls: [
      { name: "open_config", argsText: '{"id":"A"}', resultText: "已打开 A" },
      { name: "open_config", argsText: '{"id":"B"}', resultText: "已打开 B" },
    ] },
  },
});

function visible(bundle) {
  bindSourcePrompt({ system: "节点 SOP", user: JSON.stringify(bundle.materials) + bundle.issueBrief }, bundle);
  return bundle;
}

test("登记编号隔离同名工具与重复调用，不修改原材料；快照被冻结", () => {
  const original = input();
  const bundle = visible(prepareSourceBundle(original));
  const tools = bundle.sources.filter(s => s.kind === "tool_spec");
  assert.equal(tools.length, 2);
  assert.notEqual(tools[0].sourceId, tools[1].sourceId);
  assert.equal(tools[0].origin.path, "input.tools[0]");
  const calls = bundle.sources.filter(s => s.kind === "tool_call");
  assert.equal(calls.length, 2);
  assert.notEqual(calls[0].sourceId, calls[1].sourceId);
  original.materials.tools[0].text = "后来修改";
  assert.match(tools[0].text, /不会修改或保存配置/);
  assert.notEqual(prepareSourceBundle(input()).snapshotId, bundle.snapshotId);
  const other=visible(prepareSourceBundle(input()));
  assert.notEqual(other.sources[0].sourceId,bundle.sources[0].sourceId,"来源编号带本次快照标识，旧引用不能命中新请求");
});

test("原文精确、空白归一化、重复命中与 emoji 坐标", () => {
  const text = "😀第一行\r\n  不会修改或保存配置。重复 重复";
  assert.deepEqual(matchSourceQuote(text, "😀第一行").ranges, [{ start: 0, end: 5 }]);
  const normalized = matchSourceQuote(text, "第一行 不会修改或保存配置");
  assert.equal(normalized.status, "normalized");
  assert.equal(text.slice(normalized.ranges[0].start, normalized.ranges[0].end), "第一行\r\n  不会修改或保存配置");
  assert.equal(matchSourceQuote(text, "重复").ranges.length, 2);
  assert.equal(matchSourceQuote(text, "可以保存配置").status, "quote_unmatched");
});

test("有效引用展开完整材料；片段错误和跨快照编号不得自动采纳", () => {
  const bundle = visible(prepareSourceBundle(input()));
  const source = bundle.sources.find(s => s.kind === "tool_spec");
  const result = { version: 3, decision: "no", reason: "工具不支持保存", references: [{ sourceId: source.sourceId, quote: "不会修改或保存配置" }] };
  const context = resolveSourceReferences(result, bundle);
  assert.equal(context.state, "ready");
  assert.equal(canApplyCitations(context), true);
  assert.equal(context.sources[0].text, source.text);
  const bad = resolveSourceReferences({ ...result, references: [{ sourceId: source.sourceId, quote: "不存在的原文" }] }, bundle);
  assert.equal(bad.state, "needs_review");
  assert.equal(bad.sources[0].sourceId, source.sourceId);
  assert.equal(canApplyCitations(bad), false);
  assert.equal(canApplyCitations(resolveSourceReferences({ ...result, references: [{ sourceId: "其他请求:R01", quote: null }] }, bundle)), false);
});

test("不在实际提示词中的材料不能被引用；不重复附加全文", () => {
  const bundle = prepareSourceBundle(input());
  const hidden = bundle.sources.find(s => s.kind === "tool_spec");
  const prompt = bindSourcePrompt({ system: "自定义", user: bundle.issueBrief }, bundle);
  assert.equal(prompt.user.includes("不会修改或保存配置"), false);
  const resolved = resolveSourceReferences({ version: 3, decision: "yes", references: [{ sourceId: hidden.sourceId, quote: null }] }, bundle);
  assert.equal(resolved.resolutions[0].status, "invalid_source");
});

test("旧返回、空引用与待补材料分开；部分无效引用不冒充全部通过", () => {
  const bundle = visible(prepareSourceBundle(input()));
  const source = bundle.sources.find(s => s.kind === "tool_spec");
  assert.equal(resolveSourceReferences({ version: 2, decision: "yes" }, bundle).state, "legacy");
  assert.equal(resolveSourceReferences({ version: 3, decision: "yes" }, bundle).state, "needs_review");
  assert.equal(resolveSourceReferences({ version: 3, decision: "yes", references: [] }, bundle).state, "needs_review");
  assert.equal(resolveSourceReferences({ version: 3, decision: "unknown", references: [] }, bundle).state, "pending");
  assert.equal(canApplyCitations(resolveSourceReferences({ decision: "yes", askUser: "请补充", references: [] }, bundle)), false);
  assert.equal(resolveSourceReferences({ decision: "yes", references: [
    { sourceId: source.sourceId, quote: null }, { sourceId: "invalid", quote: null },
  ] }, bundle).state, "needs_review");
});

test("定位候选单独绑定引用，只允许引用本候选对应的摘要", () => {
  const bundle = prepareSourceBundle({ nodeId: "locate-trace", requestId: "locate", materials: { traces: [
    { id: "t1", index: 1, input: "查配置", output: "正常" },
    { id: "t2", index: 2, input: "保存", output: "失败" },
  ] } });
  visible(bundle);
  const [a, b] = bundle.sources.filter(s => s.kind === "trace_summary");
  const resolved = resolveSourceReferences({ version: 2, candidates: [
    { traceId: "t1", references: [{ sourceId: a.sourceId, quote: "查配置" }] },
    { traceId: "t2", references: [{ sourceId: b.sourceId, quote: "失败" }] },
  ] }, bundle);
  assert.equal(canApplyCitations(resolved, 0), true);
  assert.equal(canApplyCitations(resolved, 1), true);
  assert.deepEqual(resolved.resolutions.map(r => r.candidateIndex), [0, 1]);
});

test("source_only 和 off 模式不增加模型调用或编造原文", () => {
  const bundle = visible(prepareSourceBundle({ ...input(), mode: "source_only" }));
  const source = bundle.sources.find(s => s.kind === "tool_spec");
  const context = resolveSourceReferences({ decision: "yes", references: [{ sourceId: source.sourceId, quote: null }] }, bundle);
  assert.equal(context.resolutions[0].status, "source_only");
  assert.equal(canApplyCitations(context), true);
  const off = prepareSourceBundle({ ...input(), mode: "off" });
  const prompt = { system: "SOP", user: "原材料" };
  assert.deepEqual(bindSourcePrompt(prompt, off), prompt);
  assert.equal(canApplyCitations(resolveSourceReferences({ decision: "yes" }, off)), true);
});

test("记录索引不含材料全文，且校验性能达到固定夹具目标", () => {
  const bundle = prepareSourceBundle({ nodeId: "E1", materials: { items: Array.from({length: 1000}, (_,i) => ({ name: `记录${i}`, text: "实际原文".repeat(20) })) } });
  visible(bundle);
  const result = { decision: "yes", references: bundle.sources.slice(0, 3).map(s => ({ sourceId: s.sourceId, quote: "实际原文" })) };
  const times = Array.from({length: 25}, () => {
    const start = performance.now();
    resolveSourceReferences(result, bundle);
    return performance.now() - start;
  }).sort((a,b)=>a-b);
  assert.ok(times[23] < 100, `校验 p95 ${times[23]} ms`);
  const stored = stripCitationBodies(resolveSourceReferences(result, bundle));
  assert.ok(stored.sources.every(s => !("text" in s)));
});
