import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

// 等级 4 · 阶段 2 文件 1：实操决策页材料组件分家（PracticeDecision.tsx → 输入侧 / 判断侧两件，主件保留）。
// 阶段 3 步骤 3.3A：材料管线下沉 → domain/practice-judge-deps.ts（buildPracticeJudgeDeps）。
// 阶段 3 步骤 3.3B：调试台跳转与刷新清草稿两个独立效应 → pages/work/practice-decision-hooks.ts。
// 阶段 3 步骤 3.3C：右栏判断作答区 → pages/work/PracticeJudgePane.tsx（辅助面板行以插槽传入）。
// 三组断言：导出不变量（拆前后都须过）、拆分结构（拆后须过）、引用方零改动。

const server = await createServer({
  root: new URL("../../apps/web", import.meta.url).pathname.replace(
    /^\/([A-Z]:)/i,
    "$1",
  ),
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});
const mod = await server.ssrLoadModule("/src/pages/work/PracticeDecision");
await server.close();

const workUrl = new URL("../../apps/web/src/pages/work/", import.meta.url);
const inputUrl = new URL("./practice-materials-input.tsx", workUrl);
const judgeUrl = new URL("./practice-materials-judge.tsx", workUrl);
const mainUrl = new URL("./PracticeDecision.tsx", workUrl);
const hooksUrl = new URL("./practice-decision-hooks.ts", workUrl);
const paneUrl = new URL("./PracticeJudgePane.tsx", workUrl);
const depsUrl = new URL("../../apps/web/src/domain/practice-judge-deps.ts", import.meta.url);

test("导出不变量：PracticeDecision 仍是主文件唯一导出（拆分前后都必须成立）", () => {
  assert.equal(typeof mod.PracticeDecision, "function", "PracticeDecision 必须是组件函数");
});

