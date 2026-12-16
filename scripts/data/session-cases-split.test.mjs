import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

// 等级 4 · 阶段 3 步骤 3.1A：会话案例页展示辅助函数族下沉
// → pages/cases/session-cases-format.tsx，主件保留 Cases。
// 步骤 3.1B：原始数据速览弹窗 → pages/cases/TraceRawDataModal.tsx。
// 步骤 3.1C：详情视图（viewing 分支 + 详情专属状态/效应）→ pages/cases/SessionCasesDetail.tsx。
// 断言组：导出不变量（拆前后都须过）、拆分结构（拆后须过）、引用方零改动。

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
const rawModalUrl = new URL("./TraceRawDataModal.tsx", casesUrl);
const detailUrl = new URL("./SessionCasesDetail.tsx", casesUrl);
const mainUrl = new URL("./SessionCases.tsx", casesUrl);

// 13 个搬出声明：const 标签表/箭头函数 + function 声明。
//（冗余删除后 DEMO_SESSION_IDS 随示例菜单一并移除，剩 12 个。）
const CONST_DECLS = [
  "TRACE_COUNTS",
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

test("拆分结构（3.1B）：原始数据速览弹窗入 TraceRawDataModal、主件 <1100 且不再含弹窗 JSX", () => {
  assert.equal(existsSync(rawModalUrl), true, "TraceRawDataModal.tsx 必须存在");
  const rawModal = readFileSync(rawModalUrl, "utf8");
  const rawModalLines = rawModal.split("\n").length;
  assert.ok(rawModalLines < 400, `TraceRawDataModal.tsx 行数 ${rawModalLines} 应 <400`);
  assert.match(rawModal, /export function TraceRawDataModal[( ]/, "TraceRawDataModal.tsx 应导出 TraceRawDataModal");
  assert.match(rawModal, /pt-raw-dialog/, "弹窗正文应随组件搬走");
  assert.match(rawModal, /下载原始 JSON/, "下载入口应随组件搬走");
  const main = readFileSync(mainUrl, "utf8");
  const mainLines = main.split("\n").length;
  assert.ok(mainLines < 1100, `主件行数 ${mainLines} 应 <1100`);
  assert.ok(!main.includes("pt-raw-dialog"), "主件不应再含弹窗正文 JSX");
  assert.ok(!main.includes("原始数据速览"), "主件不应再含弹窗触发器文案");
  // 3.1C 后接线随详情视图迁入 SessionCasesDetail
  const detailForModal = readFileSync(detailUrl, "utf8");
  assert.match(detailForModal, /from ["']\.\/TraceRawDataModal["']/, "详情件应从 ./TraceRawDataModal 导入");
  assert.match(detailForModal, /<TraceRawDataModal trace=\{trace\} \/>/, "详情件应以 <TraceRawDataModal trace={trace} /> 接线");
});

test("拆分结构（3.1C）：详情视图入 SessionCasesDetail、主件 <800 且不再含详情 JSX", () => {
  assert.equal(existsSync(detailUrl), true, "SessionCasesDetail.tsx 必须存在");
  const detail = readFileSync(detailUrl, "utf8");
  const detailLines = detail.split("\n").length;
  assert.ok(detailLines < 800, `SessionCasesDetail.tsx 行数 ${detailLines} 应 <800`);
  assert.match(detail, /export function SessionCasesDetail[( ]/, "SessionCasesDetail.tsx 应导出 SessionCasesDetail");
  assert.match(detail, /会话中的运行/, "详情 JSX（运行列表）应随组件搬走");
  assert.match(detail, /拆解这条 Trace/, "拆解入口应随组件搬走");
  assert.match(detail, /返回列表/, "面包屑返回按钮应随组件搬走");
  const main = readFileSync(mainUrl, "utf8");
  const mainLines = main.split("\n").length;
  assert.ok(mainLines < 800, `主件行数 ${mainLines} 应 <800`);
  assert.ok(!main.includes("会话中的运行"), "主件不应再含运行列表 JSX");
  assert.ok(!main.includes("拆解这条 Trace"), "主件不应再含拆解入口 JSX");
  assert.ok(!main.includes("返回列表"), "主件不应再含详情面包屑 JSX");
  assert.match(main, /from ["']\.\/SessionCasesDetail["']/, "主件应从 ./SessionCasesDetail 导入");
  assert.match(main, /<SessionCasesDetail/, "主件应以 <SessionCasesDetail 接线");
});

test("冗余删除（用户批准的行为变化）：右键菜单与示例 Session ID 菜单不再存在", () => {
  const main = readFileSync(mainUrl, "utf8");
  assert.ok(!main.includes("rowMenu"), "主件不应再含右键菜单状态");
  assert.ok(!main.includes("sessionIdMenuOpen"), "主件不应再含示例菜单状态");
  assert.ok(!main.includes("在新窗口打开"), "主件不应再含自制右键菜单项");
  assert.ok(!main.includes("rowHref"), "主件不应再含仅服务于右键菜单的 rowHref");
  const format = readFileSync(formatUrl, "utf8");
  assert.ok(!format.includes("DEMO_SESSION_IDS"), "标签表不应再含示例 Session ID 表");
});
