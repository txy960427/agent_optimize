import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from '../../apps/web/node_modules/@playwright/test/index.mjs';
import { createServer } from '../../apps/web/node_modules/vite/dist/node/index.js';

const output = path.resolve(process.argv[2] || 'test-results/layout-audit');
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ channel: 'msedge', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
const pages = [
  ['home', '/'],
  ['preface', '/preface?section=internal'], ['course', '/learn/context'], ['cases', '/cases'],
  ['outline', '/guide'], ['decision', '/learn/decisions?section=route'],
];
const reports = [];
try {
for (const size of [{width:1920,height:1080},{width:1440,height:900},{width:1366,height:768},{width:1280,height:720},{width:1268,height:550},{width:1100,height:600},{width:1024,height:768},{width:900,height:700},{width:768,height:1024},{width:390,height:844},{width:320,height:740}]) {
  await page.setViewportSize(size);
  for (const [name, route] of pages) {
    await page.goto('http://127.0.0.1:4173/#' + route);
    await page.locator('#main').waitFor();
    await page.waitForTimeout(200);
    const metrics = await page.evaluate(() => {
      const box = (selector) => {
        const el = document.querySelector(selector);
        if (!el) return null;
        const r = el.getBoundingClientRect(), s = getComputedStyle(el);
        return { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height), bottom: Math.round(r.bottom), display: s.display, visibility: s.visibility, transform: s.transform, font: s.fontSize, color: s.color, background: s.backgroundColor };
      };
      const root = getComputedStyle(document.documentElement);
      return { overflow: document.documentElement.scrollWidth > innerWidth + 1,
        densityTier: root.getPropertyValue('--density-tier').trim(),
        densityMasterMax: root.getPropertyValue('--density-master-max').trim(),
        densityPagePad: root.getPropertyValue('--density-page-pad').trim(),
        densityUiZoom: root.getPropertyValue('--density-ui-zoom').trim(),
        header: box('.site-header'), sidebar: box('.app-sidebar'), main: box('#main'),
        hero: box('.atlas-hero'), copy: box('.atlas-message'),
        actions: box('.atlas-actions'), jump: box('.atlas-catalog-jump'),
        preview: box('.hero-concepts'), spread: box('.chapter-index-cards'),
        prose: box('#internal > p'), table: box('#internal .preface-table-region'),
        title: box('.reading-header h1'), breadcrumb: box('.reading-header > .breadcrumb'),
        lead: box('.reading-header .reading-lead'),
        readingLayout: box('.reading-layout.course-layout, .outline-overview.reading-page'),
      };
    });
    reports.push({name, ...size, ...metrics});
    if ([1440,1268,390].includes(size.width)) await page.screenshot({path:path.join(output, `${name}-${size.width}.png`)});
  }
}
await fs.writeFile(path.join(output,'metrics.json'), JSON.stringify(reports,null,2));
if (process.argv.includes('--verify')) {
  const readingPages = ['preface','course','outline','decision'];
  for (const size of [{width:1920},{width:1440},{width:1280},{width:1100},{width:900},{width:768},{width:390},{width:320}]) {
    const group = reports.filter(r => r.width === size.width && readingPages.includes(r.name));
    const xs = group.map(r => r.title.x);
    assert(Math.max(...xs) - Math.min(...xs) <= 1, `Cross-page prose left edge jumps at ${size.width}px: ${JSON.stringify(group.map(r=>[r.name,r.title.x]))}`);
  }
  for (const report of reports) {
    const key = `${report.name} ${report.width}×${report.height}`;
    assert(!report.overflow, `${key}: document overflow`);
    if (report.name.startsWith('home')) {
      assert(report.actions.bottom <= report.height, `${key}: entry below fold`);
      if (report.width >= 1100) {
        assert(report.hero.bottom <= report.height - 4, `${key}: hero cut off`);
        assert(report.preview.bottom <= report.height - 4, `${key}: illustration cut off`);
      }
    }
    if (report.name === 'preface') {
      assert(Math.abs(report.prose.x-report.table.x) <= 1, `${key}: table and prose have different left edges`);
      assert(report.table.width >= report.prose.width - 1, `${key}: wide table narrower than prose column`);
      assert(report.table.x + report.table.width <= report.main.x + report.main.width + 1, `${key}: table breaks out of the frame`);
    }
    if (['preface','course','outline','decision'].includes(report.name)) {
      assert(Math.abs(report.title.x - report.breadcrumb.x) <= 1, `${key}: title and breadcrumb misaligned`);
      assert(Math.abs(report.title.x - report.lead.x) <= 1, `${key}: title and lead misaligned`);
      // 章节阅读版心约 68 汉字（1088px）；允许 1px 测量误差。
      assert(report.lead.width <= 1089, `${key}: prose line length beyond measure: ${report.lead.width}`);
    }
    // 阅读与实操页桌面目录常显（224–240px）；唯一首页与小屏一律折叠。
    if (report.width >= 1100 && !['home'].includes(report.name)) {
      assert(report.sidebar.width >= 224 && report.sidebar.width <= 240, `${key}: desktop reading/practice sidebar width`);
    } else assert(report.sidebar.visibility === 'hidden', `${key}: sidebar occupies home or small screen`);
    // 密度四档令牌随视口自动切换。
    if (report.width >= 1600) assert.equal(report.densityTier, 'XL', `${key}: expected density tier XL`);
    else if (report.width >= 1100) assert.equal(report.densityTier, 'L', `${key}: expected density tier L`);
    else if (report.width >= 760) assert.equal(report.densityTier, 'M', `${key}: expected density tier M`);
    else assert.equal(report.densityTier, 'S', `${key}: expected density tier S`);
    if (report.width >= 1600 || (report.width >= 1440 && report.width < 1600)) {
      assert.equal(report.densityUiZoom, '1', `${key}: comfort widths keep UI zoom 1`);
    } else if (report.width >= 1100) {
      assert.equal(report.densityUiZoom, '0.92', `${key}: narrow L should use UI zoom 0.92`);
    } else if (report.width >= 760) {
      assert.equal(report.densityUiZoom, '0.9', `${key}: M should use UI zoom 0.9`);
    } else {
      assert.equal(report.densityUiZoom, '0.88', `${key}: S should use UI zoom 0.88`);
    }
  }
  // 会话详情：笔记本 L 档双栏且左栏不超过 master-max；≤900 单列。
  async function openFirstSession() {
    await page.goto('http://127.0.0.1:4173/#/cases');
    await page.locator('#main').waitFor();
    const row = page.locator('.pt-session-row').first();
    await row.waitFor({ timeout: 120000 });
    await row.click();
    await page.locator('.pt-session-detail').waitFor({ timeout: 120000 });
  }
  for (const size of [{ width: 1366, height: 768, expectColumns: 2, maxMaster: 300 }, { width: 1440, height: 900, expectColumns: 2, maxMaster: 300 }, { width: 900, height: 700, expectColumns: 1 }, { width: 1920, height: 1080, expectColumns: 2, maxMaster: 380 }]) {
    await page.setViewportSize({ width: size.width, height: size.height });
    await openFirstSession();
    const detail = await page.evaluate(() => {
      const grid = document.querySelector('.pt-session-detail');
      const turns = document.querySelector('.pt-turns');
      if (!grid || !turns) return null;
      const style = getComputedStyle(grid);
      const root = getComputedStyle(document.documentElement);
      return {
        columns: style.gridTemplateColumns.trim().split(/\s+/).filter(Boolean).length,
        turnsWidth: Math.round(turns.getBoundingClientRect().width),
        masterMax: root.getPropertyValue('--density-master-max').trim(),
        tier: root.getPropertyValue('--density-tier').trim(),
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
        readLead: getComputedStyle(document.querySelector('.reading-layout.course-layout') || document.documentElement).getPropertyValue('--read-lead').trim(),
      };
    });
    assert(detail, `session detail missing at ${size.width}`);
    assert(!detail.overflow, `session detail overflow at ${size.width}`);
    assert.equal(detail.columns, size.expectColumns, `session detail columns at ${size.width}: got ${detail.columns}`);
    if (size.maxMaster != null) {
      assert.equal(detail.masterMax, `${size.maxMaster}px`, `master-max token at ${size.width}`);
      assert(detail.turnsWidth <= size.maxMaster + 1, `left column ${detail.turnsWidth}px exceeds master-max ${size.maxMaster} at ${size.width}`);
    }
  }
  // 阅读 lead：L 档 80px，XL 档 152px（在课程页测量）。
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto('http://127.0.0.1:4173/#/learn/context');
  await page.locator('.reading-layout.course-layout').waitFor();
  const leadL = await page.evaluate(() => getComputedStyle(document.querySelector('.reading-layout.course-layout')).getPropertyValue('--read-lead').trim());
  assert.equal(leadL, '80px', `reading lead on L should be 80px, got ${leadL}`);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.waitForTimeout(100);
  const leadXL = await page.evaluate(() => getComputedStyle(document.querySelector('.reading-layout.course-layout')).getPropertyValue('--read-lead').trim());
  assert.equal(leadXL, '152px', `reading lead on XL should be 152px, got ${leadXL}`);
  await page.setViewportSize({width:390,height:844});
  await page.goto('http://127.0.0.1:4173/#/preface?section=chapter-guide');
  const table=page.getByRole('region',{name:'章节导读表，可横向滚动'});
  await table.focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(150);
  assert(await table.evaluate(el=>el.scrollLeft>0),'Mobile table cannot be scrolled using keyboard');
  const menu=page.locator('.mobile-menu');
  await menu.click();
  assert.equal(await menu.getAttribute('aria-expanded'),'true');
  const dialog=page.getByRole('dialog',{name:'全书目录与实操'});
  assert(await dialog.isVisible());
  await dialog.getByRole('button',{name:'关闭目录',exact:true}).focus();
  await page.keyboard.press('Shift+Tab');
  assert(await dialog.evaluate(el=>el.contains(document.activeElement)),'Drawer focus escaped');
  await page.keyboard.press('Escape');
  assert.equal(await menu.getAttribute('aria-expanded'),'false');
  assert(await menu.evaluate(el=>el===document.activeElement),'Drawer did not restore focus');
  await menu.click();
  await page.setViewportSize({width:1440,height:900});
  await page.waitForTimeout(100);
  assert.equal(await page.locator('.app-content').getAttribute('inert'),null,'Desktop content remains inert after resize');
  for (const width of [1440,390]) {
    await page.setViewportSize({width,height:width===1440?900:844});
    // 唯一首页仍是抽屉式目录。
    for(const route of ['/']) {
      await page.goto('http://127.0.0.1:4173/#'+route);
      const peek=page.getByRole('button',{name:'展开全书目录',exact:true});
      await peek.waitFor();
      assert.equal(await page.locator('.app-sidebar').evaluate(el=>getComputedStyle(el).visibility),'hidden');
      const before=await page.locator('.app-content').boundingBox();
      await peek.click();
      const directory=page.getByRole('dialog',{name:'全书目录与实操'});
      await directory.waitFor();
      const after=await page.locator('.app-content').boundingBox();
      assert.equal(after.x,before.x,'Opening directory shifted the content');
      assert.equal(after.width,before.width,'Opening directory resized the canvas');
      await page.keyboard.press('Escape');
      assert(await peek.evaluate(el=>el===document.activeElement),'Directory did not restore focus to edge handle');
      await peek.click();
      await directory.getByRole('link',{name:'前言',exact:true}).click();
      await page.locator('.preface-document').waitFor();
      assert.equal(await page.locator('.navigation-peek').count(),0,'Reading still uses hidden directory mode');
      const visible=await page.locator('.app-sidebar').evaluate(el=>getComputedStyle(el).visibility);
      assert.equal(visible,width>=1100?'visible':'hidden','Reading directory did not follow viewport');
      await page.goBack();
      await page.getByRole('button',{name:'展开全书目录',exact:true}).waitFor();
      assert.equal(await page.locator('.app-sidebar').evaluate(el=>getComputedStyle(el).visibility),'hidden','Returning to home did not collapse directory');
    }
    // 实操页目录固定：桌面常显，小屏走移动端抽屉。
    await page.goto('http://127.0.0.1:4173/#/cases');
    await page.locator('#main').waitFor();
    const practiceVisible=await page.locator('.app-sidebar').evaluate(el=>getComputedStyle(el).visibility);
    assert.equal(practiceVisible,width>=1100?'visible':'hidden','Practice directory must stay pinned on desktop');
    assert.equal(await page.locator('.navigation-peek').count(),0,'Practice must not use the peek drawer');
  }
  await page.goto('http://127.0.0.1:4173/#/cases');
  // 排查记录在Node侧用与页面相同的领域函数生成（预览构建产物无/src模块，不能在浏览器里动态import源码）。
  const vite=await createServer({root:new URL('../../apps/web/',import.meta.url).pathname.replace(/^\/([A-Z]:)/i,'$1'),configFile:false,server:{middlewareMode:true},appType:'custom'});
  let investigation;
  try {
    const {newInvestigation}=await vite.ssrLoadModule('/src/domain/data.ts');
    investigation=newInvestigation('57c4084a5554aa917049a6be681df62a',[],'目录检查：保留当前排查记录','目录开关不改变输入');
  } finally { await vite.close(); }
  const workspaceContext=await browser.newContext({reducedMotion:'reduce'});
  await workspaceContext.addInitScript(({investigation})=>{
    window.__AGENT_TUNING_SEED_INVESTIGATIONS__=[investigation];
    localStorage.setItem('agent-tuning-data-source','export');
  },{investigation});
  const workspace=await workspaceContext.newPage();
  try {
  for(const width of [1440,390]) {
    await workspace.setViewportSize({width,height:width===1440?900:844});
    for(const name of ['work','findings']) {
      await workspace.goto(`http://127.0.0.1:4173/#/${name}/${investigation.id}`,{waitUntil:'networkidle'});
      // 结案入口仍走 PracticeWorkbench：早期 stage 渲染 TraceTimeline（pt-work），不保证 real-findings。
      const workspaceMain=workspace.locator('main.pt-work, main.real-workspace, main.real-findings');
      await workspaceMain.waitFor({timeout:120000});
      assert.equal(await workspace.locator('.not-found').count(),0,'Seeded investigation did not load');
      // 实操工作区目录同样固定：桌面常显、无peek抽屉。
      const pinned=await workspace.locator('.app-sidebar').evaluate(el=>getComputedStyle(el).visibility);
      assert.equal(pinned,width>=1100?'visible':'hidden','Workspace directory must stay pinned on desktop');
      assert.equal(await workspace.locator('.navigation-peek').count(),0,'Workspace must not use the peek drawer');
      const recordBefore=await workspace.evaluate(()=>window.__AGENT_TUNING_INVESTIGATIONS__?.[0]);
      assert.equal(recordBefore?.id,investigation.id,'Active record is missing');
      if(width>=1100){
        await workspace.locator('.app-sidebar').getByRole('link',{name:'调优定位实操—langfuse',exact:true}).click();
        await workspace.locator('main.pt-cases').waitFor();
        await workspace.goBack();
        await workspaceMain.waitFor({timeout:120000});
      }
      const recordAfter=await workspace.evaluate(()=>window.__AGENT_TUNING_INVESTIGATIONS__?.[0]);
      assert.deepEqual(recordAfter,recordBefore,'Directory navigation changed the actual investigation record');
      if(width===1440)await workspace.screenshot({path:path.join(output,name+'-directory-pinned.png')});
    }
  }
  } finally { await workspaceContext.close(); }
  const colors = await page.evaluate(()=>{
    const s=getComputedStyle(document.documentElement);
    return Object.fromEntries(['primary','panel','ink','muted','teal-ink','teal-wash','amber-ink','amber-wash'].map(key=>[key,s.getPropertyValue('--'+key).trim()]));
  });
  const luminance = hex => {
    // 兼容 #rgb 简写（如 --panel:#fff）与 #rrggbb。
    let h=hex.replace('#','');
    if(h.length===3)h=[...h].map(c=>c+c).join('');
    const rgb=h.match(/../g).map(c=>parseInt(c,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
    return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722;
  };
  const contrast = (a,b) => {const x=luminance(colors[a]),y=luminance(colors[b]);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05)};
  const contrasts=Object.fromEntries([['primary','panel'],['ink','panel'],['muted','panel'],['teal-ink','teal-wash'],['amber-ink','amber-wash']].map(([a,b])=>[a+'/'+b,+contrast(a,b).toFixed(2)]));
  for(const [name,ratio] of Object.entries(contrasts)) assert(ratio>=4.5,`${name}: contrast ${ratio}`);
  const result={passed:true,viewports:reports.length/pages.length,pages:pages.map(([name])=>name),desktopHeroesFit:true,entriesAboveFold:true,readingTableAlignment:true,keyboardTableScroll:true,drawerFocusAndResize:true,homeDefaultCollapsed:true,practiceDirectoryPinned:true,overlayWithoutCanvasShift:true,readingAndBackNavigation:true,actualInvestigationPreserved:true,densityTiers:true,sessionDetailDensity:true,readingLeadTiers:true,contrasts};
  await fs.writeFile(path.join(output,'result.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
} else console.log(`Recorded ${reports.length} page/viewports in ${output}`);
} finally {
  await browser.close();
}
