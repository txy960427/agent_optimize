import { useEffect, useState } from 'react';
import type { Loop, Observation, Investigation, PhaseNumber } from '../domain/data';
import { apiUrl } from './base';
import { contentText as readContentText, messagesOf as readMessagesOf, recordText as readRecordText, roleOf as readRoleOf } from '@agent-optimize/shared/read-message.mjs';
import type { Manifest } from '@agent-optimize/shared/local-data';
import './contract';
export type { Manifest };
export type TraceSummary={id:string;sessionId:string;name:string;startTime:string;duration:number|null;input:string;output:string;inputSummaryTruncated:boolean;outputSummaryTruncated:boolean;userId?:string;observationCount:number;loopCount:number;generationCount:number;errorCount:number;warningCount:number;caseIds:string[];sources:string[];match?:{field:string;snippet:string};rootsOnly?:boolean};
export type CaseReference={id:string;file:string;summary:string;traceIds:string[];analysis?:Record<string,unknown>|null};
// 语义树（服务端推导，原始数据不变）：agent段=模型驱动步骤区；workflow段=流程节点区；
// step=一次决策循环（指南"步骤"）；action.child / step.child=子运行下钻入口。
export type SemanticAction={recordId:string;name:string;wrapperIds:string[];rule:string;skillLoad?:{skillId:string;rule:string};child?:SemanticSegment};
export type SemanticStep={kind:'step';index:number;name:string;decisionId:string|null;modelIds:string[];containerId?:string|null;recordIds:string[];actions:SemanticAction[];errorIds:string[];rule:string;startTime:string;endTime:string|null;phases:Record<number,string[]>;parallel?:boolean;followsSkill?:string;retryOf?:number;child?:SemanticSegment};
export type SemanticFlowStep={kind:'flow-step';index:number;name:string;containerId:string;recordIds:string[];errorIds:string[];rule:string;startTime:string;endTime:string|null;children?:SemanticSegment[]};
export type SemanticSegment={kind:'agent'|'workflow';name:string;containerId:string;path:string[];rule:string;startTime:string;endTime:string|null;recordIds:string[];steps:(SemanticStep|SemanticFlowStep)[];hasDecision?:boolean;handoffTo?:string;children?:SemanticSegment[]};
export type SemanticTree={kind:'trace';traceId:string;containerId:string|null;name:string;startTime:string;endTime:string|null;boundaryIn:{recordIds:string[]};boundaryOut:{recordIds:string[]};sections:SemanticSegment[];recordIds:string[];rule:string;mode:'agent'|'workflow'};
export type RealTrace=TraceSummary&{rawInput:unknown;rawOutput:unknown;observations:Observation[];loops:Loop[];requestId:string;deliveryId:string;mapping:{requestIds:string[];deliveryIds:string[];containerIds:string[];unclassifiedIds:string[];version:string;confirmed:boolean;warnings:string[]};semanticTree?:SemanticTree|null;source:{version:string;fingerprint:string;platform:string;observationCount:number|null;origins:{file:string;index:number;fingerprint:string}[]};related:TraceSummary[];caseReferences:CaseReference[]};
export type TracePage={items:TraceSummary[];total:number;page:number;pages:number;pageSize:number;manifest:Manifest;cases:CaseReference[];coverage:{scope:string;scanned:number;timezone:string;truncated?:boolean;maxObservationScan?:number;maxIdentityRoots?:number;identityLookup?:boolean;stale?:boolean;window?:{fromStartTime:string;toStartTime:string}}};
export type SessionSummary={id:string;sessionId:string|null;traceCount:number;input:string;latest:string;userId?:string;duration?:number|null;errorCount:number;errorTraceCount?:number;matched:{id:string;input:string;match?:{field:string;snippet:string}}[];caseIds:string[]};
export type SessionPage={items:SessionSummary[];total:number;page:number;pages:number;manifest:Manifest;cases:CaseReference[];coverage:TracePage['coverage']};
export type SessionDetail={id:string;traces:TraceSummary[];coverage:string};
// 数据源开关：live=内网Langfuse实时（默认），export=本地data目录离线导出。
// 通过 ?source= 逐请求带给服务端；选择保存在浏览器，切换时清空Trace缓存并广播。
export type DataSource='live'|'export';
export type LiveProjectOption={id:string;name:string};
const SOURCE_KEY='agent-tuning-data-source';
const PROJECT_KEY='agent-tuning-live-project';
const sourceListeners=new Set<(source:DataSource)=>void>();
const projectListeners=new Set<(project:string)=>void>();
function readSource():DataSource{try{return localStorage.getItem(SOURCE_KEY)==='export'?'export':'live'}catch{return 'live'}}
function readProject():string{try{return localStorage.getItem(PROJECT_KEY)??''}catch{return ''}}
let currentSource:DataSource=readSource();
let currentProject=readProject();
export function getDataSource():DataSource{return currentSource}
export function getLiveProject():string{return currentProject}
export function setDataSource(source:DataSource){if(source===currentSource)return;currentSource=source;try{localStorage.setItem(SOURCE_KEY,source)}catch{/* 隐私模式下仅本次会话生效 */}cache.clear();pending.clear();sourceListeners.forEach(listener=>listener(source));}
export function setLiveProject(project:string){if(project===currentProject)return;currentProject=project;try{localStorage.setItem(PROJECT_KEY,project)}catch{/* 隐私模式下仅本次会话生效 */}cache.clear();pending.clear();projectListeners.forEach(listener=>listener(project));}
export function useDataSource():[DataSource,(source:DataSource)=>void]{const [source,setSource]=useState(currentSource);useEffect(()=>{const sync=()=>{const next=readSource();if(next!==currentSource){currentSource=next;cache.clear();pending.clear();sourceListeners.forEach(listener=>listener(next));}setSource(currentSource)};sync();sourceListeners.add(sync);window.addEventListener('storage',sync);return()=>{sourceListeners.delete(sync);window.removeEventListener('storage',sync)}},[]);return [source,setDataSource];}
export function useLiveProject():[string,(project:string)=>void]{const [project,setProject]=useState(currentProject);useEffect(()=>{const sync=()=>{const next=readProject();if(next!==currentProject){currentProject=next;cache.clear();pending.clear();projectListeners.forEach(listener=>listener(next));}setProject(currentProject)};sync();projectListeners.add(sync);window.addEventListener('storage',sync);return()=>{projectListeners.delete(sync);window.removeEventListener('storage',sync)}},[]);return [project,setLiveProject];}
export function sourceQuery():string{const params=new URLSearchParams({source:currentSource});if(currentSource==='live'&&currentProject)params.set('project',currentProject);return params.toString();}
function withSource(path:string):string{return path+(path.includes('?')?'&':'?')+sourceQuery();}
function traceKey(id:string){return currentSource+':'+currentProject+':'+id}
const cache=new Map<string,RealTrace>();const pending=new Map<string,Promise<RealTrace>>();
export async function request<T>(path:string,signal?:AbortSignal):Promise<T>{let response:Response;try{response=await fetch(apiUrl('/api/local-data/'+withSource(path)),{signal});}catch(reason){if((reason as Error)?.name==='AbortError')throw reason;
// 网络层失败（服务重启/未启动/断网）：给人话与出路，不裸露"Failed to fetch"。
throw new Error('暂时连不上数据服务（可能正在重启或未启动）。请确认 API 进程已启动（npm run dev，或另开 npm run start:api），然后点重试。');}let data;try{data=await response.json()}catch{throw new Error('数据接口未返回JSON。请确认页面和 /api 来自同一次 dev，或独立 API 已在反代后面启动。')}if(!response.ok)throw new Error(data.error??'读取导出数据失败');return data;}
export function cachedTrace(id:string){return cache.get(traceKey(id))}
export function loadTrace(id:string,refresh=false):Promise<RealTrace>{const key=traceKey(id);if(!refresh&&cache.has(key))return Promise.resolve(cache.get(key)!);if(pending.has(key))return pending.get(key)!;const promise=request<RealTrace>('traces/'+encodeURIComponent(id)).then(trace=>{cache.set(key,trace);if(cache.size>8)cache.delete(cache.keys().next().value!);return trace}).finally(()=>pending.delete(key));pending.set(key,promise);return promise;}
export function useTrace(id:string){const [source]=useDataSource();const [project]=useLiveProject();const [trace,setTrace]=useState<RealTrace|undefined>(()=>cache.get(traceKey(id)));const [error,setError]=useState('');const [attempt,setAttempt]=useState(0);useEffect(()=>{let cancelled=false;setError('');setTrace(cache.get(source+':'+project+':'+id));if(!id)return;loadTrace(id,attempt>0).then(value=>{if(!cancelled)setTrace(value)}).catch(reason=>{if(!cancelled)setError(String(reason.message??reason))});return()=>{cancelled=true}},[id,attempt,source,project]);return {trace,error,retry:()=>setAttempt(n=>n+1)};}
export const recordText = (value: unknown) => readRecordText(value);
export const contentText = (value: unknown) => readContentText(value);
export const roleOf = (message: Record<string, unknown>) => readRoleOf(message);
export const messagesOf = (value: unknown) => readMessagesOf(value) as Record<string, unknown>[] | null;
export const localTime=(value:string,short=false)=>value?new Date(value).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',...(short?{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit'}:{hour12:false})}):'未记录时间';
export function mappingFor(trace:RealTrace,inv:Investigation){
 const loops=[...trace.loops,...(inv.manualLoops??[])].map(l=>({...l,phaseRecords:Object.fromEntries(Object.entries(l.phaseRecords).map(([p,ids])=>[p,[...(ids??[])]])) as Loop['phaseRecords']}));
 const requestIds=[...trace.mapping.requestIds];const deliveryIds=[...trace.mapping.deliveryIds];let unclassifiedIds=[...trace.mapping.unclassifiedIds];
 for(const [id,assignment]of Object.entries(inv.mappingOverrides??{})){
  for(const list of [requestIds,deliveryIds,unclassifiedIds,...loops.flatMap(l=>Object.values(l.phaseRecords))]){if(!list)continue;const at=list.indexOf(id);if(at>=0)list.splice(at,1);}
  if(!assignment)unclassifiedIds.push(id);else if(assignment.phase===1)requestIds.push(id);else if(assignment.phase===6)deliveryIds.push(id);else{const loop=loops.find(l=>l.index===assignment.loop);if(loop)(loop.phaseRecords[assignment.phase]??=[]).push(id);else unclassifiedIds.push(id);}
 }
 for(const loop of loops)loop.modelIds=(loop.phaseRecords[3]??[]).filter(id=>trace.observations.some(o=>o.id===id&&o.type==='GENERATION'));
 return {loops,requestIds,deliveryIds,unclassifiedIds};
}
export function recordLocation(trace:RealTrace,inv:Investigation,id:string){const map=mappingFor(trace,inv);if(map.requestIds.includes(id))return {loop:1,phase:1 as PhaseNumber};if(map.deliveryIds.includes(id))return {loop:Math.max(1,map.loops.length),phase:6 as PhaseNumber};for(const l of map.loops)for(const [phase,ids]of Object.entries(l.phaseRecords))if(ids?.includes(id))return {loop:l.index,phase:Number(phase) as PhaseNumber};return null;}

