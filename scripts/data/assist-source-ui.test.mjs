import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
import { prepareSourceBundle, bindSourcePrompt, resolveSourceReferences } from "@agent-optimize/shared/assist-sources.mjs";

// 组件经 vite SSR 通道加载，react/react-dom 也从同一通道取，避免出现两份 React 导致 hook 报错。
const server = await createServer({
  root: new URL("../../apps/web/", import.meta.url).pathname.replace(/^\/([A-Z]:)/i, "$1"),
  configFile: false,
  server: { middlewareMode: true, hmr: false },
  appType: "custom",
  plugins: [{
    name: "test-ssr-render",
    resolveId(id) { if (id === "virtual:ssr-render") return id; },
    load(id) {
      if (id === "virtual:ssr-render") {
        return 'export { renderToStaticMarkup } from "react-dom/server"; export { createElement } from "react";';
      }
    },
  }],
});
const { createElement, renderToStaticMarkup } = await server.ssrLoadModule("virtual:ssr-render");
try {
  const { AssistReferences } = await server.ssrLoadModule("/src/components/AssistReferences.tsx");
  const { locateCitationSource } = await server.ssrLoadModule("/src/domain/assist-source-location.ts");
  test("真实来源路径定位原记录字段，指纹变化时不拿新材料替代", () => {
    const trace={id:"t1",source:{fingerprint:"original"},observations:[{id:"obs1",input:[{description:"原始工具说明"}]}]};
    const source={origin:{traceId:"t1",path:"observation:obs1.input[0]"},sourceFingerprint:"original"};
    assert.deepEqual(locateCitationSource(source,trace).value,{description:"原始工具说明"});
    assert.equal(locateCitationSource({...source,sourceFingerprint:"changed"},trace),null);
    assert.equal(locateCitationSource({...source,origin:{path:"tools.0"}},trace),null);
  });
  test("引用组件以表格展示摘录、核对与材料", () => {
    const bundle=prepareSourceBundle({nodeId:"D2",materials:{tools:[{label:"open_config",text:'只打开配置，不保存。<script>alert(1)</script>'}]}});
    bindSourcePrompt({system:"",user:JSON.stringify(bundle.materials)},bundle);
    const source=bundle.sources[0];
    const context=resolveSourceReferences({decision:"no",references:[{sourceId:source.sourceId,quote:"不保存"}]},bundle);
    const html=renderToStaticMarkup(createElement(AssistReferences,{context}));
    assert.match(html,/不保存/);
    assert.match(html,/citation-ref-table/);
    assert.match(html,/原文匹配/);
    assert.match(html,/能力说明/);
    assert.doesNotMatch(html,/>查看</);
    assert.doesNotMatch(html,/<script>/);
  });
  test("无效引用显示待核实，不能宣称已写入或已保存", () => {
    const context={version:1,requestId:"r",snapshotId:"s",state:"needs_review",mode:"short_quote",sources:[],groups:[{state:"needs_review"}],resolutions:[{sourceId:"forged",quote:"错误片段",status:"invalid_source",ranges:[]}]};
    const html=renderToStaticMarkup(createElement(AssistReferences,{context}));
    assert.match(html,/待核实|来源无效/);
    assert.doesNotMatch(html,/已写入|已保存/);
  });
} finally {await server.close();}
