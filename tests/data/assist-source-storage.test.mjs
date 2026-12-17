import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
import { prepareSourceBundle,bindSourcePrompt,resolveSourceReferences } from "@agent-optimize/shared/assist-sources.mjs";
const server=await createServer({root:new URL("../../apps/web/",import.meta.url).pathname.replace(/^\/([A-Z]:)/i,"$1"),configFile:false,server:{middlewareMode:true,hmr:false},appType:"custom"});
try {
  const {validateCitationContext,saveCitationSnapshot,parseCitationBundle}=await server.ssrLoadModule("/src/domain/assist-source-storage.ts");
  const bundle=prepareSourceBundle({nodeId:"D2",context:{traceId:"t1"},materials:{tools:[{label:"save",text:"只能打开，不能保存。"}]}});
  bindSourcePrompt({system:"",user:JSON.stringify(bundle.materials)},bundle);
  const context=resolveSourceReferences({decision:"no",references:[{sourceId:bundle.sources[0].sourceId,quote:"不能保存"}]},bundle);
  test("导入重验引用，不能信任文件里自报的 ready 状态",()=>{
    assert.equal(validateCitationContext(context).state,"ready");
    const altered=structuredClone(context); altered.sources[0].text="可以保存";
    assert.equal(validateCitationContext(altered).state,"needs_review");
    assert.throws(()=>parseCitationBundle({version:1,kind:"assist-citation-bundle",traceId:"other",contexts:[context],records:{}},"t1"),/Trace/);
  });
  test("IndexedDB 不可用时报告保存失败，不伪装保存成功", async()=>{
    await assert.rejects(saveCitationSnapshot(context,null),/存储|IndexedDB/);
  });
  test("引用包拒绝残缺索引，清除未约定字段，防止正文混入调查索引",()=>{
    assert.throws(()=>parseCitationBundle({version:1,kind:"assist-citation-bundle",traceId:"t1",contexts:[],records:{bad:{nodeId:"D2",locationKey:"step1",savedAt:new Date().toISOString(),acceptedBy:"manual",context:{snapshotId:"fake"}}}},"t1"),/索引|记录/);
    const extended=structuredClone(context);extended.raw="不应进入本地调查的原始输出";extended.sources[0].extraBody="未约定大字段";
    const clean=validateCitationContext(extended);
    assert.equal("raw" in clean,false);
    assert.equal("extraBody" in clean.sources[0],false);
  });
} finally {await server.close();}
