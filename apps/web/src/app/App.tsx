import {AssistSettingsPage} from "../pages/settings/AssistSettingsPage";
import {ensureAssistRuntime} from "../api/assistSettings";
import { readLocatorCitationsAsync } from "../domain/assist-source-storage";
import { sourceQuery } from "../api/realData";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from 'react';
import { ArrowUpRight, ChevronRight, Menu, X, CircleHelp, Check } from 'lucide-react';
import { GuideMark } from '../components/GuideMark';
import { GuideTools } from './GuideTools';
import { HomeAtlas } from '../pages/home/HomeAtlas';
import { OutlineOverview } from '../pages/guide/OutlineOverview';
import { Preface } from '../pages/preface/Preface';
import { AgentRuntimePage } from '../pages/runtime/AgentRuntimePage';
import { Sidebar } from './Sidebar';
import { DataSourceSwitch } from './DataSourceSwitch';
import { Course } from '../pages/learn/Course';
import { Cases } from '../pages/cases/SessionCases';
import { Workbench } from '../pages/work/PracticeWorkbench';
import { DecisionBasketProto } from '../pages/proto/DecisionBasketProto';
import { type Investigation, migrateIssueBrief, newInvestigation } from '../domain/data';
import { bindInvestigationStore, pickExistingInvestigation } from '../domain/investigation-store';
import { scopeOfTrace } from '../domain/evidence-scope';
import { readTraceRecords, readTraceRecordsAsync, saveTraceRecordAsync } from '../domain/settle-record-storage';
import { practiceState } from '../domain/practice';
import { AssistCacheCleaner } from '../components/AssistCacheCleaner';
import { cachedTrace } from '../api/realData';
import { activeReadingSection, READING_FOLLOW_SLACK, readingSectionMarkers } from './readingFollow';
import { isReadingRoute, locateReadingRoute, normalizeReadingRoute, readingFollowPaused } from './readingNavigation';
import { Button, Modal } from '../components/ui';

