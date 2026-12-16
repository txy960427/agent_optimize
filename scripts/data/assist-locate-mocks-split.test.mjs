import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

// 等级 4 · 阶段 2 文件 4：定位服务 mock 完成函数族分家——
// assist-locate.mjs 的 10 个 mock 完成函数 → services/api/assist-locate-mocks.mjs，
// 主件保留判断/定位骨架与各节点入口，并再导出 mockLocateCompletion（引用方零改动）。
// 三组断言：导出不变量（拆前后都须过）、拆分结构（拆后须过）、引用方零改动。

const apiDir = new URL("../../services/api/", import.meta.url);
const mainUrl = new URL("./assist-locate.mjs", apiDir);
const mocksUrl = new URL("./assist-locate-mocks.mjs", apiDir);

const MOCKS = [
  "mockLocateCompletion",
  "mockLocateStepCompletion",
  "mockGateCompletion",
  "mockDecisionCompletion",
  "mockHarnessSpaceCompletion",
  "mockAssemblyCompletion",
  "mockSelectionCompletion",
  "mockExecutionCompletion",
  "mockHistoryCompletion",
  "mockEnvironmentCompletion",
];

test("导出不变量：主件导出面不变（拆分前后都必须成立）", async () => {
  const mod = await import(mainUrl);
  for (const name of [
    ...MOCKS.filter((name) => name === "mockLocateCompletion"),
    "locateSessionTrace",
    "locateTraceStep",
    "judgeGateInput",
    "judgeDecisionInput",
    "judgeHarnessSpaceInput",
    "judgeAssemblyInput",
    "judgeSelectionInput",
    "judgeExecutionInput",
    "judgeHistoryInput",
    "judgeEnvironmentInput",
    "judgeHistoryActionInput",
    "judgeToolRuntimeInput",
    "readChatCompletion",
    "readRequestBody",
    "isAssistNetworkError",
    "describeAssistFetchFailure",
  ]) {
    assert.equal(typeof mod[name], "function", `assist-locate.mjs 应继续导出 ${name}`);
  }
});

test("拆分结构：mock 完成函数族入新文件、主件 <700 且不再定义族成员", () => {
  assert.equal(existsSync(mocksUrl), true, "assist-locate-mocks.mjs 必须存在");
  const mocks = readFileSync(mocksUrl, "utf8");
  const mocksLineCount = mocks.split("\n").length;
  assert.ok(mocksLineCount < 400, `assist-locate-mocks.mjs 行数 ${mocksLineCount} 应 <400`);
  for (const decl of MOCKS) {
    assert.match(mocks, new RegExp(`export function ${decl}\\(`), `assist-locate-mocks.mjs 应导出 ${decl}`);
  }
  assert.match(
    mocks,
    /import \{ summarizeStepsForAssist \} from ['"]@agent-optimize\/shared\/assist-locate-step\.mjs['"];?/,
    "assist-locate-mocks.mjs 应导入 summarizeStepsForAssist（定位步骤 mock 的依赖）",
  );

  const main = readFileSync(mainUrl, "utf8");
  const mainLineCount = main.split("\n").length;
  assert.ok(mainLineCount < 700, `assist-locate.mjs 行数 ${mainLineCount} 应 <700`);
  for (const decl of MOCKS) {
    assert.ok(!new RegExp(`function ${decl}\\(`).test(main), `主件不应再定义 ${decl}`);
  }
  assert.match(main, /from ['"]\.\/assist-locate-mocks\.mjs['"]/, "主件应从 ./assist-locate-mocks.mjs 导入 mock 完成函数族");
  assert.match(main, /export \{ mockLocateCompletion \};/, "主件应再导出 mockLocateCompletion（原导出面不变）");
});

test("引用方零改动：测试与插件导入不变", () => {
  const apiTest = readFileSync(new URL("./assist-locate-api.test.mjs", import.meta.url), "utf8");
  assert.match(apiTest, /mockLocateCompletion,/, "assist-locate-api.test.mjs 仍按名导入 mockLocateCompletion");
  assert.match(
    apiTest,
    /\} from ["']\.\.\/\.\.\/services\/api\/assist-locate\.mjs["'];/,
    "assist-locate-api.test.mjs 仍从 assist-locate.mjs 导入",
  );
  const plugin = readFileSync(new URL("./plugin.mjs", apiDir), "utf8");
  assert.match(plugin, /from ['"]\.\/assist-locate\.mjs['"]/, "plugin.mjs 仍从 ./assist-locate.mjs 导入");
});
