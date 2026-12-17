import fs from 'node:fs/promises';
import path from 'node:path';
import { chromium } from '../../apps/web/node_modules/@playwright/test/index.mjs';
import { verifyReports, verifyInteractions } from '../../tests/pages/layout-verify.mjs';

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
  verifyReports(reports);
  const contrasts = await verifyInteractions({ page, browser, output });
  const result={passed:true,viewports:reports.length/pages.length,pages:pages.map(([name])=>name),desktopHeroesFit:true,entriesAboveFold:true,readingTableAlignment:true,keyboardTableScroll:true,drawerFocusAndResize:true,homeDefaultCollapsed:true,practiceDirectoryPinned:true,overlayWithoutCanvasShift:true,readingAndBackNavigation:true,actualInvestigationPreserved:true,densityTiers:true,sessionDetailDensity:true,readingLeadTiers:true,contrasts};
  await fs.writeFile(path.join(output,'result.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify(result,null,2));
} else console.log(`Recorded ${reports.length} page/viewports in ${output}`);
} finally {
  await browser.close();
}
