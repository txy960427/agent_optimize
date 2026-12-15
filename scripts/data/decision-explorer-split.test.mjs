import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

// 等级 4 · 文件 3：学习页决策图 DecisionExplorer.tsx 数据/图组件分家。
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
const mod = await server.ssrLoadModule("/src/pages/learn/DecisionExplorer");
await server.close();

const learnUrl = new URL("../../apps/web/src/pages/learn/", import.meta.url);
const dataUrl = new URL("./decision-explorer-data.ts", learnUrl);
const diagramUrl = new URL("./DecisionDiagram.tsx", learnUrl);
const mainUrl = new URL("./DecisionExplorer.tsx", learnUrl);

test("导出不变量：DecisionExplorer 仍导出主组件与 DecisionDiagram（拆分前后都必须成立）", () => {
  assert.equal(typeof mod.DecisionExplorer, "function", "DecisionExplorer 必须是组件函数");
  assert.equal(typeof mod.DecisionDiagram, "function", "DecisionDiagram 必须是组件函数");
});

test("拆分结构：数据表与图组件分家，三件全部 <800 行", () => {
  for (const [url, name] of [
    [dataUrl, "decision-explorer-data.ts"],
    [diagramUrl, "DecisionDiagram.tsx"],
    [mainUrl, "DecisionExplorer.tsx"],
  ]) {
    assert.equal(existsSync(url), true, `${name} 必须存在`);
    const lineCount = readFileSync(url, "utf8").split("\n").length;
    assert.ok(lineCount < 800, `${name} 行数 ${lineCount} 应 <800`);
  }
  const dataText = readFileSync(dataUrl, "utf8");
  for (const decl of ["questionIcons", "outcomeIds", "positions", "RAIL", "pairs", "evidence", "names"]) {
    assert.match(
      dataText,
      new RegExp(`export const ${decl}\\b`),
      `decision-explorer-data.ts 应导出 ${decl}`,
    );
  }
  const diagramText = readFileSync(diagramUrl, "utf8");
  assert.match(diagramText, /export function DecisionDiagram\b/, "DecisionDiagram.tsx 应导出 DecisionDiagram");
  for (const decl of ["DiagramNodeView", "labeledPathEdge", "GateEdge", "StubEdge", "ToD2Edge", "ToolVerifyEdge", "ToEnvEdge", "SideEdge", "nodeTypes", "edgeTypes"]) {
    assert.match(
      diagramText,
      new RegExp(`(?:function|const) ${decl}\\b`),
      `DecisionDiagram.tsx 应包含 ${decl}`,
    );
  }
  const mainText = readFileSync(mainUrl, "utf8");
  assert.match(mainText, /export function DecisionExplorer\b/, "DecisionExplorer.tsx 应保留主组件");
  assert.match(
    mainText,
    /export \{ DecisionDiagram \} from ["']\.\/DecisionDiagram["']/,
    "DecisionExplorer.tsx 应转发 DecisionDiagram",
  );
});

test("引用方零改动：三个消费方导入路径与符号不变", () => {
  const importers = [
    ["../../apps/web/src/pages/learn/Course.tsx", /import \{ DecisionExplorer \} from ["']\.\/DecisionExplorer["']/],
    ["../../apps/web/src/pages/work/LlmCascadeDesk.tsx", /import \{ DecisionDiagram \} from ["']\.\.\/learn\/DecisionExplorer["']/],
    ["../../apps/web/src/pages/work/PracticeDecision.tsx", /import \{ DecisionDiagram \} from ["']\.\.\/learn\/DecisionExplorer["']/],
  ];
  for (const [path, pattern] of importers) {
    const text = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.match(text, pattern, `${path} 导入应保持不变`);
  }
});
