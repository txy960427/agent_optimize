import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

// 等级 4 · 阶段 3 步骤 3.2C：时间线页确认卡（「确认这里是偏差起点」整块 JSX）
// 移出为 pages/work/TraceCheckCard.tsx 组件（只移动不改写）：
// props 与块内引用同名（externalBrief / check / writeCheck / modelOptions /
// chosen / setModelChoice / nav / confirm / error），块内除整体去一层缩进外零改写。
// 行为不变由三层钉死：本文件结构断言 + tmp/tcc-proof.mjs 块级原文证明 +
// 冒烟（tmp/tt-golden-capture.mjs --verify 三条确认路含确认卡全程逐字段复放，
// 另以 tmp/tcc-smoke.mjs 补卡内证据不足/改回确认偏差交互）。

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
let cardMod = null;
try {
  cardMod = await server.ssrLoadModule("/src/pages/work/TraceCheckCard");
} catch {
  cardMod = null; // 红灯阶段：拆分前该模块尚不存在
}
await server.close();

const workUrl = new URL("../../apps/web/src/pages/work/", import.meta.url);
const mainUrl = new URL("./TraceTimeline.tsx", workUrl);
const cardUrl = new URL("./TraceCheckCard.tsx", workUrl);

test("导出不变量：TraceTimeline 仍是主文件唯一导出，确认卡组件可从新文件加载（拆分前后都必须成立）", () => {
  assert.equal(typeof timelineMod.TraceTimeline, "function", "TraceTimeline 必须是组件函数");
  assert.ok(cardMod, "TraceCheckCard 应可加载（3.2C 拆分后）");
  assert.equal(typeof cardMod.TraceCheckCard, "function", "TraceCheckCard 必须是组件函数");
});

test("拆分结构（3.2C）：确认卡收敛 TraceCheckCard，主件 <910 且只留接线调用点", () => {
  assert.equal(existsSync(cardUrl), true, "TraceCheckCard.tsx 必须存在");
  const cardText = readFileSync(cardUrl, "utf8");
  const cardLines = cardText.split("\n").length;
  assert.ok(cardLines < 160, `TraceCheckCard.tsx 行数 ${cardLines} 应 <160`);
  assert.ok(cardText.includes("export function TraceCheckCard("), "应导出 TraceCheckCard 组件");
  // 卡内原文要素随块走。
  for (const marker of [
    '<section className="tw-check">',
    "确认这里是偏差起点",
    "从此开始AI辅助核对",
    "从此开始人工核对",
    "记录缺口",
    "证据不足",
    "缺少的信息",
    "请选择这一步的调用",
  ]) {
    assert.ok(cardText.includes(marker), "TraceCheckCard 应含卡内要素：" + marker);
  }
  // props 与块内引用同名，块内零改写。
  for (const prop of [
    "externalBrief: string;",
    "check: StepCheck;",
    "writeCheck: (change: Partial<StepCheck>) => void;",
    "setModelChoice: (value: string) => void;",
    'confirm: (mode?: "llm" | "manual") => void;',
    "error: string;",
  ]) {
    assert.ok(cardText.includes(prop), "TraceCheckCard props 应含：" + prop);
  }
  const mainText = readFileSync(mainUrl, "utf8");
  const mainLines = mainText.split("\n").length;
  assert.ok(mainLines < 910, `主件行数 ${mainLines} 应 <910`);
  assert.ok(!mainText.includes('<section className="tw-check">'), "主件不应再内联确认卡 section");
  assert.ok(!mainText.includes("确认这里是偏差起点"), "卡标题应随块移出主件");
  assert.ok(!mainText.includes("确认候选位置"), "旧确认按钮文案应已替换为核对方式按钮");
  assert.ok(
    mainText.includes('import { TraceCheckCard } from "./TraceCheckCard";'),
    "主件应从 ./TraceCheckCard 导入确认卡组件",
  );
  assert.ok(mainText.includes("<TraceCheckCard"), "主件应以 <TraceCheckCard 接线");
  for (const wiring of [
    "externalBrief={externalBrief}",
    "check={check}",
    "writeCheck={writeCheck}",
    "modelOptions={modelOptions}",
    "chosen={chosen}",
    "setModelChoice={setModelChoice}",
    "nav={nav}",
    "confirm={confirm}",
    "error={error}",
  ]) {
    assert.ok(mainText.includes(wiring), "主件接线应含：" + wiring);
  }
  // 滚动定位用的 .tw-check 选择器字符串仍留在主件（不随 JSX 走）。
  assert.ok(mainText.includes('querySelector(".tw-check")'), "主件应保留 .tw-check 滚动定位选择器");
});

test("引用方零改动：PracticeWorkbench 导入不变", () => {
  const text = readFileSync(new URL("./PracticeWorkbench.tsx", workUrl), "utf8");
  assert.ok(
    text.includes('import { TraceTimeline } from "./TraceTimeline";'),
    "PracticeWorkbench.tsx 导入应保持不变",
  );
});
