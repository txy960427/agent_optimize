import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

// 等级 4 · 阶段 3 步骤 3.2A：时间线页两处确认落库载荷（开始核对自动路径 / 确认卡确认）
// 收敛为共用构造纯函数 pages/work/trace-confirm-payload.ts（buildConfirmPayload）。
// 本步骤属改写类：无字节级还原证明，以金样钉死——金样采集自重构前的真实界面
// （tmp/tt-golden-capture.mjs 三条路：开始人工核对自动落库 / 确认卡确认候选位置 /
// 带简述自动确认），本文件逐字段复放；另附推导用例盖住金样没走到的分支
// （辅助定位理由 / 无模型入口 / 模式直传）。
// 现状备注（金样按现状钉死，不改行为）：确认卡路径 start() 走 nav() 时，fields 里的
// practice（reviewMode/stepChecks）会被 patch() 的 practice 键覆盖丢弃，所以确认卡两条路
// 落库的 reviewMode 回退 "llm"、渲染级联台；开始核对自动路径是直接 update()，reviewMode
// 按按钮落 "manual"、渲染人工台。详见金样文件头。

const server = await createServer({
  root: new URL("../../apps/web", import.meta.url).pathname.replace(
    /^\/([A-Z]:)/i,
    "$1",
  ),
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});
const timelineMod = await server.ssrLoadModule("/src/pages/work/TraceTimeline");
let payloadMod = null;
try {
  payloadMod = await server.ssrLoadModule("/src/pages/work/trace-confirm-payload");
} catch {
  payloadMod = null; // 红灯阶段：拆分前该模块尚不存在
}
await server.close();

const workUrl = new URL("../../apps/web/src/pages/work/", import.meta.url);
const mainUrl = new URL("./TraceTimeline.tsx", workUrl);
const payloadUrl = new URL("./trace-confirm-payload.ts", workUrl);
const goldenUrl = new URL("./trace-confirm-payload-golden.json", import.meta.url);

test("导出不变量：TraceTimeline 仍是主文件唯一导出（拆分前后都必须成立）", () => {
  assert.equal(typeof timelineMod.TraceTimeline, "function", "TraceTimeline 必须是组件函数");
});

// —— 金样复放：共用构造函数逐字段复现重构前落库载荷 ——
// 载荷里的 undefined 值键（gateAnswer / 草稿清空等）JSON 序列化时被丢弃，
// 复放时对构造函数输出做同样的剥离后再逐字段比对。
const golden = JSON.parse(readFileSync(goldenUrl, "utf8"));
const stripUndefined = (value) => {
  if (Array.isArray(value)) return value.map(stripUndefined);
  if (value && typeof value === "object") {
    const out = {};
    for (const [key, val] of Object.entries(value))
      if (val !== undefined) out[key] = stripUndefined(val);
    return out;
  }
  return value;
};
const replay = (inputs) => {
  assert.ok(payloadMod, "trace-confirm-payload 应可加载（3.2A 拆分后）");
  const args = { ...inputs };
  if (!("chosen" in args)) args.chosen = undefined; // JSON 序列化丢掉的 undefined 入参
  if (!("stepCheck" in args)) args.stepCheck = undefined;
  return stripUndefined(payloadMod.buildConfirmPayload(args));
};

for (const [name, item] of Object.entries(golden.cases)) {
  test(`金样复放（${item.label}）：共用构造函数逐字段复现重构前落库载荷`, () => {
    assert.deepEqual(replay(item.inputs), item.payload);
  });
}

