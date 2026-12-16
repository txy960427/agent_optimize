import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

// 等级 4 · 阶段 2 文件 2：决策桌面域 decision-desk 拆 4 模块（读取 / 输入侧 / 判断侧 / 聚合结案）+ 门面转出。
// 三组断言：导出不变量（拆前后都须过）、拆分结构（拆后须过）、引用方零改动。

const server = await createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(
    /^\/([A-Z]:)/i,
    "$1",
  ),
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
});
const mod = await server.ssrLoadModule("/src/domain/decision-desk.ts");
await server.close();

const domainUrl = new URL("../../apps/web/src/domain/", import.meta.url);
const moduleFile = (name) => new URL("./" + name, domainUrl);

test("导出不变量：31 个运行时符号拆分前后全部可用", () => {
  const fns = [
    "deskEnvironmentBreakdown", "deskEvidence", "deskContrast", "deskSettlement",
    "deskAssemblyStructure", "deskSkillSelectionBreakdown", "normalizeStepResults",
    "deskDecisionBreakdown", "deskExecutionBreakdown", "deskHistoryBreakdown",
    "deskHistoryActionBreakdown", "deskToolRuntimeBreakdown", "deskStepOutput",
    "deskInputBreakdown", "deskSurface", "deskSubmitError", "deskSettleRecord",
    "formatSettleExport",
  ];
  for (const name of fns) {
    assert.equal(typeof mod[name], "function", `${name} 必须是函数`);
  }
  const consts = [
    "EMPTY_GROUP", "EMPTY_ENVIRONMENT", "ENVIRONMENT_INDIRECT_NOTE",
    "ENVIRONMENT_ALERT_EMPTY", "ENVIRONMENT_FAILURE_EMPTY", "ENVIRONMENT_TAG_EMPTY",
    "EMPTY_ASSEMBLY_SPEC", "EMPTY_TASK_STATE", "inputMaterialParts",
    "assemblyMaterialParts", "historyMaterialParts", "decisionMaterialParts",
    "selectionMaterialParts",
  ];
  for (const name of consts) {
    assert.ok(
      typeof mod[name] === "string" || (typeof mod[name] === "object" && mod[name] !== null),
      `${name} 必须是常量`,
    );
  }
});

test("拆分结构：4 模块 + 门面，模块全部 <800、门面 <120 且只转出不再定义", () => {
  for (const [name, limit] of [
    ["decision-desk-evidence.ts", 800],
    ["decision-desk-input.ts", 800],
    ["decision-desk-judge.ts", 800],
    ["decision-desk-settle.ts", 800],
    ["decision-desk.ts", 120],
  ]) {
    assert.equal(existsSync(moduleFile(name)), true, `${name} 必须存在`);
    const lineCount = readFileSync(moduleFile(name), "utf8").split("\n").length;
    assert.ok(lineCount < limit, `${name} 行数 ${lineCount} 应 <${limit}`);
  }
  const facade = readFileSync(moduleFile("decision-desk.ts"), "utf8");
  for (const m of ["decision-desk-evidence", "decision-desk-input", "decision-desk-judge", "decision-desk-settle"]) {
    assert.match(facade, new RegExp(`from ["']\\./${m}["']`), `门面应从 ${m} 转出`);
  }
  assert.doesNotMatch(
    facade,
    /^(?:export )?(?:async )?(?:function|const|let|type|interface)\s/m,
    "门面不应再定义声明（纯转出）",
  );
  const evidence = readFileSync(moduleFile("decision-desk-evidence.ts"), "utf8");
  for (const decl of ["deskContrast", "readMessages", "records", "callDetails", "tryParseJson"]) {
    assert.match(evidence, new RegExp(`export function ${decl}\\b`), `读取层模块应导出 ${decl}`);
  }
  const input = readFileSync(moduleFile("decision-desk-input.ts"), "utf8");
  for (const decl of ["deskAssemblyStructure", "deskHistoryBreakdown", "deskStepOutput", "deskInputBreakdown"]) {
    assert.match(input, new RegExp(`export function ${decl}\\b`), `输入侧模块应导出 ${decl}`);
  }
  const judge = readFileSync(moduleFile("decision-desk-judge.ts"), "utf8");
  for (const decl of ["deskEnvironmentBreakdown", "deskSkillSelectionBreakdown", "deskDecisionBreakdown", "deskExecutionBreakdown", "deskHistoryActionBreakdown", "deskToolRuntimeBreakdown"]) {
    assert.match(judge, new RegExp(`export function ${decl}\\b`), `判断侧模块应导出 ${decl}`);
  }
  const settle = readFileSync(moduleFile("decision-desk-settle.ts"), "utf8");
  for (const decl of ["deskEvidence", "deskSurface", "deskSettlement", "deskSettleRecord", "formatSettleExport"]) {
    assert.match(settle, new RegExp(`export function ${decl}\\b`), `聚合结案模块应导出 ${decl}`);
  }
});

test("引用方零改动：6 个应用消费方导入路径不变", () => {
  for (const path of [
    "../../apps/web/src/pages/work/PracticeDecision.tsx",
    "../../apps/web/src/pages/work/practice-materials-judge.tsx",
    "../../apps/web/src/pages/work/practice-materials-input.tsx",
    "../../apps/web/src/pages/work/LlmCascadeDesk.tsx",
    "../../apps/web/src/pages/work/SettleRecordModal.tsx",
    "../../apps/web/src/pages/work/assist-judge-specs.ts",
  ]) {
    const text = readFileSync(new URL(path, import.meta.url), "utf8");
    assert.match(
      text,
      /from ["']\.\.\/\.\.\/domain\/decision-desk["']/,
      `${path} 导入应保持不变`,
    );
  }
});