test("拆分结构：材料组件按侧别分两件（新件 <800、主件 <1200 待后续再降），主件不再含材料组件定义", () => {
  for (const [url, name, limit] of [
    [inputUrl, "practice-materials-input.tsx", 800],
    [judgeUrl, "practice-materials-judge.tsx", 800],
    [mainUrl, "PracticeDecision.tsx", 1200],
  ]) {
    assert.equal(existsSync(url), true, `${name} 必须存在`);
    const lineCount = readFileSync(url, "utf8").split("\n").length;
    assert.ok(lineCount < limit, `${name} 行数 ${lineCount} 应 <${limit}`);
  }
  const inputText = readFileSync(inputUrl, "utf8");
  for (const decl of ["HistoryActionMaterials", "HistoryRetrievalAside", "ToolRuntimeMaterials", "HistoryMaterials", "InputMaterials"]) {
    assert.match(inputText, new RegExp(`export function ${decl}[( ]`), `practice-materials-input.tsx 应导出 ${decl}`);
  }
  const judgeText = readFileSync(judgeUrl, "utf8");
  for (const decl of ["ContrastStrip", "JsonBlock", "EntryBody", "SelectionMaterials", "EnvironmentMaterials", "ExecutionMaterials", "DecisionMaterials"]) {
    assert.match(judgeText, new RegExp(`export function ${decl}[( ]`), `practice-materials-judge.tsx 应导出 ${decl}`);
  }
  assert.match(judgeText, /export const executionStatusLabel[ :]/, "practice-materials-judge.tsx 应导出 executionStatusLabel（const 状态表）");
  const mainText = readFileSync(mainUrl, "utf8");
  assert.match(mainText, /export function PracticeDecision[( ]/, "主件应保留 PracticeDecision");
  for (const decl of ["InputMaterials", "HistoryMaterials", "DecisionMaterials", "ExecutionMaterials", "SelectionMaterials", "EnvironmentMaterials", "ToolRuntimeMaterials", "HistoryActionMaterials", "HistoryRetrievalAside"]) {
    assert.ok(
      !new RegExp(`function ${decl}[( ]`).test(mainText),
      `主件不应再定义材料组件 ${decl}`,
    );
  }
  assert.match(mainText, /from ["']\.\/practice-materials-input["']/, "主件应从输入侧文件导入");
  assert.match(mainText, /from ["']\.\/practice-materials-judge["']/, "主件应从判断侧文件导入");
});

test("拆分结构（3.3A）：材料管线下沉 practice-judge-deps、主件 <1000 且不再内联管线", () => {
  assert.equal(existsSync(depsUrl), true, "practice-judge-deps.ts 必须存在");
  const deps = readFileSync(depsUrl, "utf8");
  const depsLines = deps.split("\n").length;
  assert.ok(depsLines < 400, `practice-judge-deps.ts 行数 ${depsLines} 应 <400`);
  assert.match(deps, /export function buildPracticeJudgeDeps[( ]/, "应导出 buildPracticeJudgeDeps");
  assert.match(deps, /export type PracticeJudgeDepsInput/, "应导出 PracticeJudgeDepsInput 类型");
  assert.match(deps, /stepToolEvidence\(trace, inv\)/, "工具证据计算应随管线搬走");
  assert.match(deps, /const assistJudgeDeps: AssistJudgeDeps = \{/, "辅助面板材料装配应随管线搬走");
  const main = readFileSync(mainUrl, "utf8");
  const mainLines = main.split("\n").length;
  assert.ok(mainLines < 1000, `主件行数 ${mainLines} 应 <1000`);
  assert.ok(!main.includes("stepToolEvidence(trace, inv)"), "主件不应再内联工具证据计算");
  assert.ok(!main.includes("const assistJudgeDeps: AssistJudgeDeps"), "主件不应再内联辅助面板材料装配");
  assert.match(main, /from ["']\.\.\/\.\.\/domain\/practice-judge-deps["']/, "主件应从 domain/practice-judge-deps 导入");
  assert.match(main, /buildPracticeJudgeDeps\(\{ trace, inv, practice, model, brief, evidenceNode \}\)/, "主件应以六参调用装配材料");
});

test("拆分结构（3.3B）：两个独立效应入 practice-decision-hooks、主件 <960 且不再内联效应", () => {
  assert.equal(existsSync(hooksUrl), true, "practice-decision-hooks.ts 必须存在");
  const hooks = readFileSync(hooksUrl, "utf8");
  const hooksLines = hooks.split("\n").length;
  assert.ok(hooksLines < 200, `practice-decision-hooks.ts 行数 ${hooksLines} 应 <200`);
  assert.match(hooks, /export function useDebugChatUrl[( ]/, "应导出 useDebugChatUrl");
  assert.match(hooks, /export function useClearDraftsOnReload[( ]/, "应导出 useClearDraftsOnReload");
  assert.ok(hooks.includes("loadDebugHealth"), "调试台预取应随效应搬走");
  assert.ok(hooks.includes('getEntriesByType("navigation")'), "刷新清草稿效应应随迁");
  const main = readFileSync(mainUrl, "utf8");
  const mainLines = main.split("\n").length;
  assert.ok(mainLines < 960, `主件行数 ${mainLines} 应 <960`);
  assert.ok(!main.includes("loadDebugHealth"), "主件不应再内联调试台预取");
  assert.ok(!main.includes("clearedAssistOnReload"), "主件不应再含清草稿 ref");
  assert.ok(!main.includes("getEntriesByType"), "主件不应再内联刷新清草稿效应");
  assert.match(main, /from ["']\.\/practice-decision-hooks["']/, "主件应从 ./practice-decision-hooks 导入");
  assert.match(main, /useDebugChatUrl\(settlement\)/, "主件应以 settlement 接线调试跳转 hook");
  assert.match(main, /useClearDraftsOnReload\(inv, practice, update\)/, "主件应以三参接线清草稿 hook");
});

test("拆分结构（3.3C）：判断作答区入 PracticeJudgePane、主件 <800 且不再含作答 JSX", () => {
  assert.equal(existsSync(paneUrl), true, "PracticeJudgePane.tsx 必须存在");
  const pane = readFileSync(paneUrl, "utf8");
  const paneLines = pane.split("\n").length;
  assert.ok(paneLines < 400, `PracticeJudgePane.tsx 行数 ${paneLines} 应 <400`);
  assert.match(pane, /export function PracticeJudgePane[( ]/, "应导出 PracticeJudgePane");
  assert.ok(pane.includes("pt-desk-judge"), "判断作答区 JSX 应随组件搬走");
  assert.ok(pane.includes("提交这一节点"), "提交按钮应随组件搬走");
  assert.ok(pane.includes("待补材料"), "待补结案分支应随组件搬走");
  assert.ok(pane.includes("{rootAssist}") && pane.includes("{nodeAssist}"), "辅助面板行应以插槽接入");
  const main = readFileSync(mainUrl, "utf8");
  const mainLines = main.split("\n").length;
  assert.ok(mainLines < 800, `主件行数 ${mainLines} 应 <800`);
  assert.ok(!main.includes("pt-desk-judge"), "主件不应再含判断作答区 JSX");
  assert.ok(!main.includes("提交这一节点"), "主件不应再含提交按钮 JSX");
  assert.ok(!main.includes("待补材料"), "主件不应再含待补结案 JSX");
  assert.match(main, /from ["']\.\/PracticeJudgePane["']/, "主件应从 ./PracticeJudgePane 导入");
  assert.match(main, /<PracticeJudgePane/, "主件应以 <PracticeJudgePane 接线");
});

test("引用方零改动：PracticeWorkbench 导入不变", () => {
  const text = readFileSync(new URL("./PracticeWorkbench.tsx", workUrl), "utf8");
  assert.match(
    text,
    /import \{ PracticeDecision \} from ["']\.\/PracticeDecision["']/,
    "PracticeWorkbench.tsx 导入应保持不变",
  );
});