export const contextGroups=[{id:'task',label:'任务与用户输入'},{id:'rules',label:'系统角色与规则'},{id:'tools',label:'工具与技能说明'},{id:'knowledge',label:'记忆与外部知识'},{id:'history',label:'会话历史与状态'},{id:'feedback',label:'工具调用与执行反馈'},{id:'unknown',label:'未分类或混合内容'}];
export function contextGroup(message:Record<string,unknown>,index:number,messages:Record<string,unknown>[]){
 const role=roleOf(message);const kwargs=message.kwargs as Record<string,unknown>|undefined;let content=message.content??kwargs?.content;
 if(content&&typeof content==='object'&&!Array.isArray(content)){const c=content as Record<string,unknown>;if(c.type==='function'&&c.function||c.type==='tool'&&c.input_schema)return 'tools';}
 const name=String(message.name??'');if(/^(memory|retriev|knowledge)[._-]/i.test(name))return 'knowledge';
 if(role==='system')return 'rules';if(role==='user')return index===messages.map(roleOf).lastIndexOf('user')?'task':'history';
 const calls=message.tool_calls??kwargs?.tool_calls;if(Array.isArray(calls)&&calls.length>0)return 'feedback';
 // role=tool不全是执行反馈：内网埋点把工具schema说明也标成tool（无tool_call_id）。
 // 带tool_call_id的才是执行反馈；schema形态的tool消息归工具说明；其余保守归未分类。
 if(role==='tool'){const callId=message.tool_call_id??kwargs?.tool_call_id;if(typeof callId==='string'&&callId)return 'feedback';const c=content&&typeof content==='object'&&!Array.isArray(content)?content as Record<string,unknown>:null;if(c&&(c.type==='function'&&c.function||c.type==='tool'||c.parameters||c.input_schema))return 'tools';return 'unknown';}
 if(role==='assistant')return 'history';return 'unknown';
}
