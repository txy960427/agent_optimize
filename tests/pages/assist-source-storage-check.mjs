import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {chromium} from "../../apps/web/node_modules/@playwright/test/index.mjs";
import {prepareSourceBundle,bindSourcePrompt,resolveSourceReferences} from "@agent-optimize/shared/assist-sources.mjs";
const root=process.env.ASSIST_TEST_BASE_URL || "http://127.0.0.1:4182";
const bundle=prepareSourceBundle({nodeId:"D2",materials:{tools:[{label:"open",text:"原文只能打开配置，不能保存。"}]}});
bindSourcePrompt({system:"",user:JSON.stringify(bundle.materials)},bundle);
const context=resolveSourceReferences({decision:"no",references:[{sourceId:bundle.sources[0].sourceId,quote:"只能打开配置"}]},bundle);
const browser=await chromium.launch({channel:"msedge",headless:true});
try{
  const page=await browser.newPage();await page.goto(root);
  const result=await page.evaluate(async context=>{
    const store=await import("/src/domain/assist-source-storage.ts");
    await store.saveCitationSnapshot(context);
    const altered=structuredClone(context);altered.resolutions[0].quote="不能保存";
    let conflict=false;
    try{await store.saveCitationSnapshot(altered);}catch{conflict=true;}
    const loaded=await store.loadCitationSnapshot(context.snapshotId);
    return {conflict,quote:loaded.resolutions[0].quote,text:loaded.sources[0].text};
  },context);
  assert.equal(result.conflict,true,"同一快照标识不能覆盖成不同引用");
  assert.equal(result.quote,"只能打开配置");
  // localStorage 配额耗尽时定位引用索引回退 IndexedDB，定位不因存档报错。
  const quotaPage=await browser.newPage();await quotaPage.goto(root);
  const quota=await quotaPage.evaluate(async context=>{
    let filled=false;
    const chunk="x".repeat(1024*1024);
    try{for(let i=0;i<20;i+=1) localStorage.setItem("__quota_fill__"+i,chunk);}catch{filled=true;}
    const proto=Storage.prototype;const originalSet=proto.setItem;
    proto.setItem=function(key,value){if(key==="agent-assist-locator-source-indices-v1") throw new DOMException("Setting the value of 'agent-assist-locator-source-indices-v1' exceeded the quota.","QuotaExceededError");return originalSet.call(this,key,value);};
    const store=await import("/src/domain/assist-source-storage.ts");
    let record;
    try{record=await store.archiveLocatorCitation("trace-quota","source=live&project=p5","locate-trace",context,"manual");}
    finally{proto.setItem=originalSet;}
    const read=await store.readLocatorCitationsAsync("trace-quota","source=live&project=p5");
    const local=store.readLocatorCitations("trace-quota","source=live&project=p5");
    return {filled,persistence:record.persistence,error:record.error||"",readKeys:Object.keys(read),localKeys:Object.keys(local)};
  },context);
  assert.equal(quota.filled,true,"需先占满 localStorage 以复现配额");
  assert.equal(quota.persistence,"saved");
  assert.equal(quota.error,"");
  assert.ok(quota.readKeys.length>=1,"配额回退后仍应读到引用索引");
  assert.equal(quota.localKeys.length,0);
  console.log(JSON.stringify({snapshotImmutable:true,refreshReadable:true,locatorQuotaFallback:true}));
  await fs.mkdir(new URL("../../apps/web/test-results/assist-sources/",import.meta.url),{recursive:true});
  await fs.writeFile(new URL("../../apps/web/test-results/assist-sources/storage-report.json",import.meta.url),JSON.stringify({...result,quota},null,2));
}finally{await browser.close();}
