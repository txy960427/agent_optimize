import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

// 等级 4 · 阶段 2 文件 1：实操决策页材料组件分家（PracticeDecision.tsx → 输入侧 / 判断侧两件，主件保留）。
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

test("引用方零改动：PracticeWorkbench 导入不变", () => {
  const text = readFileSync(new URL("./PracticeWorkbench.tsx", workUrl), "utf8");
  assert.match(
    text,
    /import \{ PracticeDecision \} from ["']\.\/PracticeDecision["']/,
    "PracticeWorkbench.tsx 导入应保持不变",
  );
});
