import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { deriveSemanticTree } from './derive-semantic-tree.mjs';
import { parseSemanticTrace } from './trace-semantic/index.mjs';
import { fileURLToPath } from 'node:url';
import { contentText, messagesOf, roleOf, toolNamesOfTrace } from './message-text.mjs';
import { filterSummaries, paginate, groupSessions, autoMode, withoutTime } from './trace-queries.mjs';
export { contentText, messagesOf, roleOf };

export const defaultDataDirectory=fileURLToPath(new URL('../../data/',import.meta.url));
const hash=value=>createHash('sha256').update(value).digest('hex');
const str=value=>typeof value==='string'?value:JSON.stringify(value)??'';
function latest(value,role){const messages=messagesOf(value);for(let i=messages.length-1;i>=0;i--){const m=messages[i];if(roleOf(m)===role){const text=contentText(m.content??m.kwargs?.content??m.data?.content);if(text.trim())return text.trim();const calls=m.tool_calls??m.kwargs?.tool_calls;if(calls?.length)return '工具调用：'+calls.map(c=>c.name??c.function?.name??'未命名').join('、');}}return typeof value==='string'?value:'';}
function timestamp(o){return new Date(o.startTime??0).getTime()||0;}
export function mapTrace(trace){
 const observations=trace.observations??[];const byId=new Map(observations.map(o=>[o.id,o]));
 const ordered=[...observations].sort((a,b)=>timestamp(a)-timestamp(b)||String(a.id).localeCompare(String(b.id)));
 const anchors=ordered.filter(o=>o.type==='CHAIN'&&o.name==='model');
 const descendants=id=>{const found=[];for(const o of ordered){let current=o;const seen=new Set();while(current&&!seen.has(current.id)){seen.add(current.id);if(current.id===id){found.push(o);break;}current=byId.get(current.parentObservationId);}}return found;};
 const loops=anchors.map((o,index)=>({id:'mapped-loop:'+o.id,index:index+1,title:'模型决策 '+(index+1),summary:'以实际model节点及其子记录为边界；环节归类为待核对草稿。',anchorId:o.id,owner:byId.get(o.parentObservationId)?.name??'父记录未包含在导出中',startTime:o.startTime,endTime:o.endTime,modelIds:descendants(o.id).filter(r=>r.type==='GENERATION').map(r=>r.id),phaseRecords:{2:[],3:[],4:[],5:[]}}));
 const assigned=new Set();const requestIds=[];const deliveryIds=[];const containerIds=ordered.filter(o=>!o.parentObservationId).map(o=>o.id);
 function assign(records,target){for(const record of records)if(!assigned.has(record.id)&&!containerIds.includes(record.id)){assigned.add(record.id);target.push(record.id);}}
 loops.forEach((loop,index)=>assign(descendants(anchors[index].id),loop.phaseRecords[3]));
 for(const record of ordered){
  if(assigned.has(record.id)||containerIds.includes(record.id))continue;
  if(record.name?.endsWith('.before_agent')){assign(descendants(record.id),requestIds);continue;}
  if(record.name?.endsWith('.after_agent')){assign(descendants(record.id),deliveryIds);continue;}
  const siblings=anchors.map((anchor,index)=>({anchor,loop:loops[index]})).filter(x=>x.anchor.parentObservationId===record.parentObservationId);
  if(record.name?.endsWith('.before_model')){const next=siblings.find(x=>timestamp(x.anchor)>=timestamp(record));if(next)assign(descendants(record.id),next.loop.phaseRecords[2]);}
  else if(record.name?.endsWith('.after_model')||record.name==='tools'){
   const previous=siblings.filter(x=>timestamp(x.anchor)<=timestamp(record)).at(-1);
   if(previous)assign(descendants(record.id),previous.loop.phaseRecords[record.name==='tools'?4:3]);
  }
 }
 const unclassifiedIds=ordered.filter(o=>!assigned.has(o.id)&&!containerIds.includes(o.id)).map(o=>o.id);
 return {loops,requestIds,deliveryIds,containerIds,unclassifiedIds,version:'langgraph-export-mapping-v1',confirmed:false,warnings:[
  '循环来自实际model节点及其父子关系，编号用于阅读，不证明并行分支之间的因果关系。',
  'before_agent中的辅助模型调用归于接收/准备记录，不计入主Agent循环。',
  'after_model回调归于③模型处理；未单独记录的⑤不补造，可回查④输出与下一次②输入。',
  ...(loops.length?[]:['当前记录没有识别到主model节点，请使用原始树或人工补充映射。']),
  ...(unclassifiedIds.length?[`${unclassifiedIds.length}条记录暂未映射，保留在原始树中。`]:[]),
 ]};
}
export function createExportStore(dataDirectory=defaultDataDirectory){
 let cached;let pending;let signature='';
 async function load(){
  const names=(await fs.readdir(dataDirectory)).filter(n=>n.endsWith('.json')).sort((a,b)=>a==='traces.json'?-1:b==='traces.json'?1:a.localeCompare(b));
  if(!names.length)throw new Error('data目录中没有JSON导出文件。');
  const sources=await Promise.all(names.map(async name=>{const stat=await fs.stat(path.join(dataDirectory,name));return {name,bytes:stat.size,modifiedAt:stat.mtime.toISOString()};}));
  const nextSignature=hash(JSON.stringify(sources));
  if(cached&&signature===nextSignature)return cached;if(pending)return pending;
  pending=(async()=>{
   const records=new Map();const cases=[];const conflicts=[];
   for(const source of sources){
    const parsed=JSON.parse(await fs.readFile(path.join(dataDirectory,source.name),'utf8'));const traces=Array.isArray(parsed)?parsed:parsed.traces;
    if(!Array.isArray(traces))throw new Error(source.name+'不是可识别的Trace数组。');
    if(!Array.isArray(parsed)&&parsed.anomaly_id)cases.push({id:parsed.anomaly_id,file:source.name,summary:parsed.summary??'',traceIds:traces.map(t=>t.id),analysis:parsed.sop_conclusion??null});
    for(const [index,trace]of traces.entries()){
     if(!trace.id||!Array.isArray(trace.observations))throw new Error(source.name+'中存在缺少id或observations的Trace。');
     const serialized=JSON.stringify(trace);const fingerprint=hash(serialized);const previous=records.get(trace.id);
     if(previous){if(previous.fingerprint!==fingerprint)conflicts.push({id:trace.id,kept:previous.origins[0].file,alternative:source.name});previous.origins.push({file:source.name,index,fingerprint});continue;}
     records.set(trace.id,{raw:trace,fingerprint,origins:[{file:source.name,index,fingerprint}],mapping:mapTrace(trace)});
    }
   }
   const summaries=[...records.values()].map(entry=>{
    const t=entry.raw;const input=latest(t.input,'user');const output=latest(t.output,'assistant');const errors=t.observations.filter(o=>o.level==='ERROR').length;const warnings=t.observations.filter(o=>o.level==='WARNING').length;
    return {id:t.id,sessionId:t.sessionId??'',name:t.name??'',startTime:t.timestamp??t.observations[0]?.startTime??'',duration:Number.isFinite(t.latency)?t.latency:null,input,output,toolNames:toolNamesOfTrace(t),userId:t.userId??'',observationCount:t.observations.length,loopCount:entry.mapping.loops.length,generationCount:t.observations.filter(o=>o.type==='GENERATION').length,errorCount:errors,warningCount:warnings,caseIds:cases.filter(c=>c.traceIds.includes(t.id)).map(c=>c.id),sources:entry.origins.map(o=>o.file)};
   }).sort((a,b)=>b.startTime.localeCompare(a.startTime));
   const manifest={version:nextSignature,traceCount:records.size,sessionCount:new Set(summaries.map(t=>t.sessionId).filter(Boolean)).size,tracesWithoutSession:summaries.filter(t=>!t.sessionId).length,observationCount:[...records.values()].reduce((n,t)=>n+t.raw.observations.length,0),errorCount:summaries.reduce((n,t)=>n+t.errorCount,0),earliest:summaries.at(-1)?.startTime,latest:summaries[0]?.startTime,sources,conflicts,caseCount:cases.length,mode:'local-export'};
   cached={records,summaries,cases,manifest};signature=nextSignature;return cached;
  })();try{return await pending}finally{pending=undefined}
 }
 async function list(query,all=false){
  const store=await load();const scope=query.get('scope')??'summary';const hits=new Map();
  const items=filterSummaries(store.summaries,query,{rawOf:id=>store.records.get(id).raw,hits});
  const result=paginate(items,query,{hits,manifest:store.manifest,cases:store.cases.map(({analysis,...c})=>c),coverage:{scope:scope==='all'?'Trace与全部Observation的名称、输入、输出和状态信息':'Trace的名称、原始输入与原始输出',scanned:store.summaries.length,timezone:'Asia/Shanghai'}});
  if(all)result.items=items.map(t=>({...t,match:hits.get(t.id)}));
  return result;
 }
 async function sessions(query){
  const store=await load(),normalized=autoMode(query);
  const identity=['q','sid','user'].some(key=>(normalized.get(key)??'').trim());
  const effective=identity?withoutTime(normalized):normalized;
  const matches=await list(effective,true),hits=new Map(matches.items.map(t=>[t.id,t]));
  const page=groupSessions(store.summaries,effective,{hits,manifest:store.manifest,cases:matches.cases,coverage:matches.coverage});
  if(identity)page.coverage={...page.coverage,identityLookup:true};
  return page;
 }
 async function session(id){const store=await load(),traces=store.summaries.filter(t=>t.sessionId===id&&id).sort((a,b)=>a.startTime.localeCompare(b.startTime));return traces.length?{id,traces,coverage:'当前导出中的完整会话；不代表内网全部运行'}:null;}
 // 定位用会话：导出摘要构建时已带 toolNames（toolNamesOfTrace），直接复用 session 即可。
 async function sessionForLocate(id){return session(id);}
 async function detail(id,options={}) {
  const store=await load();const entry=store.records.get(id);if(!entry)return null;const t=entry.raw;const summary=store.summaries.find(x=>x.id===id);
  const wantV2=String(options?.semanticVersion??'')==='2'&&options?.traceSemanticMode==='v2';
  let semanticTree=null;let semanticModel;
  if(wantV2){semanticModel=parseSemanticTrace(t.observations,{traceId:id});}
  else{try{semanticTree=deriveSemanticTree(t.observations);}catch{semanticTree=null;}}
  return {...summary,rawInput:t.input,rawOutput:t.output,observations:t.observations,loops:entry.mapping.loops,requestId:entry.mapping.requestIds[0]??entry.mapping.containerIds[0]??'',deliveryId:entry.mapping.deliveryIds.at(-1)??entry.mapping.containerIds[0]??'',mapping:entry.mapping,semanticTree,...(wantV2?{semanticModel}:{}),source:{version:store.manifest.version,fingerprint:entry.fingerprint,origins:entry.origins,observationCount:t.observationCount??null,platform:'Langfuse JSON导出'},related:summary.sessionId?store.summaries.filter(x=>x.sessionId===summary.sessionId&&x.id!==id):[],caseReferences:store.cases.filter(c=>c.traceIds.includes(id))};
 }
 async function guideExample(){
  const store=await load();const c=store.cases.find(item=>item.file.includes('tool-arg-mismatch'));
  if(!c)return null;
  for(const id of c.traceIds){const entry=store.records.get(id);if(!entry)continue;
   for(const o of entry.raw.observations){const calls=o.type==='GENERATION'&&Array.isArray(o.output?.tool_calls)?o.output.tool_calls:[];
    const index=calls.findIndex(call=>call.name==='open_app'&&call.args?.appName!=null);if(index<0)continue;const call=calls[index];
    return {caseId:c.id,traceId:id,observationId:o.id,toolName:call.name,argumentKey:'appName',argumentValue:call.args.appName,fieldPath:`observation:${o.id}.output.tool_calls[${index}].args.appName`,sourceFile:entry.origins[0].file,caseFile:c.file};
   }
  }return null;
 }
 return {load,list,sessions,session,sessionForLocate,detail,guideExample};
}
