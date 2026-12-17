import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "../../apps/web/node_modules/@playwright/test/index.mjs";
import { createServer } from "../../apps/web/node_modules/vite/dist/node/index.js";
import { judgeDecisionInput } from "../../services/api/assist-locate.mjs";
import { loadConfig } from "../../services/api/config.mjs";

const root=process.env.ASSIST_TEST_BASE_URL || "http://127.0.0.1:4182";
const out=new URL("../../apps/web/test-results/assist-sources/",import.meta.url);
await fs.mkdir(out,{recursive:true});
const report={baseUrl:root,mode:"mock",checks:[],errors:[],diagnostics:[]};
const loader=await createServer({root:fileURLToPath(new URL("../../apps/web/",import.meta.url)),cacheDir:fileURLToPath(new URL("loader-cache/",out)),configFile:false,server:{middlewareMode:true,hmr:false},appType:"custom"});
const {newInvestigation}=await loader.ssrLoadModule("/src/domain/data.ts");
const {stepsFor}=await loader.ssrLoadModule("/src/domain/practice.ts");
await loader.close();
const traceId="cd5c0f884399faff1f8d73bad9b6b95f";
const response=await fetch(`${root}/api/local-data/traces/${traceId}?source=export`);
assert.equal(response.ok,true,"服务实际可读导出 Trace");
const trace=await response.json();
const config=loadConfig({DATA_SOURCE:"export",ASSIST_LLM_MODE:"mock",ASSIST_LLM_MODEL:"ui-test"});
const browser=await chromium.launch({channel:"msedge",headless:true});
let activePage;

