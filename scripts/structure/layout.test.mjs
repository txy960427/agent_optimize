import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (file) => fs.readFile(path.join(root, file), 'utf8');

const pages = [
  'apps/web/src/app/App.tsx',
  'apps/web/src/pages/home/HomeAtlas.tsx',
  'apps/web/src/pages/preface/Preface.tsx',
  'apps/web/src/pages/guide/OutlineOverview.tsx',
  'apps/web/src/pages/learn/Course.tsx',
  'apps/web/src/pages/cases/SessionCases.tsx',
  'apps/web/src/pages/work/PracticeWorkbench.tsx',
  'apps/web/src/pages/runtime/agent-lab/AgentLab.tsx',
  'apps/web/src/components/ui.tsx',
  'apps/web/src/api/realData.ts',
  'apps/web/src/styles/index.css',
];
const readable = [
  'apps/web/src/pages/work/PracticeWorkbench.tsx',
  'apps/web/src/pages/cases/SessionCases.tsx',
  'apps/web/src/pages/preface/Preface.tsx',
  'apps/web/src/pages/guide/object-map-data.ts',
  'apps/web/src/pages/guide/ObjectMapDiagram.tsx',
  'apps/web/src/pages/guide/ObjectMapSection.tsx',
  'apps/web/src/pages/learn/DecisionExplorer.tsx',
  'apps/web/src/pages/learn/decision-explorer-data.ts',
  'apps/web/src/pages/learn/DecisionDiagram.tsx',
  'apps/web/src/pages/learn/Course.tsx',
];
const removed = [
  'apps/web/src/pages/work/Workbench.tsx',
  'apps/web/src/pages/work/RunTimeline.tsx',
  'apps/web/src/pages/cases/Cases.tsx',
  'apps/web/src/pages/home/Home.tsx',
  'apps/web/src/pages/home/HomeV06.tsx',
  'apps/web/src/pages/home/HomeStagePreview.tsx',
  'apps/web/src/pages/preface/ArchitectureLab.tsx',
  'apps/web/src/pages/runtime/lab/AgentLab.tsx',
];

test('页面、组件、接口和样式按目录分开', async () => {
  for (const file of pages) await fs.access(path.join(root, file));
  for (const file of removed) {
    await assert.rejects(() => fs.access(path.join(root, file)), { code: 'ENOENT' }, `${file} 应已删除`);
  }
  const app = await read('apps/web/src/app/App.tsx');
  assert.match(app, /SessionCases/);
  assert.match(app, /PracticeWorkbench/);
  assert.match(app, /HomeAtlas/);
  assert.doesNotMatch(app, /pages\/cases\/Cases/);
  assert.doesNotMatch(app, /pages\/work\/Workbench/);
  const main = await read('apps/web/src/main.tsx');
  assert.match(main, /styles\/index\.css/);
  assert.doesNotMatch(main, /home-positioning|home-focus|home-sop/);
});

test('宽屏布局约定放在样式入口最后，现有页面和新组件共用', async () => {
  const index = await read('apps/web/src/styles/index.css');
  const layout = await read('apps/web/src/styles/layout.css');
  assert.match(index.trimEnd(), /@import '\.\/layout\.css';$/);
  for (const name of ['stack', 'cluster', 'switcher', 'with-sidebar', 'prose']) {
    assert.match(layout, new RegExp(`\\.${name}\\b`));
  }
  assert.match(layout, /container-name:\s*canvas/);
  assert.match(layout, /--measure:\s*42rem/);
  // Canonical frame: 42rem prose + 2.5rem column gap + 12.5rem rail.
  assert.match(layout, /--frame:\s*57rem/);
  assert.match(layout, /\.breakout\b/);
  for (const page of ['.preface-page', '.pt-cases', '.reading-layout.course-layout']) {
    assert.match(layout, new RegExp(page.replace('.', '\\.')));
  }
  assert.match(await read('apps/web/src/styles/home-focus.css'), /\.home-revision.guide-home/);
});

test('版心宽度与目录轨只有一个属主：历史样式不得再写宽度或显隐', async () => {
  const legacy = ['styles.css', 'experience.css', 'refinements.css', 'reading.css', 'guide.css'];
  const banned = [
    /\.course-layout\s*\{[^}]*(max-width|grid-template-columns|padding)/,
    /\.course-main\s*\{[^}]*(max-width|padding)/,
    /\.article-toc\s*\{[^}]*(display|margin|top\s*:|font-size)/,
    /\.overview-main\.home-focused\s*\{[^}]*(max-width|padding)/,
    /\.preface-page\s*\{[^}]*(max-width|padding)/,
  ];
  for (const file of legacy) {
    const css = await read('apps/web/src/styles/' + file);
    for (const rule of banned) assert.doesNotMatch(css, rule, `${file} 重新接管了版心: ${rule}`);
  }
});

test('原先挤在长行里的页面可以按行阅读', async () => {
  for (const file of readable) {
    const lines = (await read(file)).split(/\r?\n/);
    const longest = lines.reduce((max, line) => Math.max(max, line.length), 0);
    assert.ok(lines.length > 40, `${file} 仍然只有 ${lines.length} 行`);
    assert.ok(longest < 500, `${file} 最长行有 ${longest} 个字符`);
  }
});
