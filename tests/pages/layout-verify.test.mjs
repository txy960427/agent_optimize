// tests/pages/layout-verify.test.mjs — layout-audit --verify 数据断言的正式测试（第七步拆出）。
// 正常样本：构造满足全部 verifyReports 断言的最小报告集合（8 宽度档 × 阅读页 + home + cases）。
// 不合格样本：逐字段破坏（溢出、密度档、行长、跨页左缘、侧栏），断言 verifyReports 抛错——
// 保证 layout-audit --verify 对不合格输入仍以非零退出码失败。
import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyReports } from './layout-verify.mjs';

// 按宽度档生成期望的密度令牌（与页面 CSS 的四档规则一致）。
function density(width) {
  if (width >= 1600) return { densityTier: 'XL', densityUiZoom: '1' };
  if (width >= 1440) return { densityTier: 'L', densityUiZoom: '1' };
  if (width >= 1100) return { densityTier: 'L', densityUiZoom: '0.92' };
  if (width >= 760) return { densityTier: 'M', densityUiZoom: '0.9' };
  return { densityTier: 'S', densityUiZoom: '0.88' };
}

// 生成一条满足断言的测量报告；overrides 用于制造不合格样本。
function report(name, width, height, overrides = {}) {
  const wide = width >= 1100;
  const sidebar = name === 'home' || !wide
    ? { width: 0, visibility: 'hidden' }
    : { width: 232, visibility: 'visible' };
  return {
    name, width, height, overflow: false,
    ...density(width),
    title: { x: 120, y: 40, width: 800, height: 40, bottom: 80 },
    breadcrumb: { x: 120, y: 12, width: 300, height: 20, bottom: 32 },
    lead: { x: 120, y: 90, width: 860, height: 60, bottom: 150 },
    sidebar,
    main: { x: 120, y: 0, width: 1000, height, bottom: height },
    prose: { x: 120, y: 200, width: 860, height: 60, bottom: 260 },
    table: { x: 120, y: 300, width: 900, height: 100, bottom: 400 },
    actions: { x: 120, y: 500, width: 400, height: 48, bottom: 548 },
    hero: { x: 120, y: 100, width: 600, height: 300, bottom: 400 },
    preview: { x: 740, y: 100, width: 360, height: 300, bottom: 400 },
    ...overrides,
  };
}

// 正常样本：8 个断言宽度档 × 4 阅读页（跨页左缘一致），外加 home 与 cases 的代表视口。
function normalReports() {
  const widths = [1920, 1440, 1280, 1100, 900, 768, 390, 320];
  const heights = { 1920: 1080, 1440: 900, 1280: 720, 1100: 600, 900: 700, 768: 1024, 390: 844, 320: 740 };
  const reports = [];
  for (const w of widths) {
    for (const name of ['preface', 'course', 'outline', 'decision']) reports.push(report(name, w, heights[w]));
  }
  reports.push(report('home', 1440, 900));
  reports.push(report('home', 390, 844));
  reports.push(report('cases', 1440, 900));
  reports.push(report('cases', 390, 844));
  return reports;
}

test('正常样本通过 verifyReports 全部数据断言', () => {
  verifyReports(normalReports());
});

test('不合格样本：文档横向溢出必须失败', () => {
  const reports = normalReports();
  reports[0] = { ...reports[0], overflow: true };
  assert.throws(() => verifyReports(reports), /document overflow/);
});

test('不合格样本：密度档令牌错误必须失败', () => {
  const reports = normalReports();
  const i = reports.findIndex((r) => r.width === 1440 && r.name === 'preface');
  reports[i] = { ...reports[i], densityTier: 'S' };
  assert.throws(() => verifyReports(reports), /expected density tier L/);
});

test('不合格样本：阅读行长超出版心必须失败', () => {
  const reports = normalReports();
  const i = reports.findIndex((r) => r.name === 'outline');
  reports[i] = { ...reports[i], lead: { ...reports[i].lead, width: 1200 } };
  assert.throws(() => verifyReports(reports), /prose line length beyond measure/);
});

test('不合格样本：跨页左缘跳变必须失败', () => {
  const reports = normalReports();
  const i = reports.findIndex((r) => r.width === 1440 && r.name === 'course');
  reports[i] = { ...reports[i], title: { ...reports[i].title, x: 180 } };
  assert.throws(() => verifyReports(reports), /Cross-page prose left edge jumps/);
});

test('不合格样本：小屏侧栏未折叠必须失败', () => {
  const reports = normalReports();
  const i = reports.findIndex((r) => r.width === 390 && r.name === 'preface');
  reports[i] = { ...reports[i], sidebar: { width: 232, visibility: 'visible' } };
  assert.throws(() => verifyReports(reports), /sidebar occupies home or small screen/);
});