async function open(nodeId,{invalid=false,quote=false,cascade=false,stage=2,viewport={width:1440,height:960}}={}){
  const context=await browser.newContext({viewport,reducedMotion:"reduce",acceptDownloads:true});
  const page=await context.newPage(); activePage=page;
  page.on("pageerror",error=>report.errors.push(error.message));
  page.on("console",message=>{if(message.type()==="error")report.diagnostics.push(message.text());});
  page.on("requestfailed",request=>report.diagnostics.push({url:request.url(),failure:request.failure()}));
  page.on("response",response=>{if(response.status()>=400)report.diagnostics.push({url:response.url(),status:response.status()});});
  const inv=newInvestigation(trace.id,[],"","应打开配置并保存结果");
  inv.id=`inv-source-${nodeId}`;inv.stage=stage;inv.sourceFingerprint=trace.source.fingerprint;inv.sourceVersion=trace.source.version;
  const step=stepsFor(trace,inv)[0];inv.modelObservationId=step?.model?.id;
  const before={D1:{},H1:{},H2:{H1:"yes"},H3:{H1:"yes",H2:"yes"},H4:{H1:"yes",H2:"yes",H3:"yes"},E1:{},D2:{E1:"yes"}};
  if(nodeId!=="D1"){
    inv.gateAnswer=["D2","E1"].includes(nodeId)?"yes":"no";
    inv.verdicts=inv.gateAnswer==="yes"?{complete:"yes",precise:"yes",consistent:"yes"}:{complete:"no",precise:"yes",consistent:"yes"};
    inv.answers=before[nodeId];
  }
  inv.practice={pane:"judge",scope:"step",stepChecks:{},timeline:{},reviewMode:cascade?"llm":"manual",rootSubmitted:nodeId!=="D1",drafts:{},draftNotes:{}};
  await context.addInitScript(({inv})=>{
    window.__AGENT_TUNING_SEED_INVESTIGATIONS__=[inv];
    localStorage.setItem("agent-tuning-data-source","export");
    localStorage.removeItem("agent-tuning-assist-results-v1");
  },{inv});
  if(invalid || quote) await page.route("**/api/assist/judge-decision?*",async route=>{
    const body=route.request().postDataJSON();
    const result=await judgeDecisionInput({...body,config,chat:async(_config,prompt)=>{
      const catalog=JSON.parse(prompt.user.split("- 目录：\n").at(-1));
      const source=catalog.find(item=>item.sourceId && item.text);
      assert.ok(source,"实际工具说明有来源编号");
      const quoteText=source.text.slice(0,28);
      return {mock:false,text:JSON.stringify({version:3,decision:"no",reason:"测试：核对工具说明后形成模型候选",selectionFault:null,askUser:null,references:[{sourceId:invalid?"forged-source":source.sourceId,quote:quoteText}]})};
    }});
    await route.fulfill({contentType:"application/json",body:JSON.stringify({ok:true,result:result.value,raw:result.raw,mode:"mock",model:"ui-test",citationContext:result.citationContext})});
  });
  await page.goto(`${root}/#/work/${inv.id}`);
  await expect(page.locator(stage<2?".tw":cascade?".pt-cascade":".pt-decision")).toBeVisible({timeout:30000});
  return {page,context,inv};
}
async function runSingle(page){
  const next=page.waitForResponse(response=>response.url().includes("/api/assist/judge-") && response.request().method()==="POST");
  await page.getByRole("button",{name:/^AI辅助判断/}).first().click();
  return (await next).json();
}
async function screenshot(page,name){await page.screenshot({path:fileURLToPath(new URL(`${name}.png`,out)),fullPage:true});}
try {
  const lateOnly=process.argv.includes("--late-only");
  const layoutOnly=process.argv.includes("--layout-only");
  if(!lateOnly && !layoutOnly){
  const expectedState={D1:"ready",H1:"ready",H2:"pending",H3:"ready",H4:"ready",E1:"ready",D2:"ready"};
  for(const nodeId of ["D1","H1","H2","H3","H4","E1","D2"]){
    const test=await open(nodeId);const data=await runSingle(test.page);
    assert.equal(data.ok,true,nodeId);
    assert.equal(data.citationContext.state,expectedState[nodeId],nodeId);
    await test.page.locator(".pt-assist-evidence-link").first().click();
    await expect(test.page.locator(".pt-locate-evidence")).toBeVisible();
    await expect(test.page.locator(".citation-ref-table tbody tr").first()).toBeVisible();
    if(expectedState[nodeId]==="ready"){
      await expect.poll(()=>test.page.evaluate(()=>Object.values(window.__AGENT_TUNING_INVESTIGATIONS__?.[0]?.assistCitations || {}).map(r=>r.persistence))).toContain("saved");
    }else{
      assert.equal(await test.page.evaluate(()=>Object.keys(window.__AGENT_TUNING_INVESTIGATIONS__?.[0]?.assistCitations || {}).length),0,`${nodeId} 未核实不写引用记录`);
    }
    if(nodeId==="D1") await screenshot(test.page,"single-input");
    report.checks.push({name:`single-${nodeId}`,passed:true,state:data.citationContext.state});
    await test.context.close();
  }

  const full=await open("D2",{quote:true});await runSingle(full.page);
  await full.page.locator(".pt-assist-evidence-link").first().click();
  await expect(full.page.locator(".citation-ref-table tbody tr").first()).toBeVisible();
  await expect(full.page.locator(".citation-ref-excerpt").first()).not.toBeEmpty();
  await expect(full.page.locator(".citation-ref-badge").first()).toContainText("原文匹配");
  await full.page.getByRole("button",{name:"定位原材料",exact:true}).first().click();
  await expect(full.page.locator(".assist-source-original")).toBeVisible();
  await expect(full.page.locator(".assist-source-original")).toContainText("get_workspace_status");
  await screenshot(full.page,"original-source-location");
  await full.page.keyboard.press("Escape");
  await expect.poll(()=>full.page.evaluate(()=>Object.values(window.__AGENT_TUNING_INVESTIGATIONS__?.[0]?.assistCitations || {}).map(r=>r.persistence))).toContain("saved");
  const indices=await full.page.evaluate(()=>window.__AGENT_TUNING_INVESTIGATIONS__?.[0]?.assistCitations || {});
  assert.ok(Object.values(indices).every(record=>record.context.sources.every(source=>!("text" in source))));
  await full.page.keyboard.press("Escape");
  await full.page.getByRole("button",{name:"提交这一节点",exact:true}).click();
  await expect(full.page.getByRole("dialog")).toBeVisible();
  await full.page.locator(".pt-settle-archive > summary").click();
  await full.page.locator(".assist-archive-record > summary").first().click();
  await expect(full.page.locator(".assist-archive-record .assist-references")).toContainText("来源已定位");
  await screenshot(full.page,"saved-references");
  const downloadPromise=full.page.waitForEvent("download");
  await full.page.getByRole("button",{name:"导出完整依据（含材料）",exact:true}).click();
  const download=await downloadPromise;const path=fileURLToPath(new URL("sources-full.json",out));await download.saveAs(path);
  const bundle=JSON.parse(await fs.readFile(path,"utf8"));
  assert.ok(bundle.contexts.length>0);assert.ok(bundle.contexts[0].sources[0].text);
  const snapshotId=await full.page.evaluate(()=>Object.values(window.__AGENT_TUNING_INVESTIGATIONS__?.[0]?.assistCitations || {})[0]?.context.snapshotId);
  await full.page.evaluate(async(id)=>{
    const module=await import("/src/domain/assist-source-storage.ts");
    await module.loadCitationSnapshot(id);
    await new Promise((resolve,reject)=>{const req=indexedDB.open("agent-assist-source-snapshots",1);req.onsuccess=()=>{const tx=req.result.transaction(["bodies","snapshots"],"readwrite");tx.objectStore("bodies").clear();tx.objectStore("snapshots").clear();tx.oncomplete=()=>{req.result.close();resolve();};tx.onerror=()=>reject(tx.error);};req.onerror=()=>reject(req.error);});
  },snapshotId);
  await full.page.locator('input[type="file"]').setInputFiles(path);
  await expect.poll(()=>full.page.evaluate(async(id)=>{try{const mod=await import("/src/domain/assist-source-storage.ts");return (await mod.loadCitationSnapshot(id)).state;}catch{return "missing";}},bundle.contexts[0].snapshotId)).toBe("ready");
  report.checks.push({name:"quote-highlight-refresh-full-export-import",passed:true});await full.context.close();

  const stepLocate=await open("D1",{stage:0});
  await stepLocate.page.getByRole("button",{name:"AI辅助定位步骤",exact:true}).click();
  const stepIssue=stepLocate.page.getByRole("dialog");
  await stepIssue.getByRole("textbox",{name:/问题与预期/}).fill("希望打开 Viewer，而不是只查询工作区");
  await stepIssue.getByRole("button",{name:"开始定位",exact:true}).click();
  await expect(stepLocate.page.getByRole("link",{name:"查看AI定位证据",exact:true})).toBeVisible({timeout:30000});
  await stepLocate.page.getByRole("link",{name:"查看AI定位证据",exact:true}).click();
  await expect(stepLocate.page.getByRole("tab",{name:/定位依据/})).toBeVisible();
  await expect(stepLocate.page.locator(".citation-ref-table tbody tr").first()).toBeVisible();
  await screenshot(stepLocate.page,"step-locate");
  report.checks.push({name:"step-locator-candidate-source-and-expanded-summary",passed:true});
  await stepLocate.context.close();

  const sessionContext=await browser.newContext({viewport:{width:1440,height:960},reducedMotion:"reduce"});
  const sessionPage=await sessionContext.newPage();activePage=sessionPage;
  await sessionContext.addInitScript(()=>localStorage.setItem("agent-tuning-data-source","export"));
  await sessionPage.goto(`${root}/#/cases?session=${encodeURIComponent(trace.sessionId)}&trace=${trace.id}`);
  await sessionPage.getByRole("button",{name:"AI辅助定位Trace",exact:true}).click();
  const sessionIssue=sessionPage.getByRole("dialog");
  await sessionIssue.getByRole("textbox",{name:/问题与预期/}).fill("希望打开正在扫描患者的 Viewer");
  await sessionIssue.getByRole("button",{name:"开始定位",exact:true}).click();
  await expect(sessionPage.getByRole("button",{name:"查看AI定位证据",exact:true})).toBeVisible({timeout:30000});
  await sessionPage.getByRole("button",{name:"查看AI定位证据",exact:true}).click();
  await expect(sessionPage.getByRole("tab",{name:/定位依据/})).toBeVisible();
  await expect(sessionPage.locator(".citation-ref-table tbody tr").first()).toBeVisible();
  await screenshot(sessionPage,"session-locate");
  report.checks.push({name:"session-locator-candidate-sources",passed:true});await sessionContext.close();

  const invalid=await open("D2",{invalid:true});const failed=await runSingle(invalid.page);
  assert.equal(failed.citationContext.state,"needs_review");
  await expect(invalid.page.locator(".pt-gate-assist-verdict")).toContainText("请先核对依据");
  await invalid.page.locator(".pt-assist-evidence-link").first().click();
  await expect(invalid.page.locator(".citation-ref-badge.is-bad").first()).toContainText("来源无效");
  await invalid.page.keyboard.press("Escape");
  assert.equal(await invalid.page.locator('input[type="radio"]:checked').count(),0);
  const beforeManual=await invalid.page.evaluate(()=>window.__AGENT_TUNING_INVESTIGATIONS__?.[0]?.assistCitations);assert.equal(beforeManual,undefined);
  await invalid.page.getByRole("button",{name:"人工核对后采用",exact:true}).click();
  await expect.poll(()=>invalid.page.evaluate(()=>Object.values(window.__AGENT_TUNING_INVESTIGATIONS__?.[0]?.assistCitations || {}).map(r=>r.acceptedBy))).toContain("manual");
  await screenshot(invalid.page,"invalid-source-manual-fallback");report.checks.push({name:"invalid-source-blocks-auto-manual-available",passed:true});await invalid.context.close();

  }
  if(!layoutOnly){
  const late=await open("D2");
  let seen;
  const intercepted=new Promise(resolve=>{seen=resolve;});
  let release;
  const delayed=new Promise(resolve=>{release=resolve;setTimeout(resolve,10000);});
  await late.page.route("**/api/assist/judge-decision?*",async route=>{
    const response=await route.fetch();const data=await response.json();seen();
    await delayed;
    try{await route.fulfill({contentType:"application/json",body:JSON.stringify(data)});}catch{/* The old request is expected to be aborted on navigation. */}
  });
  await late.page.getByRole("button",{name:/^AI辅助判断/}).first().click();await intercepted;
  await late.page.getByRole("button",{name:"运行拆解与定位",exact:true}).click();
  await expect(late.page.locator(".tw")).toBeVisible();
  release();
  await new Promise(resolve=>setTimeout(resolve,1500));
  assert.equal(await late.page.evaluate(()=>Object.keys(window.__AGENT_TUNING_INVESTIGATIONS__?.[0]?.assistCitations || {}).length),0);
  report.checks.push({name:"late-response-does-not-write-after-location-change",passed:true});await late.context.close();
  }

  if(!lateOnly){
  const cascade=await open("D1",{cascade:true});
  for(const width of [1440,1024,960,900,760,390]){
    await cascade.page.setViewportSize({width,height:960});
    const map=cascade.page.locator('.pt-cascade-map');
    await expect(map).toBeVisible();
    await expect.poll(async()=>(await map.boundingBox())?.height || 0,{message:`${width}px 窗口下，默认路线图必须有足够可见高度`}).toBeGreaterThanOrEqual(280);
    await expect(cascade.page.locator('.pt-cascade-map .react-flow__node')).toHaveCount(17);
    await expect.poll(async()=>{
      const result=await map.evaluate(element=>{
      const frame=element.getBoundingClientRect();
      const clipped=[...element.querySelectorAll('.react-flow__node')].filter(node=>{
        const rect=node.getBoundingClientRect();
        return !(rect.left>=frame.left-2 && rect.right<=frame.right+2 && rect.top>=frame.top-2 && rect.bottom<=frame.bottom+2);
      });
      return {ok:!clipped.length,frame:frame.toJSON(),canvas:element.querySelector('.decision-canvas')?.getBoundingClientRect().toJSON(),clipped:clipped.map(node=>({id:node.dataset.id,rect:node.getBoundingClientRect().toJSON()}))};
      });
      report.lastLayout={width,...result};return result.ok;
    },{message:`${width}px 下完整路线图所有节点都应在画布内`}).toBe(true);
    assert.equal(await cascade.page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,`${width}px 下级联区域没有横向溢出`);
    if(width===900) await screenshot(cascade.page,'cascade-idle-900');
  }
  report.checks.push({name:'cascade-default-map-six-responsive-widths',passed:true});
  await cascade.page.setViewportSize({width:1440,height:960});
  await cascade.page.getByRole("button",{name:/开始.*排查|开始级联|开始诊断/}).first().click();
  await expect(cascade.page.locator(".pt-cascade-decision-row")).toHaveCount(2,{timeout:30000});
  await cascade.page.getByRole("button",{name:"查看AI核对证据",exact:true}).first().click();
  await expect(cascade.page.getByRole("dialog").locator(".assist-references")).toContainText("来源已定位");
  await screenshot(cascade.page,"cascade-detail");report.checks.push({name:"cascade-references-and-missing-environment-pause",passed:true});await cascade.context.close();

  if(!layoutOnly){
  const mobile=await open("D2",{quote:true,viewport:{width:390,height:844}});await runSingle(mobile.page);
  await mobile.page.locator(".pt-assist-evidence-link").first().click();
  await expect(mobile.page.locator(".citation-ref-table").first()).toBeVisible();
  assert.equal(await mobile.page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,"手机宽度没有横向溢出");
  await screenshot(mobile.page,"mobile-references");report.checks.push({name:"mobile-390-no-overflow",passed:true});await mobile.context.close();
  }
  }
  assert.deepEqual(report.errors,[]);
} catch(error){
  report.failure=String(error.stack || error);
  if(activePage && !activePage.isClosed()){report.body=(await activePage.locator("body").innerText()).slice(-7000);await screenshot(activePage,"failure");}
  throw error;
} finally {
  await fs.writeFile(new URL("report.json",out),JSON.stringify(report,null,2));
  await browser.close();
  console.log(JSON.stringify({passed:report.checks.length,errors:report.errors,failure:report.failure,report:fileURLToPath(new URL("report.json",out))},null,2));
}
