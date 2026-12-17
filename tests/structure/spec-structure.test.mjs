// tests/structure/spec-structure.test.mjs — 规格目录结构测试（迁移第三步 TDD）。
// 断言四个模块的首版 spec.md、验收场景编号与变更 delta 齐备；场景正文只维护在 spec.md。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const read = (p) => readFileSync(path.join(root, p), 'utf8');

const modules = ['guide', 'trace-data', 'practice', 'assist'];

test('四个模块的首版 spec.md 存在且含职责与验收场景', () => {
  for (const m of modules) {
    const file = `specs/${m}/spec.md`;
    assert.equal(existsSync(path.join(root, file)), true, `${file} 必须存在`);
    const text = read(file);
    assert.match(text, /^# /m, `${file} 必须有中文一级标题`);
    assert.match(text, /## 验收场景/, `${file} 必须有验收场景节`);
    const ids = [...text.matchAll(/^### (\d+)/gm)].map((x) => Number(x[1]));
    assert.ok(ids.length >= 3, `${file} 验收场景至少 3 条，实际 ${ids.length}`);
    assert.deepEqual(ids, [...ids].sort((a, b) => a - b), `${file} 场景编号须递增`);
  }
});

test('PRD 第十八章 18 条场景在四个模块中全部有归属', () => {
  const claimed = new Set();
  for (const m of modules) {
    for (const match of read(`specs/${m}/spec.md`).matchAll(/PRD 场景 (\d+(?:、\d+)*)/g)) {
      for (const n of match[1].split('、')) claimed.add(Number(n));
    }
  }
  const missing = [];
  for (let i = 1; i <= 18; i++) if (!claimed.has(i)) missing.push(i);
  assert.deepEqual(missing, [], `PRD 场景未归属的编号：${missing.join('、') || '无'}`);
});

test('模块分工导读存在且覆盖四个模块与调试台归属', () => {
  const text = read('specs/docs/module-overview.md');
  for (const m of modules) assert.ok(text.includes(m), `导读必须提及 ${m}`);
  assert.match(text, /调试台/, '导读必须写明调试台归属');
});

test('本次变更的模块 delta 齐备', () => {
  for (const m of modules) {
    const file = `specs/changes/archive/2026-12-16-repo-migration/delta/${m}.md`;
    assert.equal(existsSync(path.join(root, file)), true, `${file} 必须存在`);
    assert.match(read(file), /## 新增/, `${file} 必须有新增节`);
  }
});

test('结构测试已迁入 tests/structure/，旧位置不再保留', () => {
  for (const f of ['layout.test.mjs', 'reading-follow.test.mjs', 'cleanup-hygiene.test.mjs']) {
    assert.equal(existsSync(path.join(root, 'tests/structure', f)), true, `tests/structure/${f} 必须存在`);
    assert.equal(existsSync(path.join(root, 'scripts/structure', f)), false, `scripts/structure/${f} 必须迁走`);
  }
});

test('页面检查已全部迁入 tests/pages/，旧位置仅留测量工具', () => {
  const moved = [
    'assist-common-editor-check.mjs', 'assist-node-editor-check.mjs', 'assist-settings-check.mjs',
    'assist-settings-preview-race-check.mjs', 'assist-source-storage-check.mjs', 'assist-sources-check.mjs',
    'guide-check.mjs',
    'guide-polish-check.mjs', 'home-check.mjs', 'migration-browser-acceptance.mjs',
    'object-map-stability-check.mjs', 'outline-core-check.mjs', 'playback-lifecycle-check.mjs',
    'preface-check.mjs', 'reading-check.mjs', 'real-workspace-check.mjs', 'sop-flow-check.mjs',
    'trace-workspace-check.mjs',
  ];
  for (const f of moved) {
    assert.equal(existsSync(path.join(root, 'tests/pages', f)), true, `tests/pages/${f} 必须存在`);
    assert.equal(existsSync(path.join(root, 'scripts/pages', f)), false, `scripts/pages/${f} 必须迁走`);
  }
  // layout-audit.mjs 第七步拆分 --verify，为测量工具，保留原位
  for (const f of ['layout-audit.mjs']) {
    assert.equal(existsSync(path.join(root, 'scripts/pages', f)), true, `scripts/pages/${f} 此阶段应保留`);
  }
});

test('决策图校验已迁入 tests/practice/，旧位置不再保留', () => {
  assert.equal(existsSync(path.join(root, 'tests/practice/verify-decision-graph.mts')), true, 'tests/practice/verify-decision-graph.mts 必须存在');
  assert.equal(existsSync(path.join(root, 'apps/web/scripts/verify-decision-graph.mts')), false, 'apps/web/scripts/verify-decision-graph.mts 必须迁走');
});

test('数据测试与夹具已迁入 tests/data/，旧位置不再保留', () => {
  assert.equal(existsSync(path.join(root, 'scripts/data')), false, 'scripts/data 必须整体迁走');
  const dir = path.join(root, 'tests/data');
  assert.equal(existsSync(dir), true, 'tests/data 必须存在');
  const files = readdirSync(dir);
  const tests = files.filter((f) => f.endsWith('.test.mjs'));
  assert.ok(tests.length >= 82, `tests/data 下 .test.mjs 至少 82 个，实际 ${tests.length}`);
  // 关键伴生产物：金样、夹具目录、共享夹具、3.2C 结构测试
  for (const f of ['trace-confirm-payload-golden.json', 'semantic-fixtures.mjs', 'trace-check-card-split.test.mjs']) {
    assert.equal(existsSync(path.join(dir, f)), true, `tests/data/${f} 必须存在`);
  }
  assert.equal(existsSync(path.join(dir, 'fixtures')), true, 'tests/data/fixtures 夹具目录必须存在');
});

test('layout-audit 的 --verify 断言已拆入正式测试', () => {
  assert.equal(existsSync(path.join(root, 'tests/pages/layout-verify.mjs')), true, 'tests/pages/layout-verify.mjs 断言模块必须存在');
  assert.equal(existsSync(path.join(root, 'tests/pages/layout-verify.test.mjs')), true, 'tests/pages/layout-verify.test.mjs 正式测试必须存在');
  const audit = read('scripts/pages/layout-audit.mjs');
  assert.match(audit, /layout-verify/, 'layout-audit.mjs --verify 必须调用拆出的断言模块');
  const pkg = JSON.parse(read('apps/web/package.json'));
  assert.match(pkg.scripts['test:unit'], /layout-verify\.test\.mjs/, 'layout-verify.test.mjs 必须注册进 test:unit');
});

test('根 test:unit 纯委托 apps/web，全部测试文件并入 apps/web 清单', () => {
  const rootPkg = JSON.parse(read('package.json'));
  assert.equal(
    rootPkg.scripts['test:unit'],
    'npm run test:unit --prefix apps/web',
    '根 test:unit 必须纯委托 apps/web，不得追加参数拼清单',
  );
  const unit = JSON.parse(read('apps/web/package.json')).scripts['test:unit'];
  const extra = [
    'tests/data/decision-desk-split.test.mjs',
    'tests/data/cascade-desk-split.test.mjs',
    'tests/data/assist-locate-mocks-split.test.mjs',
    'tests/data/session-cases-split.test.mjs',
    'tests/data/assist-preview-route.test.mjs',
    'tests/data/assist-settings-page-count.test.mjs',
    'tests/data/assist-panel-status.test.mjs',
    'tests/structure/spec-structure.test.mjs',
  ];
  for (const f of extra) {
    assert.ok(unit.includes('../../' + f), `apps/web test:unit 必须包含 ${f}，消除两处清单不同步`);
  }
});
