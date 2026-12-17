/**
 * 补做计划中需浏览器闭环的验收项：4.3 / 5.3 / 6.2 / 8.1 / 8.4。
 * 存储布局以现行产品为准：排查草稿只留会话内存（页面测试用
 * window.__AGENT_TUNING_SEED_INVESTIGATIONS__ 一次性注入）；已生成的排查记录
 * （stage≥3）经产品落库函数写 agent-tuning-settle-records-v1，刷新后仍可从原链接打开。
 * 用法：WEB_ORIGIN=http://127.0.0.1:4281 node tests/pages/migration-browser-acceptance.mjs
 */
import assert from 'node:assert/strict';
import { chromium } from '../../apps/web/node_modules/@playwright/test/index.mjs';
import {
  exportInvestigationBundle,
  parseInvestigationBundle,
} from '@agent-optimize/shared/investigation-transfer.mjs';

const origin = process.env.WEB_ORIGIN || 'http://127.0.0.1:4281';
const results = [];

function record(id, ok, detail) {
  results.push({ id, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${detail}`);
}

function makeInv(partial) {
  const now = new Date().toISOString();
  return {
    id: partial.id,
    traceId: partial.traceId,
    contrastIds: [],
    createdAt: now,
    updatedAt: now,
    stage: partial.stage ?? 0,
    loop: 1,
    phase: 3,
    method: 'keyword',
    keyword: '',
    symptom: partial.issueBrief || '',
    expected: partial.expected || '',
    issueBrief: partial.issueBrief || '',
    gateAnswer: '',
    checks: {},
    verdicts: { complete: '', precise: '', consistent: '' },
    notes: { complete: '', precise: '', consistent: '', ...(partial.notes || {}) },
    answers: partial.answers || {},
    selectionFault: {},
    decisionNotes: {},
    pending: '',
    candidateLoops: [],
    reviewRequired: false,
    verification: '',
    verificationResult: '',
    noIssue: false,
    history: [],
    sourceFingerprint: partial.sourceFingerprint,
    sourceVersion: partial.sourceVersion,
  };
}

const browser = await chromium.launch({ channel: 'msedge', headless: true });

try {
  // --- 6.2 Network 抽查 ---
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(45000);
  const secretNeedles = ['LANGFUSE_SECRET', 'ASSIST_LLM_KEY', 'LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY'];
  const captured = [];
  page.on('response', async (response) => {
    try {
      const url = response.url();
      if (!url.includes('/api/local-data/')) return;
      const text = await response.text();
      captured.push({ url, status: response.status(), text });
    } catch {
      /* ignore */
    }
  });

  await page.goto(`${origin}/#/cases`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  const leak = captured.flatMap((item) =>
    secretNeedles.filter((needle) => item.text.includes(needle)).map((needle) => `${item.url}:${needle}`),
  );
  record(
    '6.2-network',
    captured.length > 0 && leak.length === 0,
    captured.length
      ? leak.length
        ? `响应含敏感串：${leak.join(', ')}`
        : `抽查 ${captured.length} 条 /api/local-data 响应无密钥串`
      : '未捕获到 /api/local-data 响应',
  );

  const traces = await page.evaluate(async () => {
    const response = await fetch('/api/local-data/traces?pageSize=1&source=live');
    if (!response.ok) throw new Error(`traces ${response.status}`);
    return response.json();
  });
  assert.ok(traces.items?.length, '需要至少一条 live trace');
  const traceId = traces.items[0].id;
  const detail = await page.evaluate(async (id) => {
    const response = await fetch(`/api/local-data/traces/${encodeURIComponent(id)}?source=live`);
    if (!response.ok) throw new Error(`trace ${response.status}`);
    return response.json();
  }, traceId);
  const fingerprint = detail.source?.fingerprint;
  assert.ok(fingerprint, 'trace 需要 source.fingerprint');
  await context.close();

  const invId = `acc-${Date.now()}`;
  const written = makeInv({
    id: invId,
    traceId,
    stage: 3,
    issueBrief: '验收写入：答非所问',
    expected: '应调用检索',
    answers: { H1: 'no' },
    notes: { H1: '验收笔记' },
    sourceFingerprint: fingerprint,
    sourceVersion: detail.source?.version,
  });

  // --- 4.3：已生成的排查记录经产品落库函数写入，硬刷新后仍在且可从原链接打开 ---
  const context43 = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page43 = await context43.newPage();
  page43.setDefaultTimeout(45000);
  await page43.goto(`${origin}/#/cases`, { waitUntil: 'networkidle' });
  const savedOk = await page43.evaluate(async (inv) => {
    const mod = await import('/src/domain/settle-record-storage.ts');
    return mod.saveTraceRecord(inv);
  }, written);
  assert.ok(savedOk, '产品落库函数应写入 stage≥3 的已生成记录');
  await page43.goto(`${origin}/#/work/${invId}`, { waitUntil: 'networkidle' });
  await page43.waitForTimeout(800);
  // 硬刷新：验收「写入后刷新结论仍在」
  await page43.reload({ waitUntil: 'networkidle' });
  await page43.waitForTimeout(800);
  const afterReload = await page43.evaluate(({ id }) => {
    const data = JSON.parse(localStorage.getItem('agent-tuning-settle-records-v1') || 'null');
    const inv = data?.records ? Object.values(data.records).find((item) => item.id === id) : null;
    const body = document.body.innerText;
    return inv
      ? {
          issueBrief: inv.issueBrief,
          answers: inv.answers,
          notes: inv.notes,
          notFound: body.includes('没有找到这份排查记录'),
        }
      : null;
  }, { id: invId });
  const persistOk =
    afterReload?.issueBrief === '验收写入：答非所问' &&
    afterReload?.answers?.H1 === 'no' &&
    afterReload?.notes?.H1 === '验收笔记' &&
    !afterReload?.notFound;
  record(
    '4.3',
    persistOk,
    persistOk
      ? `已生成记录写入后刷新仍在（${invId}）`
      : `reload=${JSON.stringify(afterReload)}`,
  );
  await context43.close();

  // --- 8.1 导出 → 清空（全新 context）→ 导入 ---
  const bundle = exportInvestigationBundle([written]);
  const exportedText = JSON.stringify(bundle);
  const parsed = parseInvestigationBundle(exportedText);
  const context2 = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page2 = await context2.newPage();
  page2.setDefaultTimeout(45000);
  await context2.addInitScript(
    ({ inv }) => {
      window.__AGENT_TUNING_SEED_INVESTIGATIONS__ = [inv];
    },
    { inv: parsed.investigations[0] },
  );
  await page2.goto(`${origin}/#/work/${invId}`, { waitUntil: 'networkidle' });
  let restored = null;
  for (let attempt = 0; attempt < 20 && !restored; attempt++) {
    restored = await page2.evaluate((id) => {
      const list = window.__AGENT_TUNING_INVESTIGATIONS__ || [];
      return list.find((item) => item.id === id) || null;
    }, invId);
    if (!restored) await page2.waitForTimeout(250);
  }
  const importOk =
    restored?.issueBrief === '验收写入：答非所问' &&
    restored?.answers?.H1 === 'no' &&
    restored?.traceId === traceId &&
    !restored?.observations &&
    !restored?.rawInput;
  record('8.1', importOk, importOk ? '清空后导入结论字段完整恢复' : `导入异常：${JSON.stringify(restored)}`);
  await context2.close();

  // --- 8.4 指纹不一致 ---
  const mismatched = makeInv({
    id: `${invId}-fp`,
    traceId,
    issueBrief: '指纹冲突验收',
    expected: '应提示复核',
    answers: { H1: 'yes' },
    sourceFingerprint: 'definitely-not-matching-fingerprint',
    sourceVersion: detail.source?.version,
  });
  const context4 = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page4 = await context4.newPage();
  page4.setDefaultTimeout(45000);
  await context4.addInitScript(
    ({ inv }) => {
      window.__AGENT_TUNING_SEED_INVESTIGATIONS__ = [inv];
    },
    { inv: mismatched },
  );
  await page4.goto(`${origin}/#/work/${mismatched.id}`, { waitUntil: 'networkidle' });
  await page4.waitForTimeout(2000);
  const bodyText = await page4.locator('body').innerText();
  const fpWarned = /内容指纹与当前 Trace 不一致/.test(bodyText);
  record('8.4', fpWarned, fpWarned ? '页面出现指纹不一致提示' : `未看到指纹文案，snippet=${bodyText.slice(0, 240)}`);

  // --- 5.3 关 API ---
  await page4.route('**/api/**', (route) => route.abort('connectionfailed'));
  await page4.goto(`${origin}/#/cases`, { waitUntil: 'domcontentloaded' });
  await page4.waitForTimeout(1500);
  const failText = await page4.locator('body').innerText();
  await page4.goto(`${origin}/#/`, { waitUntil: 'domcontentloaded' });
  const pageOpen = (await page4.locator('body').count()) === 1;
  const clearFail = /暂时连不上数据服务|请确认 API|重试/.test(failText);
  record(
    '5.3',
    pageOpen && clearFail,
    pageOpen && clearFail
      ? '静态页可开；cases 展示明确连不上数据服务提示'
      : `pageOpen=${pageOpen} clearFail=${clearFail} snippet=${failText.slice(0, 180)}`,
  );
  await context4.close();
} catch (error) {
  record('browser-runner', false, String(error?.stack || error));
} finally {
  await browser.close();
}

const failed = results.filter((item) => !item.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exitCode = failed.length ? 1 : 0;
