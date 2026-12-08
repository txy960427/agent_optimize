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
  console.log(JSON.stringify({snapshotImmutable:true,refreshReadable:true}));
  await fs.writeFile(new URL("../../apps/web/test-results/assist-sources/storage-report.json",import.meta.url),JSON.stringify(result,null,2));
}finally{await browser.close();}
