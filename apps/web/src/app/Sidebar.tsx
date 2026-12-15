import { useEffect, useRef, useState, type RefObject } from 'react';
import { ChevronRight, FileSearch, House, Network, X } from 'lucide-react';
import { lessons } from '../domain/lessons';
import { chapters, chapterForPath, prefaceSections, type Chapter } from '../domain/curriculum';

const names:Record<string,string>={runtime:'看懂一次运行',locate:'定位异常',context:'核对模型输入',decisions:'判断优化方向',verify:'验证与建设',case:'完整案例'};

// 多课章节的目录：按章内顺序列出课程 id；章落地页与第一条目录同址，高亮守卫见 directoryEntries。
const chapterLessons:Record<string,string[]>={harness:['harness-overview','harness-context','harness-tools'],environment:['environment','observation','supervision'],personalization:['personalization','personalization-platform'],evaluation:['evaluation','benchmark','evaluation-loop'],conclusion:['conclusion']};

type DirectoryEntry={id:string;title:string;href?:string;kind?:'page'|'location';current?:boolean;note?:boolean;children?:{id:string;title:string;href:string;current?:boolean}[]};

export function Sidebar({route,open,onClose,triggerRef}:{route:string;open:boolean;onClose:()=>void;triggerRef:RefObject<HTMLButtonElement|null>}){
 const [expanded,setExpanded]=useState<Record<string,boolean>>({});
 const pathname=route.split('?')[0];
 const selectedSection=new URLSearchParams(route.split('?')[1]??'').get('section');
 const activeChapter=chapterForPath(pathname);
 const practice=pathname.startsWith('/cases')||pathname.startsWith('/work')||pathname.startsWith('/findings');
 const directory=useRef<HTMLElement>(null);
 const panel=useRef<HTMLElement>(null);
 useEffect(()=>{
  if(!open)return;
  const previous=triggerRef.current;
  const previousOverflow=document.body.style.overflow;
  document.body.style.overflow='hidden';
  const focusable=()=>Array.from(panel.current?.querySelectorAll<HTMLElement>('a[href],button:not([disabled])')??[])
   .filter(element=>element.getClientRects().length>0);
  focusable()[0]?.focus();
  const handleKey=(event:KeyboardEvent)=>{
   if(event.key==='Escape'){event.preventDefault();onClose();return}
   if(event.key!=='Tab')return;
   const items=focusable(),first=items[0],last=items.at(-1);
   if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}
   else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}
  };
  document.addEventListener('keydown',handleKey);
  return()=>{document.body.style.overflow=previousOverflow;document.removeEventListener('keydown',handleKey);if(previous?.isConnected)previous.focus()};
 },[open]);
 // 各章目录统一按前言的行式排布渲染；展开状态用 chapter:/entry: 前缀命名，避免章节与小节同 id 时互相覆盖。
 const directoryEntries=(chapter:Chapter):DirectoryEntry[]=>{
  if(chapter.id==='preface'){const onPreface=pathname==='/preface';return prefaceSections.map(section=>({id:section.id,title:section.title,href:`/preface?section=${section.id}`,kind:'location' as const,current:onPreface&&selectedSection===section.id,children:section.children?.map(child=>({id:child.id,title:child.title,href:`/preface?section=${child.id}`,current:onPreface&&selectedSection===child.id}))}))}
  if(chapter.id==='outline')return [{id:'overview',title:'总览',href:'/guide',kind:'page',current:pathname==='/guide'&&!selectedSection,children:[{id:'map',title:'优化对象与关系',href:'/guide?section=map',current:pathname==='/guide'&&selectedSection==='map'},{id:'start',title:'阅读与实操',href:'/guide?section=start',current:pathname==='/guide'&&selectedSection==='start'}]},...lessons.filter(lesson=>lesson.id in names).map(lesson=>({id:lesson.id,title:names[lesson.id],href:`/learn/${lesson.id}`,kind:'page' as const,current:pathname===`/learn/${lesson.id}`&&!selectedSection,children:lesson.sections.map(section=>({id:section.id,title:section.title,href:`/learn/${lesson.id}?section=${section.id}`,current:pathname===`/learn/${lesson.id}`&&selectedSection===section.id}))}))];
  if(chapter.id==='model')return lessons.find(lesson=>lesson.id==='model')!.sections.map(section=>({id:section.id,title:section.title,href:`/learn/model?section=${section.id}`,kind:'location' as const,current:pathname==='/learn/model'&&selectedSection===section.id}));
  // 本章落地页与第一条目录指向同一地址：没有选中小节时只保留章节行高亮，避免两条同时选中；滚动进入小节后由 :has(aria-current=location) 规则标亮父行。
  if(chapterLessons[chapter.id])return chapterLessons[chapter.id]!.map(lessonId=>{const lesson=lessons.find(l=>l.id===lessonId)!;return {id:lesson.id,title:lesson.title,href:`/learn/${lesson.id}`,kind:'page' as const,current:pathname===`/learn/${lesson.id}`&&!selectedSection&&`/learn/${lesson.id}`!==chapter.href,children:lesson.sections.map(section=>({id:section.id,title:section.title,href:`/learn/${lesson.id}?section=${section.id}`,current:pathname===`/learn/${lesson.id}`&&selectedSection===section.id}))}});
  return [...chapter.topics.map(topic=>({id:topic,title:topic})),{id:'pending',title:'章节内容待补充',note:true}];
 };
 useEffect(()=>{setExpanded(previous=>{const next={...previous};for(const chapter of chapters)next['chapter:'+chapter.id]=chapter.id===activeChapter;for(const chapter of chapters)for(const entry of directoryEntries(chapter))if(entry.children)next['entry:'+chapter.id+':'+entry.id]=!!(entry.current||entry.children.some(child=>child.current));return next})},[route]);
 useEffect(()=>{const frame=requestAnimationFrame(()=>{const nav=directory.current;if(!nav)return;const marked=[...nav.querySelectorAll<HTMLElement>('[aria-current="location"],[aria-current="page"]')];const visible=marked.find(el=>el.getClientRects().length>0);const ancestor=marked.map(el=>el.closest<HTMLElement>('.preface-directory-row,.sidebar-chapter-row')).find((el):el is HTMLElement=>!!el&&el.getClientRects().length>0);const selected=visible??ancestor;if(!selected)return;const bounds=nav.getBoundingClientRect();const item=selected.getBoundingClientRect();if(item.top<bounds.top)nav.scrollTop-=bounds.top-item.top+8;else if(item.bottom>bounds.bottom)nav.scrollTop+=item.bottom-bounds.bottom+8});return()=>cancelAnimationFrame(frame)},[route,expanded]);
 return <><button className={`app-nav-backdrop ${open?'visible':''}`} aria-label="关闭目录遮罩" onClick={onClose} tabIndex={open?0:-1}/><aside ref={panel} id="guide-sidebar" role={open ? "dialog" : undefined} aria-modal={open ? true : undefined} aria-label="全书目录与实操" className={`app-sidebar ${open?'mobile-open':''}`}><div className="sidebar-mobile-title"><strong>全书目录与实操</strong><button className="icon-btn" aria-label="关闭目录" onClick={onClose}><X size={18}/></button></div><nav ref={directory} aria-label="固定课程导航"><a href="#/" className={`sidebar-link sidebar-home ${pathname==='/'?'active':''}`} aria-current={pathname==='/'?'page':undefined}><House size={15}/><span>首页</span></a><div className="sidebar-section-divider"/>{chapters.map(chapter=>{const entries=directoryEntries(chapter);const chapterIsOpen=expanded['chapter:'+chapter.id]??activeChapter===chapter.id;return <div className={`sidebar-chapter ${activeChapter===chapter.id?'chapter-current':''}`} data-chapter={chapter.id} key={chapter.id}><div className="sidebar-chapter-row"><span aria-hidden="true" className="sidebar-chapter-number">{chapter.number}</span>{chapter.href?<a href={`#${chapter.href}`} aria-current={pathname===chapter.href&&!selectedSection&&chapter.id!=='outline'?'page':undefined}>{chapter.navTitle}</a>:<span className="sidebar-planned-title"><span>{chapter.navTitle}</span><small>待补充</small></span>}<button aria-label={`${chapterIsOpen?'收起':'展开'}${chapter.navTitle}`} aria-expanded={chapterIsOpen} onClick={()=>setExpanded(previous=>({...previous,['chapter:'+chapter.id]:!chapterIsOpen}))}><ChevronRight size={12}/></button></div><div className="sidebar-chapter-content" hidden={!chapterIsOpen}>{entries.length>0&&<div className="sidebar-children chapter-direct-children preface-directory">{entries.map(entry=>{const entryIsOpen=expanded['entry:'+chapter.id+':'+entry.id]??!!(entry.current||entry.children?.some(child=>child.current));return <div className="preface-directory-group" key={entry.id}><div className="preface-directory-row">{entry.href?<a title={entry.title} href={`#${entry.href}`} aria-current={entry.current?entry.kind:undefined} className={entry.current?'selected':''}>{entry.title}</a>:<span className={entry.note?'preface-directory-note':undefined} title={entry.title}>{entry.title}</span>}{entry.children&&<button aria-label={`${entryIsOpen?'收起':'展开'}${entry.title}`} aria-expanded={entryIsOpen} onClick={()=>setExpanded(previous=>({...previous,['entry:'+chapter.id+':'+entry.id]:!entryIsOpen}))}><ChevronRight size={11}/></button>}</div>{entry.children&&<div className="preface-directory-children" hidden={!entryIsOpen}>{entry.children.map(child=><a key={child.id} title={child.title} href={`#${child.href}`} aria-current={child.current?'location':undefined} className={child.current?'selected':''}>{child.title}</a>)}</div>}</div>})}</div>}</div></div>})}<div className="sidebar-section-divider"/><a href="#/cases" className={`sidebar-link practice-link ${practice?'active':''}`} aria-current={practice?'page':undefined}><FileSearch size={15}/><span>调优定位实操—langfuse</span></a><a href="#/agent-runtime" className={`sidebar-link practice-link ${pathname==='/agent-runtime'?'active':''}`} aria-current={pathname==='/agent-runtime'?'page':undefined}><Network size={15}/><span>Agent 怎样运行</span></a></nav></aside></>;
}
