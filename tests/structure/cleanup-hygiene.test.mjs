import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (file) => fs.readFile(path.join(root, file), 'utf8');

async function* walk(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      yield* walk(full);
    } else {
      yield full;
    }
  }
}

test('VerdictOptions 已从 ui 移除，且 src 无引用', async () => {
  const ui = await read('apps/web/src/components/ui.tsx');
  assert.doesNotMatch(ui, /VerdictOptions/);
  const srcRoot = path.join(root, 'apps/web/src');
  for await (const file of walk(srcRoot)) {
    if (!/\.(tsx|ts)$/.test(file)) continue;
    const text = await fs.readFile(file, 'utf8');
    assert.doesNotMatch(text, /VerdictOptions/, path.relative(root, file));
  }
});

test('零引用调试脚本已移出 scripts/pages', async () => {
  const gone = [
    'scripts/pages/inspect-click.mjs',
    'scripts/pages/inspect-outline.mjs',
    'scripts/pages/practice-workspace-check.mjs',
    'scripts/pages/reference-layouts.mjs',
    'scripts/pages/semantic-workspace-check.mjs',
  ];
  for (const file of gone) {
    await assert.rejects(() => fs.access(path.join(root, file)), { code: 'ENOENT' }, `${file} 应已归档或删除`);
  }
});

test('web 不依赖未使用的 @tanstack/react-table', async () => {
  const pkg = JSON.parse(await read('apps/web/package.json'));
  assert.equal(pkg.dependencies?.['@tanstack/react-table'], undefined);
  assert.equal(pkg.devDependencies?.['@tanstack/react-table'], undefined);
  const srcRoot = path.join(root, 'apps/web/src');
  for await (const file of walk(srcRoot)) {
    if (!/\.(tsx|ts)$/.test(file)) continue;
    const text = await fs.readFile(file, 'utf8');
    assert.doesNotMatch(text, /@tanstack\/react-table|useReactTable/, path.relative(root, file));
  }
});

test('data README 写明只加载顶层 JSON，不含子目录', async () => {
  const readme = await read('data/README.md');
  assert.match(readme, /顶层/);
  assert.match(readme, /子目录|user\//);
});

test('中风险死样式已移除：home-sop / home-positioning / architecture-lab（real-workspace 因 .rr-* 仍在用而保留）', async () => {
  const goneFiles = [
    'apps/web/src/styles/home-sop.css',
    'apps/web/src/styles/home-positioning.css',
  ];
  for (const file of goneFiles) {
    await assert.rejects(() => fs.access(path.join(root, file)), { code: 'ENOENT' }, `${file} 应已删除`);
  }

  const indexCss = await read('apps/web/src/styles/index.css');
  assert.doesNotMatch(indexCss, /home-sop\.css|home-positioning\.css/);

  const guideCss = await read('apps/web/src/styles/guide.css');
  assert.doesNotMatch(guideCss, /\.architecture-lab\b|lab-fit-button|\.lab-/);

  const homeFocus = await read('apps/web/src/styles/home-focus.css');
  assert.doesNotMatch(homeFocus, /\.home-v1\b|\.home-v2\b|home-split-hero|home-book-hero|home-hero-message|home-entry-actions|home-directory-jump/);

  const layoutCss = await read('apps/web/src/styles/layout.css');
  assert.doesNotMatch(layoutCss, /\.real-workspace\b|\.real-cases\b|\.real-findings\b|\.real-stage\b|\.real-rail\b/);
  assert.match(layoutCss, /main\.pt-cases|main\.pt-work/);
});

test('中风险文案已同步：ASSIST_LLM 与 REAL-DATA 说明', async () => {
  const app = await read('apps/web/src/app/App.tsx');
  assert.doesNotMatch(app, /DeepSeek|gpt-4o-mini/i);
  assert.match(app, /ASSIST_LLM|OpenAI 兼容/);

  const product = await read('PRODUCT.md');
  assert.doesNotMatch(product, /DeepSeek|gpt-4o-mini/i);
  assert.match(product, /ASSIST_LLM|OpenAI 兼容|实时/);

  const prototype = await read('docs/product/PROTOTYPE.md');
  assert.doesNotMatch(prototype, /DeepSeek|gpt-4o-mini/i);
  assert.match(prototype, /ASSIST_LLM|OpenAI 兼容|未配置/);

  const realData = await read('docs/product/REAL-DATA-WORKSPACE.md');
  assert.doesNotMatch(realData, /\/work\/real|没有连接内网实时API/);
  assert.match(realData, /\/cases|\/work|实时|ASSIST_LLM|OpenAI 兼容/);
});

test('未使用的 CatalogJump 已移除', async () => {
  const guide = await read('apps/web/src/pages/home/GuideHomeSections.tsx');
  assert.doesNotMatch(guide, /CatalogJump|home-directory-jump/);
});
