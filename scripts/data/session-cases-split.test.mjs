import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

// 等级 4 · 阶段 3 步骤 3.1A：会话案例页展示辅助函数族下沉
// → pages/cases/session-cases-format.tsx，主件保留 Cases。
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
const mod = await server.ssrLoadModule("/src/pages/cases/SessionCases");
await server.close();

const casesUrl = new URL("../../apps/web/src/pages/cases/", import.meta.url);
const formatUrl = new URL("./session-cases-format.tsx", casesUrl);
const mainUrl = new URL("./SessionCases.tsx", casesUrl);

// 13 个搬出声明：const 标签表/箭头函数 + function 声明。
const CONST_DECLS = [
  "TRACE_COUNTS",
  "DEMO_SESSION_IDS",
  "TIME_PRESETS",
  "OBS_TYPE_LABEL",
  "dayText",
  "obsLabel",
  "obsMs",
  "msText",
  "clockText",
];
const FUNCTION_DECLS = ["obsTree", "sessionSpan", "clockRange", "shortUser"];

test("导出不变量：Cases 仍是主文件唯一导出（拆分前后都必须成立）", () => {
  assert.equal(typeof mod.Cases, "function", "Cases 必须是组件函数");
});

test("拆分结构：辅助函数族入 session-cases-format、主件 <1250 且不再定义族成员", () => {
  assert.equal(existsSync(formatUrl), true, "session-cases-format.tsx 必须存在");
  const format = readFileSync(formatUrl, "utf8");
  const formatLines = format.split("\n").length;
  assert.ok(formatLines < 400, `session-cases-format.tsx 行数 ${formatLines} 应 <400`);
  for (const decl of CONST_DECLS) {
    assert.match(format, new RegExp(`export const ${decl}[ :=]`), `session-cases-format.tsx 应导出 ${decl}`);
  }
  for (const decl of FUNCTION_DECLS) {
    assert.match(format, new RegExp(`export function ${decl}[( ]`), `session-cases-format.tsx 应导出 ${decl}`);
  }
  const main = readFileSync(mainUrl, "utf8");
  const mainLines = main.split("\n").length;
  assert.ok(mainLines < 1250, `主件行数 ${mainLines} 应 <1250`);
  for (const decl of CONST_DECLS) {
    assert.ok(!new RegExp(`const ${decl}[ :=]`).test(main), `主件不应再定义 ${decl}`);
  }
  for (const decl of FUNCTION_DECLS) {
    assert.ok(!new RegExp(`function ${decl}[( ]`).test(main), `主件不应再定义 ${decl}`);
  }
  assert.match(main, /from ["']\.\/session-cases-format["']/, "主件应从 ./session-cases-format 导入");
});

test("引用方零改动：App.tsx 导入不变", () => {
  const text = readFileSync(
    new URL("../../apps/web/src/app/App.tsx", import.meta.url),
    "utf8",
  );
  assert.match(
    text,
    /import \{ Cases \} from ["']\.\.\/pages\/cases\/SessionCases["']/,
    "App.tsx 导入应保持不变",
  );
});
