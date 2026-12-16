import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

// 等级 4 · 阶段 3 步骤 3.2B：时间线页六个步骤纯函数移出组件/模块尾，
// 收敛为 pages/work/trace-timeline-steps.ts（只移动不改写）：
//   组件内 names / stepCode / skillLabel / clipLine（位置命名、步骤代号、
//   Skill 标签、文本裁剪）+ 模块级 buildAssistSteps / seconds
//   （辅助定位步骤摘要、耗时格式化）。
// 行为不变由三层钉死：本文件结构断言（主件不再声明、调用点保留、移走符号
// 不再导入）+ tmp/tts-proof.mjs 字节证明（函数体与移出前逐字一致，组件内
// 四函数仅整体去一层缩进）+ tmp/tts-smoke.mjs 冒烟（AI辅助定位请求体里的
// 步骤摘要与共用纯函数输出逐字段一致）。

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
let stepsMod = null;
try {
  stepsMod = await server.ssrLoadModule("/src/pages/work/trace-timeline-steps");
} catch {
  stepsMod = null; // 红灯阶段：拆分前该模块尚不存在
}
await server.close();

const workUrl = new URL("../../apps/web/src/pages/work/", import.meta.url);
const mainUrl = new URL("./TraceTimeline.tsx", workUrl);
const stepsUrl = new URL("./trace-timeline-steps.ts", workUrl);

test("导出不变量：TraceTimeline 仍是主文件唯一导出，五个纯函数可从新模块加载（拆分前后都必须成立）", () => {
  assert.equal(typeof timelineMod.TraceTimeline, "function", "TraceTimeline 必须是组件函数");
  assert.ok(stepsMod, "trace-timeline-steps 应可加载（3.2B 拆分后）");
  for (const name of ["buildAssistSteps", "seconds", "stepCode", "skillLabel", "clipLine"]) {
    assert.equal(typeof stepsMod[name], "function", `${name} 必须是函数`);
  }
});

test("拆分结构（3.2B）：六个纯函数收敛 trace-timeline-steps，主件 <1010 且只留调用点", () => {
  assert.equal(existsSync(stepsUrl), true, "trace-timeline-steps.ts 必须存在");
  const stepsText = readFileSync(stepsUrl, "utf8");
  const stepsLines = stepsText.split("\n").length;
  assert.ok(stepsLines < 160, `trace-timeline-steps.ts 行数 ${stepsLines} 应 <160`);
  for (const decl of ["buildAssistSteps", "seconds", "stepCode", "skillLabel", "clipLine"]) {
    assert.ok(stepsText.includes(`export function ${decl}(`), `trace-timeline-steps.ts 应导出 ${decl}`);
  }
  // names 仅被 stepCode 内部调用，随块移走后保持模块私有（不导出）。
  assert.ok(stepsText.includes("function names("), "trace-timeline-steps.ts 应含私有函数 names");
  const mainText = readFileSync(mainUrl, "utf8");
  const mainLines = mainText.split("\n").length;
  assert.ok(mainLines < 1010, `主件行数 ${mainLines} 应 <1010`);
  for (const decl of ["buildAssistSteps", "seconds", "names", "stepCode", "skillLabel", "clipLine"]) {
    assert.ok(!mainText.includes(`function ${decl}(`), `主件不应再声明 ${decl}（应移入 trace-timeline-steps）`);
  }
  assert.ok(
    mainText.includes('import { buildAssistSteps, clipLine, seconds, skillLabel, stepCode } from "./trace-timeline-steps";'),
    "主件应从 ./trace-timeline-steps 导入五个纯函数",
  );
  // 主件调用点全部保留（names 的调用点在 stepCode 体内，随块一起移走）。
  assert.ok(mainText.includes("buildAssistSteps(scope?.steps ?? data.mainSteps, data.byId)"), "辅助定位步骤摘要调用点应保留");
  assert.ok(mainText.includes("stepCode(position)"), "步骤代号调用点应保留");
  assert.ok(mainText.includes("skillLabel(position)"), "Skill 标签调用点应保留");
  assert.ok(mainText.includes("clipLine(trace.input)"), "文本裁剪调用点应保留");
  assert.ok(mainText.includes("seconds(position)"), "耗时格式化调用点应保留");
  // 只被移走函数使用的符号不再从主件导入（随函数走）。
  for (const gone of ["actualOutputText", "callName", "toolCalls", "contentText", "recordText", "normalizeAssistPreviewText", "AssistStepSummary"]) {
    assert.ok(!mainText.includes(gone), `主件不应再引用 ${gone}（已随纯函数移走）`);
  }
  assert.ok(mainText.includes("localTime"), "localTime 仍被主件使用，导入应保留");
});

test("引用方零改动：PracticeWorkbench 导入不变", () => {
  const text = readFileSync(new URL("./PracticeWorkbench.tsx", workUrl), "utf8");
  assert.ok(
    text.includes('import { TraceTimeline } from "./TraceTimeline";'),
    "PracticeWorkbench.tsx 导入应保持不变",
  );
});