const PREFS_KEY='agent-tuning-real-export-v1';
interface Prefs {selectedObject:string;positions:Record<string,number>}
declare global {
  interface Window {
    /** 页面测试一次性注入排查草稿；正式产品只缓存已生成的排查记录（每 Trace 最新一次），草稿不落盘。 */
    __AGENT_TUNING_SEED_INVESTIGATIONS__?: Investigation[];
    /** 供页面测试读取当前内存中的排查草稿。 */
    __AGENT_TUNING_INVESTIGATIONS__?: Investigation[];
  }
}
function readPrefs():Prefs{
  try{
    const data=JSON.parse(localStorage.getItem(PREFS_KEY)??'null');
    if(data&&typeof data==='object'){
      return {
        selectedObject:typeof data.selectedObject==='string'?data.selectedObject:'system',
        positions:data.positions&&typeof data.positions==='object'?data.positions:{},
      };
    }
  }catch{/* Empty storage is a valid first visit. */}
  return {selectedObject:'system',positions:{}};
}
const seededInvestigationIds=new Set<string>();
function readSeedInvestigations():Investigation[]{
  const seeded=window.__AGENT_TUNING_SEED_INVESTIGATIONS__;
  if(!Array.isArray(seeded))return [];
  delete window.__AGENT_TUNING_SEED_INVESTIGATIONS__;
  return seeded.map((item)=>{const migrated=migrateIssueBrief(item);seededInvestigationIds.add(migrated.id);return migrated;});
}
function loadInitialInvestigations():Investigation[]{
  // 已生成的排查记录（每 Trace 最新一次）从本浏览器缓存恢复；测试种子优先。
  const seeded=readSeedInvestigations();
  const cached=readTraceRecords().map((item)=>migrateIssueBrief(item));
  const seededIds=new Set(seeded.map((item)=>item.id));
  return [...seeded,...cached.filter((item)=>!seededIds.has(item.id))];
}
const initialPrefs=readPrefs();
export function App(){
 const [route,setRoute]=useState(normalizeReadingRoute(location.hash.slice(1)||'/'));const [investigations,setInvestigations]=useState(loadInitialInvestigations);const [selectedObject,setSelectedObject]=useState(initialPrefs.selectedObject);const [menu,setMenu]=useState(false);const [toast,setToast]=useState('');
 const [navigationRequest,setNavigationRequest]=useState(0);
 const currentPath=route.split('?')[0];
 // 实操台保持与指南一致的固定目录；只有首页仍用抽屉式目录。
 const overlayNavigation=currentPath==='/';
 const edgeTrigger=useRef<HTMLButtonElement>(null);
 const mobileTrigger=useRef<HTMLButtonElement>(null);
 const positions=useRef(initialPrefs.positions);const routeRef=useRef(route);const skipLocate=useRef(false);
 useEffect(()=>{
  const desktop=window.matchMedia('(min-width: 1100px)');
  const closeOnDesktop=()=>{if(desktop.matches)setMenu(false)};
  desktop.addEventListener('change',closeOnDesktop);
  return()=>desktop.removeEventListener('change',closeOnDesktop);
 },[]);
 useEffect(()=>{const canonical=normalizeReadingRoute(location.hash.slice(1)||'/');if(canonical!==(location.hash.slice(1)||'/'))history.replaceState(null,'','#'+canonical);const handler=()=>{positions.current[routeRef.current]=window.scrollY;const next=normalizeReadingRoute(location.hash.slice(1)||'/');if(next!==(location.hash.slice(1)||'/'))history.replaceState(null,'','#'+next);routeRef.current=next;setRoute(next);setMenu(false);};window.addEventListener('hashchange',handler);return()=>window.removeEventListener('hashchange',handler)},[]);
 useLayoutEffect(()=>{const skip=skipLocate.current;skipLocate.current=false;if(skip)return;const frame=requestAnimationFrame(()=>{const section=new URLSearchParams(route.split('?')[1]??'').get('section');if(isReadingRoute(route)||section)locateReadingRoute(route);else window.scrollTo({top:positions.current[route]??0,behavior:'instant'})});return()=>cancelAnimationFrame(frame)},[route,navigationRequest]);
 useEffect(()=>{const pathname=routeRef.current.split('?')[0];if(!isReadingRoute(pathname))return;let frame=0;const update=()=>{if(readingFollowPaused()){frame=requestAnimationFrame(update);return;}const main=document.getElementById('main');if(!main)return;const header=document.querySelector('.site-header')?.getBoundingClientRect().bottom??60;const atBottom=window.scrollY+window.innerHeight>=document.documentElement.scrollHeight-2;const id=activeReadingSection(readingSectionMarkers(main),header+READING_FOLLOW_SLACK,{atBottom,viewportBottom:window.innerHeight});const next=id?`${pathname}?section=${id}`:pathname;if(next===routeRef.current)return;skipLocate.current=true;history.replaceState(null,'','#'+next);routeRef.current=next;setRoute(next)};const onScroll=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(update)};window.addEventListener('scroll',onScroll,{passive:true});return()=>{cancelAnimationFrame(frame);window.removeEventListener('scroll',onScroll)}},[route.split('?')[0]]);
 useEffect(()=>{
  try{localStorage.setItem(PREFS_KEY,JSON.stringify({selectedObject,positions:positions.current}))}catch{/* Prefs are optional; investigation drafts stay in memory only. */}
 },[selectedObject,route]);
 useEffect(()=>{const flush=()=>{positions.current[routeRef.current]=window.scrollY;try{localStorage.setItem(PREFS_KEY,JSON.stringify({selectedObject,positions:positions.current}))}catch{/* Prefs are optional. */}};window.addEventListener('pagehide',flush);return()=>window.removeEventListener('pagehide',flush)},[selectedObject]);
 useEffect(()=>{window.__AGENT_TUNING_INVESTIGATIONS__=investigations;return()=>{if(window.__AGENT_TUNING_INVESTIGATIONS__===investigations)delete window.__AGENT_TUNING_INVESTIGATIONS__}},[investigations]);
 useEffect(()=>{if(!toast)return;const timer=setTimeout(()=>setToast(''),3500);return()=>clearTimeout(timer)},[toast]);
 useEffect(()=>bindInvestigationStore(setInvestigations),[]);
 useEffect(()=>{
  let cancelled=false;
  void readTraceRecordsAsync().then((records)=>{
    if(cancelled||!records.length)return;
    const migrated=records.map((item)=>migrateIssueBrief(item));
    setInvestigations(prev=>{
      const next=[...prev];const indexById=new Map(next.map((item,index)=>[item.id,index]));let changed=false;
      for(const item of migrated){
        const index=indexById.get(item.id);
        if(index===undefined){indexById.set(item.id,next.length);next.push(item);changed=true;continue;}
        if(seededInvestigationIds.has(item.id))continue;
        const existing=next[index];
        if(String(item.updatedAt||'')>String(existing.updatedAt||'')){next[index]=item;changed=true;}
      }
      return changed?next:prev;
    });
  });
  return ()=>{cancelled=true};
 },[]);
 useEffect(()=>{void ensureAssistRuntime().catch(()=>{});const refresh=()=>{void ensureAssistRuntime(true).catch(()=>{});};window.addEventListener("focus",refresh);return()=>window.removeEventListener("focus",refresh);},[]);
 function go(path:string){path=normalizeReadingRoute(path);if(path===route){positions.current[route]=0;setNavigationRequest(value=>value+1);return}positions.current[route]=window.scrollY;location.hash=path;}
 function repeatNavigation(event:MouseEvent<HTMLDivElement>){
  if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  const link=(event.target as Element).closest<HTMLAnchorElement>('a[href^="#/"]');
  if(link&&link.getAttribute('href')===`#${route}`){event.preventDefault();setMenu(false);positions.current[route]=0;setNavigationRequest(value=>value+1)}
 }
 function update(id:string,patch:Partial<Investigation>){setInvestigations(prev=>prev.map(inv=>{if(inv.id!==id)return inv;const next={...inv,...patch,updatedAt:new Date().toISOString()};if(next.stage>=3)void persistTraceRecord(next);return next}))}
 async function persistTraceRecord(inv:Investigation){const persistence=await saveTraceRecordAsync(inv);if(persistence==='failed')setToast('排查记录未能写入浏览器缓存（本地存储与备用存储均不可用），刷新后可能丢失。')}
 async function start(traceId:string,contrast:string[],symptom:string,expected:string){const trace=cachedTrace(traceId);const scope=scopeOfTrace(trace);const existing=pickExistingInvestigation(investigations,traceId,scope);if(existing){if((existing.stage??0)>=2){const current=practiceState(existing);update(existing.id,{stage:1,practice:{...current,pane:'inspect',timeline:{...(current.timeline??{}),checking:undefined,checkingScope:undefined}}})}go(`/work/${existing.id}`);return}const inv=newInvestigation(traceId,contrast,symptom,expected);if(scope){inv.sourceScope=scope.sourceScope;inv.evidenceKind=scope.kind}inv.sourceVersion=trace?.source.version;inv.sourceFingerprint=trace?.source.fingerprint;try{inv.assistCitations=await readLocatorCitationsAsync(traceId,sourceQuery())}catch{inv.assistCitations={}}setInvestigations(prev=>[inv,...prev]);go(`/work/${inv.id}`)}
 function learn(course:string){go(`/learn/${course}`)}
 const [pathname,query='']=route.split('?');const params=new URLSearchParams(query);const parts=pathname.split('/').filter(Boolean);const page=parts[0]??'home';const active=page==='cases'||page==='work'||page==='findings'||page==='assist-settings'?'cases':parts[1]==='model'?'model':'guide';const inv=investigations.find(i=>i.id===parts[1]);
 const isPractice=active==='cases';
 const isDesk=isPractice||page==='agent-runtime';
 return <><a className="skip-link" href="#main" onClick={e=>{e.preventDefault();document.getElementById('main')?.focus()}}>跳到正文</a><header className={`site-header ${overlayNavigation?'navigation-overlay':''}`} inert={menu}><a href="#/" className="brand" aria-label="AIC智能体优化技术指南首页"><span className="brand-mark"><GuideMark/></span><span>AIC智能体优化技术指南</span></a><div className="header-right"><GuideTools go={go}/><Modal title="数据来源说明" description="实操操作区默认实时数据=内网Langfuse只读查询，多个项目用旁边的下拉框一次切换一个。" trigger={<button className="prototype-tag"><span/>数据说明</button>}><div className="dialog-body"><p>实时数据通过服务端只读接口查询内网Langfuse，保留原始ID、输入输出和父子关系；凭据只保存在服务端。各个 Langfuse 项目可以在实操操作区切换，一次只看一个来源，无需重启；「打开调试台」直接在新标签页打开调试聊天页。循环与六环节是本站生成的阅读映射草稿，需要人工核对。</p><p>排查草稿仅保留在当前页会话内存中，刷新后不会自动恢复；每条 Trace 最新一次已生成的排查记录会保存在本浏览器，刷新后仍可从原链接打开。课程原理图仍是教学演示。LLM 辅助由服务端 ASSIST_LLM_*（OpenAI 兼容）配置；未配置时入口禁用，不展示预设建议。</p><p>AI 辅助缓存（定位结果、判断/级联记录、引用索引）优先写入浏览器本地存储，空间不足时自动回退到 IndexedDB；清理只删除这些可重算的辅助缓存，不影响已生成的排查记录。</p><AssistCacheCleaner/><div className="source-links"><a href="https://langfuse.com/docs/observability/data-model" target="_blank" rel="noreferrer">Langfuse 数据模型 <ArrowUpRight size={14}/></a><a href="https://langfuse.com/docs/observability/features/observation-types" target="_blank" rel="noreferrer">Observation 类型 <ArrowUpRight size={14}/></a></div></div></Modal><button ref={mobileTrigger} className="mobile-menu icon-btn" aria-controls="guide-sidebar" aria-expanded={menu} aria-label={menu?'关闭导航':'打开导航'} onClick={()=>setMenu(!menu)}>{menu?<X size={20}/>:<Menu size={20}/>}</button></div></header>
 <div onClick={repeatNavigation} className={`app-shell ${overlayNavigation?'navigation-overlay':''} ${isDesk?'practice-shell':''} ${menu?'nav-open':''}`}>
 {overlayNavigation&&<button ref={edgeTrigger} className="navigation-peek" hidden={menu} aria-label="展开全书目录" aria-controls="guide-sidebar" aria-expanded={menu} title="展开全书目录" onClick={()=>setMenu(true)}><ChevronRight size={17}/></button>}
 <Sidebar triggerRef={overlayNavigation?edgeTrigger:mobileTrigger} route={route} open={menu} onClose={()=>setMenu(false)}/><div className="app-content" inert={menu}>
 {page==='findings'&&isPractice&&<nav className="practice-tools" aria-label="实操工具"><DataSourceSwitch/></nav>}
 {page==='assist-settings'&&<AssistSettingsPage/>}
 {page==='home'&&<HomeAtlas go={go}/>}
 {page==='preface'&&<Preface go={go}/>}
 {page==='agent-runtime'&&<AgentRuntimePage/>}
 {page==='guide'&&<OutlineOverview selectedObject={selectedObject} setSelectedObject={setSelectedObject} go={go} onLearn={learn}/>}
 {page==='learn'&&<Course key={parts[1]} id={parts[1]??'runtime'} sectionId={params.get('section')??undefined} go={go}/>}
 {page==='cases'&&<Cases go={go} params={params} onStart={start}/>}
 {page==='work'&&inv&&<Workbench key={inv.id} inv={inv} update={patch=>update(inv.id,patch)} go={go} notify={setToast}/>}
 {page==='findings'&&inv&&<Workbench key={inv.id} inv={inv} update={patch=>update(inv.id,patch)} go={go} notify={setToast} autoSettleOpen/>}
 {page==='proto'&&parts[1]==='decision-b'&&<DecisionBasketProto go={go}/>}
 {(page==='work'||page==='findings')&&!inv&&<main id="main" className="not-found"><CircleHelp size={32}/><h1>没有找到这份排查记录</h1><p>未完成的排查草稿只留在当前页会话里；每条 Trace 最新一次已生成的排查记录保存在本浏览器，刷新后仍可从原链接打开。</p><Button onClick={()=>go('/cases')}>查找案例</Button></main>}
 </div></div>
 {toast&&<div className="toast" role="status"><Check size={17}/>{toast}</div>}
 </>;
}
