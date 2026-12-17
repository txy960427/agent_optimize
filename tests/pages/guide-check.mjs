import { chromium } from '../../apps/web/node_modules/@playwright/test/index.mjs';
import fs from 'node:fs/promises';
import path from 'node:path';

const output=process.argv[2]||path.resolve('test-results/guide');
await fs.mkdir(output,{recursive:true});
const browser=await chromium.launch({channel:'msedge',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:1040},reducedMotion:'reduce'});
const errors=[];page.on('pageerror',e=>errors.push(String(e)));
const assert=(condition,message)=>{if(!condition)throw new Error(message)};
const origin=process.env.WEB_ORIGIN||'http://127.0.0.1:4173';
const go=route=>page.goto(origin+'/#'+route,{waitUntil:'networkidle'});
const navLinks=()=>page.locator('.app-sidebar nav a').evaluateAll(links=>links.map(a=>[a.getAttribute('href'),a.textContent]));
async function shot(name){await page.evaluate(()=>{if(document.activeElement instanceof HTMLElement)document.activeElement.blur();scrollTo({top:0,behavior:'instant'})});await page.waitForTimeout(100);await page.screenshot({path:path.join(output,name),fullPage:true});}
try{
 await go('/');
 await page.getByRole('heading',{level:1,name:/医疗设备智能体的\s*调优方法与实践。/}).waitFor();
 assert(await page.locator('.guide-chapter').count()===8,'The full eight-chapter guide is missing');
 assert(await page.locator('.chapter-planned a').count()===0,'An unwritten chapter has a dead navigation link');
 assert(await page.locator('.guide-home .map-experience').count()===0,'The tuning map still occupies the guide homepage');
 assert(await page.locator('.app-sidebar .sidebar-chapter').count()===8,'The sidebar does not match the complete guide');
 const originalNav=await navLinks();
 await shot('01-guide-home-desktop.png');
 await page.getByRole('button',{name:'浏览全书目录',exact:true}).click();
 await page.waitForFunction(()=>scrollY>0&&document.getElementById('chapters').getBoundingClientRect().top<innerHeight/2);
 assert(await page.locator('#chapters').evaluate(e=>e.getBoundingClientRect().top)<520,'Browse chapters did not reach the catalog');
 await page.locator('.atlas-primary').click();
 await page.getByRole('heading',{name:'前言',level:1,exact:true}).waitFor();
 assert(JSON.stringify(await navLinks())===JSON.stringify(originalNav),'The global chapter tree changed on entering the foreword');
 await page.locator('.preface-document').waitFor();
 // 架构演示已独立成 /agent-runtime 章节：前言只保留跳转入口，不再内嵌演示。
 assert(await page.locator('#supplement .architecture-lab').count()===0,'The architecture lab should live on its own page');
 await shot('02-preface-default-desktop.png');
 // 滚动跟随会先改写小节 hash 并触发重渲染：先滚到页脚、等 hash 稳定后再点按钮，避免点击落空。
 await page.locator('.preface-next').scrollIntoViewIfNeeded();
 await page.waitForFunction(() => location.hash === '#/preface?section=supplement');
 await page.getByRole('button',{name:'进入第 1 章：调优总纲',exact:true}).click();
 await page.locator('.outline-overview .map-experience').waitFor();
 assert(JSON.stringify(await navLinks())===JSON.stringify(originalNav),'The chapter tree changed on entering the tuning outline');
 await page.getByRole('button',{name:'开始阅读总纲',exact:true}).click();
 await page.getByRole('heading',{name:'看懂一次运行',exact:true}).waitFor();
 const loopBackground=await page.locator('.course-main .loop-experience').evaluate(e=>getComputedStyle(e).backgroundColor);
 assert(loopBackground==='rgb(241, 245, 252)','The dark teaching canvas still appears in the tuning chapter');
 await go('/preface?section=scope');
 const scopeTop=await page.locator('#scope').evaluate(e=>e.getBoundingClientRect().top);
 assert(scopeTop>=56&&scopeTop<160,'The direct foreword anchor was not restored: '+scopeTop);
 await shot('03-preface-anchor-desktop.png');
 for(const width of [1024,768,390]){
  await page.setViewportSize({width,height:width===390?844:1040});
  for(const route of ['/','/preface','/guide','/learn/runtime','/learn/model-selection','/learn/evaluation']){
   await go(route);
   assert(!await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+2),'Page overflow at '+width+' '+route);
   if(width===390&&['/','/preface','/guide'].includes(route))await shot('mobile-'+(route==='/'?'home':route.slice(1))+'.png');
  }
 }
 // 首页（overlayNavigation）刻意隐藏移动端导航触发器，改从前言页验证移动目录。
 await go('/preface');
 await page.getByRole('button',{name:'打开导航',exact:true}).click();
 await page.locator('.app-sidebar a[href="#/guide"]').first().click();
 await page.getByRole('heading',{name:'调优总览',level:1,exact:true}).waitFor();
 assert(await page.locator('.app-sidebar').evaluate(e=>getComputedStyle(e).visibility==='hidden'),'Mobile sidebar remained open');
 assert(errors.length===0,errors.join('\n'));
 console.log(JSON.stringify({passed:true,chapters:8,homepageAndOutlineSeparated:true,stableNavigation:true,supplementRedirectsToAgentRuntime:true,deepLink:true,widthsChecked:[1440,1024,768,390],browserErrors:errors,output},null,2));
}catch(error){await page.screenshot({path:path.join(output,'guide-failure.png'),fullPage:true});console.error(error);process.exitCode=1}finally{await browser.close()}
