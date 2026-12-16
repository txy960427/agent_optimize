import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

// 等级 4 · 阶段 2 文件 3：级联台分家——材料构造族 → domain/cascade-materials.ts，
// 步骤详情视图 → pages/work/CascadeStepDetailView.tsx，主件保留 LlmCascadeDesk。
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
const mod = await server.ssrLoadModule("/src/pages/work/LlmCascadeDesk");
await server.close();

const domainUrl = new URL("../../apps/web/src/domain/", import.meta.url);
const workUrl = new URL("../../apps/web/src/pages/work/", import.meta.url);
const materialsUrl = new URL("./cascade-materials.ts", domainUrl);
const viewUrl = new URL("./CascadeStepDetailView.tsx", workUrl);
const mainUrl = new URL("./LlmCascadeDesk.tsx", workUrl);

test("导出不变量：LlmCascadeDesk 仍是主文件唯一导出（拆分前后都必须成立）", () => {
  assert.equal(typeof mod.LlmCascadeDesk, "function", "LlmCascadeDesk 必须是组件函数");
});

test("拆分结构：材料族入 domain、详情视图独立、主件 <1200 且不再定义族成员", () => {
  for (const [url, name, limit] of [
    [materialsUrl, "cascade-materials.ts", 800],
    [viewUrl, "CascadeStepDetailView.tsx", 800],
    [mainUrl, "LlmCascadeDesk.tsx", 1200],
  ]) {
    assert.equal(existsSync(url), true, `${name} 必须存在`);
    const lineCount = readFileSync(url, "utf8").split("\n").length;
    assert.ok(lineCount < limit, `${name} 行数 ${lineCount} 应 <${limit}`);
  }
  const materials = readFileSync(materialsUrl, "utf8");
  for (const decl of ["buildNodeMaterials", "asEvidenceList", "asCheckList"]) {
    assert.match(materials, new RegExp(`export function ${decl}[( ]`), `cascade-materials.ts 应导出 ${decl}`);
  }
  for (const decl of ["decisionLabels", "partLabels"]) {
    assert.match(materials, new RegExp(`export const ${decl}[ :]`), `cascade-materials.ts 应导出 ${decl}（const 标签表）`);
  }
  assert.match(materials, /export type DetailMaterialBlock[ =]/, "cascade-materials.ts 应导出 DetailMaterialBlock 类型");
  const view = readFileSync(viewUrl, "utf8");
  assert.match(view, /export function CascadeStepDetailView[( ]/, "CascadeStepDetailView.tsx 应导出 CascadeStepDetailView");
  const main = readFileSync(mainUrl, "utf8");
  assert.match(main, /export function LlmCascadeDesk[( ]/, "主件应保留 LlmCascadeDesk");
  for (const decl of ["buildNodeMaterials", "CascadeStepDetailView", "stepBackgroundBlock", "asEvidenceList", "asCheckList", "evidenceItemToMaterial"]) {
    assert.ok(!new RegExp(`function ${decl}[( ]`).test(main), `主件不应再定义 ${decl}`);
  }
  for (const decl of ["decisionLabels", "partLabels", "checkLabelsByNode"]) {
    assert.ok(!new RegExp(`const ${decl}[ :]`).test(main), `主件不应再定义标签表 ${decl}`);
  }
  for (const decl of ["DetailEvidence", "DetailCheck", "DetailMaterialItem", "DetailMaterialBlock", "CascadeDetailTab"]) {
    assert.ok(!new RegExp(`type ${decl}[ =]`).test(main), `主件不应再定义类型 ${decl}`);
  }
  assert.match(main, /from ["']\.\.\/\.\.\/domain\/cascade-materials["']/, "主件应从 domain/cascade-materials 导入");
  assert.match(main, /from ["']\.\/CascadeStepDetailView["']/, "主件应从 CascadeStepDetailView 导入");
});

test("引用方零改动：PracticeDecision 导入不变", () => {
  const text = readFileSync(new URL("./PracticeDecision.tsx", workUrl), "utf8");
  assert.match(
    text,
    /import \{ LlmCascadeDesk \} from ["']\.\/LlmCascadeDesk["']/,
    "PracticeDecision.tsx 导入应保持不变",
  );
});