test("推导用例：盖住金样没走到的分支（辅助定位理由 / 无模型入口 / 模式直传）", () => {
  const base = golden.cases.startAutoManual;
  // 1) 备注为空且辅助定位已选中本步：symptom 取辅助定位理由，其余字段不变。
  const withPick = replay({
    ...base.inputs,
    note: "",
    assistPickKey: base.inputs.item.key,
    assistPickReason: "辅助定位给出的理由",
  });
  assert.deepEqual(withPick, { ...base.payload, symptom: "辅助定位给出的理由" });
  // 2) 未选模型：入口落 H4，阶段 3、rootSubmitted true、观察记录取位置首条、模型观察记录清空。
  const noModel = replay({ ...base.inputs, chosen: undefined });
  assert.deepEqual(
    noModel,
    stripUndefined({
      ...base.payload,
      stage: 3,
      location: { ...base.payload.location, entry: "H4" },
      modelObservationId: undefined,
      observationId: base.inputs.item.ids[0],
      practice: { ...base.payload.practice, rootSubmitted: true },
    }),
  );
  // 3) 模式直传：reviewMode 原样落库（不回退）。
  const llmMode = replay({ ...base.inputs, mode: "llm" });
  assert.deepEqual(llmMode, {
    ...base.payload,
    practice: { ...base.payload.practice, reviewMode: "llm" },
  });
});

test("拆分结构（3.2A）：确认载荷收敛 trace-confirm-payload、主件 <1100 且不再内联两处载荷", () => {
  assert.equal(existsSync(payloadUrl), true, "trace-confirm-payload.ts 必须存在");
  const payloadText = readFileSync(payloadUrl, "utf8");
  const payloadLines = payloadText.split("\n").length;
  assert.ok(payloadLines < 200, `trace-confirm-payload.ts 行数 ${payloadLines} 应 <200`);
  assert.ok(payloadText.includes("export function buildConfirmPayload("), "应导出 buildConfirmPayload");
  assert.ok(payloadText.includes("export type TraceConfirmPayloadInput"), "应导出 TraceConfirmPayloadInput 类型");
  assert.ok(payloadText.includes("export type TraceConfirmItem"), "应导出 TraceConfirmItem 类型（位置项只取载荷用到的字段）");
  assert.ok(payloadText.includes('...resetDecisions(inv, "确认" + itemLabel)'), "载荷应复用 resetDecisions");
  assert.ok(payloadText.includes("mappingConfirmed: true"), "映射确认标记应随构造函数走");
  assert.ok(payloadText.includes('rootSubmitted: entry === "H4"'), "无模型入口的结案标记应随构造函数走");
  assert.ok(payloadText.includes("gateDraft: undefined"), "草稿清空应随构造函数走");
  const mainText = readFileSync(mainUrl, "utf8");
  const mainLines = mainText.split("\n").length;
  assert.ok(mainLines < 1100, `主件行数 ${mainLines} 应 <1100`);
  for (const marker of [
    "mappingConfirmed: true",
    'rootSubmitted: entry === "H4"',
    "selectionFaultDrafts: {}",
    "issueBrief: brief",
  ]) {
    assert.ok(!mainText.includes(marker), "主件不应再内联确认载荷：" + marker);
  }
  assert.ok(
    mainText.includes('import { buildConfirmPayload } from "./trace-confirm-payload";'),
    "主件应从 ./trace-confirm-payload 导入共用构造函数",
  );
  assert.equal(
    mainText.split("buildConfirmPayload(").length - 1,
    2,
    "主件应以两处调用接线（开始核对自动路径 + 确认卡确认）",
  );
  assert.ok(mainText.includes("stepCheck: nextCheck,"), "自动路径应随载荷一并落库确认卡");
  assert.ok(
    mainText.includes('mode: mode ?? practice.reviewMode ?? "llm"'),
    "确认卡路径应优先采用按钮所选核对方式，否则沿用已存方式、缺省回退 llm",
  );
});

test("引用方零改动：PracticeWorkbench 导入不变", () => {
  const text = readFileSync(new URL("./PracticeWorkbench.tsx", workUrl), "utf8");
  assert.ok(
    text.includes('import { TraceTimeline } from "./TraceTimeline";'),
    "PracticeWorkbench.tsx 导入应保持不变",
  );
});
