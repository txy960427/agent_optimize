import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

// 等级 4 · 文件 4：步骤详情 TraceStepDetails.tsx 按类拆 3 件（值原语 / 卡片 / 历史），主件保留 + 转发。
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
const mod = await server.ssrLoadModule("/src/pages/work/TraceStepDetails");
await server.close();

const workUrl = new URL("../../apps/web/src/pages/work/", import.meta.url);
const valuesUrl = new URL("./trace-step-values.tsx", workUrl);
const cardsUrl = new URL("./trace-step-cards.tsx", workUrl);
const historyUrl = new URL("./trace-step-history.tsx", workUrl);
const mainUrl = new URL("./TraceStepDetails.tsx", workUrl);

test("导出不变量：五个对外符号全部仍是组件/函数（拆分前后都必须成立）", () => {
  for (const name of ["TraceValue", "ScopeLink", "StatusBadge", "stepProblems", "TraceStepDetails"]) {
    assert.equal(typeof mod[name], "function", `${name} 必须是函数`);
  }
});

test("拆分结构：值原语 / 卡片 / 历史三件分家，四件全部 <800 行", () => {
  for (const [url, name] of [
    [valuesUrl, "trace-step-values.tsx"],
    [cardsUrl, "trace-step-cards.tsx"],
    [historyUrl, "trace-step-history.tsx"],
    [mainUrl, "TraceStepDetails.tsx"],
  ]) {
    assert.equal(existsSync(url), true, `${name} 必须存在`);
    const lineCount = readFileSync(url, "utf8").split("\n").length;
    assert.ok(lineCount < 800, `${name} 行数 ${lineCount} 应 <800`);
  }
  const valuesText = readFileSync(valuesUrl, "utf8");
  for (const decl of ["TraceValue", "ScopeLink", "preview", "executionValue", "Payload"]) {
    assert.match(valuesText, new RegExp(`export function ${decl}\\b`), `trace-step-values.tsx 应导出 ${decl}`);
  }
  const cardsText = readFileSync(cardsUrl, "utf8");
  assert.match(cardsText, /export type Card\b/, "trace-step-cards.tsx 应导出 Card 类型");
  for (const decl of ["stepProblems", "StatusBadge", "cardsFor", "returnState", "SystemPromptView", "CallList", "ToolCatalog"]) {
    assert.match(cardsText, new RegExp(`export function ${decl}\\b`), `trace-step-cards.tsx 应导出 ${decl}`);
  }
  const historyText = readFileSync(historyUrl, "utf8");
  for (const decl of ["historyRounds", "HistoryList", "previousOf", "PreviousHandoff"]) {
    assert.match(historyText, new RegExp(`export function ${decl}\\b`), `trace-step-history.tsx 应导出 ${decl}`);
  }
  const mainText = readFileSync(mainUrl, "utf8");
  assert.match(mainText, /export function TraceStepDetails\b/, "主件应保留 TraceStepDetails");
  assert.match(mainText, /export \{ TraceValue, ScopeLink \} from ["']\.\/trace-step-values["']/, "主件应转发值原语");
  assert.match(mainText, /export \{ StatusBadge, stepProblems \} from ["']\.\/trace-step-cards["']/, "主件应转发卡片符号");
});

test("引用方零改动：两个消费方导入路径与符号不变", () => {
  const timeline = readFileSync(new URL("./TraceTimeline.tsx", workUrl), "utf8");
  assert.match(
    timeline,
    /import \{ ScopeLink, StatusBadge, TraceStepDetails, stepProblems \} from ["']\.\/TraceStepDetails["']/,
    "TraceTimeline.tsx 导入应保持不变",
  );
  const drawer = readFileSync(new URL("./TraceWorkspaceDrawer.tsx", workUrl), "utf8");
  assert.match(
    drawer,
    /import \{ TraceValue \} from ["']\.\/TraceStepDetails["']/,
    "TraceWorkspaceDrawer.tsx 导入应保持不变",
  );
});
