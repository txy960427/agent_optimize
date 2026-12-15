import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";

// 等级 4 · 文件 2：对象地图 ObjectMapCore.tsx 拆 3 件（数据表 / 图组件 / 章节视图）。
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
const mod = await server.ssrLoadModule("/src/pages/guide/ObjectMap");
await server.close();

const guideUrl = new URL("../../apps/web/src/pages/guide/", import.meta.url);
const oldUrl = new URL("./ObjectMapCore.tsx", guideUrl);
const dataUrl = new URL("./object-map-data.ts", guideUrl);
const diagramUrl = new URL("./ObjectMapDiagram.tsx", guideUrl);
const sectionUrl = new URL("./ObjectMapSection.tsx", guideUrl);
const facadeUrl = new URL("./ObjectMap.tsx", guideUrl);

test("导出不变量：门面仍导出 ObjectMap 与 MapSection 两个组件（拆分前后都必须成立）", () => {
  assert.equal(typeof mod.ObjectMap, "function", "ObjectMap 必须是组件函数");
  assert.equal(typeof mod.MapSection, "function", "MapSection 必须是组件函数");
});

test("拆分结构：ObjectMapCore 拆为数据 / 图 / 章节三件，旧文件删除，产物全部 <800 行", () => {
  assert.equal(existsSync(oldUrl), false, "旧 ObjectMapCore.tsx 必须删除");
  const products = [
    [dataUrl, "object-map-data.ts"],
    [diagramUrl, "ObjectMapDiagram.tsx"],
    [sectionUrl, "ObjectMapSection.tsx"],
  ];
  for (const [url, name] of products) {
    assert.equal(existsSync(url), true, `${name} 必须存在`);
    const lineCount = readFileSync(url, "utf8").split("\n").length;
    assert.ok(lineCount < 800, `${name} 行数 ${lineCount} 应 <800`);
  }
  const dataText = readFileSync(dataUrl, "utf8");
  for (const decl of ["icons", "supportRelations", "stages", "specs"]) {
    assert.match(
      dataText,
      new RegExp(`export const ${decl}\\b`),
      `object-map-data.ts 应导出 ${decl}`,
    );
  }
  assert.match(dataText, /export function toneOf\b/, "object-map-data.ts 应导出 toneOf");
  const diagramText = readFileSync(diagramUrl, "utf8");
  assert.match(diagramText, /export function ObjectMap\b/, "ObjectMapDiagram.tsx 应导出 ObjectMap");
  for (const decl of ["ObjectNode", "GroupNode", "SystemBoundary", "SignalEdge", "nodeTypes", "edgeTypes"]) {
    assert.match(
      diagramText,
      new RegExp(`(?:function|const) ${decl}\\b`),
      `ObjectMapDiagram.tsx 应包含 ${decl}`,
    );
  }
  const sectionText = readFileSync(sectionUrl, "utf8");
  assert.match(sectionText, /export function MapSection\b/, "ObjectMapSection.tsx 应导出 MapSection");
  const facadeText = readFileSync(facadeUrl, "utf8");
  assert.match(facadeText, /from ["']\.\/ObjectMapDiagram["']/, "门面应从 ObjectMapDiagram 转发");
  assert.match(facadeText, /from ["']\.\/ObjectMapSection["']/, "门面应从 ObjectMapSection 转发");
});

test("引用方零改动：OutlineOverview 仍从门面导入，无人引用旧 ObjectMapCore", () => {
  const outlineText = readFileSync(new URL("./OutlineOverview.tsx", guideUrl), "utf8");
  assert.match(
    outlineText,
    /from ["']\.\/ObjectMap["']/,
    "OutlineOverview.tsx 应仍从 ./ObjectMap 门面导入",
  );
  const srcRoot = new URL("../../apps/web/src/", import.meta.url);
  const walk = (url) =>
    readdirSync(url, { withFileTypes: true }).flatMap((entry) => {
      const child = new URL(`./${entry.name}/`, url);
      return entry.isDirectory() ? walk(child) : [new URL(`./${entry.name}`, url)];
    });
  for (const fileUrl of walk(srcRoot)) {
    const text = readFileSync(fileUrl, "utf8");
    assert.ok(
      !text.includes("ObjectMapCore"),
      `${fileUrl.pathname} 不应引用旧 ObjectMapCore`,
    );
  }
});
