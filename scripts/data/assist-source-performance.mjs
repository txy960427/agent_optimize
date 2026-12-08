import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import {performance} from "node:perf_hooks";
import {prepareSourceBundle,bindSourcePrompt,resolveSourceReferences} from "@agent-optimize/shared/assist-sources.mjs";
import {buildEnvironmentPrompt} from "@agent-optimize/shared/assist-environment.mjs";

const items=Array.from({length:1000},(_,i)=>({name:`记录${i}`,text:`原始观测标记_${i}：`+"执行条件可用，无异常拦截。".repeat(6)}));
const materials={items,empty:false};
const report={kind:"local-source-processing",node:process.version,platform:process.platform,cpu:os.cpus()[0]?.model,records:1000,materialCharacters:items.reduce((n,item)=>n+item.text.length,0),samples:30,modes:{},liveModelLatency:"not_measured_no_live_model_configured"};
const stats=list=>{const sorted=[...list].sort((a,b)=>a-b);return {p50Ms:sorted[Math.floor(sorted.length*.5)],p95Ms:sorted[Math.ceil(sorted.length*.95)-1]};};
for(const mode of ["off","short_quote","source_only"]){
  const preparation=[],validation=[];let inputCharacters=0;
  for(let i=0;i<35;i++){
    const started=performance.now();
    const bundle=prepareSourceBundle({nodeId:"E1",mode,materials,issueBrief:"检查本步运行条件"});
    const prompt=bindSourcePrompt(buildEnvironmentPrompt({materials:bundle.materials,issueBrief:bundle.issueBrief}),bundle);
    const prepared=performance.now();
    const refs=bundle.sources.slice(0,3).map(source=>({sourceId:source.sourceId,quote:mode==="source_only"?null:items[Number(source.origin.path.split(".").at(-1))]?.text.slice(0,30)||null}));
    resolveSourceReferences({version:3,decision:"yes",references:refs},bundle);
    const finished=performance.now();
    for(const marker of ["原始观测标记_0：","原始观测标记_999："]){assert.equal(prompt.user.split(marker).length-1,1,"不重复附加材料正文");}
    inputCharacters=prompt.system.length+prompt.user.length;
    if(i>=5){preparation.push(prepared-started);validation.push(finished-prepared);}
  }
  report.modes[mode]={preparation:stats(preparation),validation:stats(validation),inputCharacters};
  assert.ok(report.modes[mode].validation.p95Ms<100,`${mode} 引用校验超出 100 ms 目标`);
}
await fs.mkdir(new URL("../../apps/web/test-results/assist-sources/",import.meta.url),{recursive:true});
await fs.writeFile(new URL("../../apps/web/test-results/assist-sources/performance.json",import.meta.url),JSON.stringify(report,null,2));
console.log(JSON.stringify(report,null,2));
