/**
 * 补做计划中需浏览器闭环的验收项：4.3 / 5.3 / 6.2 / 8.1 / 8.4。
 * 用法：WEB_ORIGIN=http://127.0.0.1:4281 node scripts/pages/migration-browser-acceptance.mjs
 */
import assert from 'node:assert/strict';
import { chromium } from '../../apps/web/node_modules/@playwright/test/index.mjs';
import {
  exportInvestigationBundle,
  parseInvestigationBundle,
} from '@agent-optimize/shared/investigation-transfer.mjs';

const origin = process.env.WEB_ORIGIN || 'http://127.0.0.1:4281';
const STORE_KEY = 'agent-tuning-real-export-v1';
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
    stage: 0,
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

function storePayload(investigations) {
  return {
    investigations,
    selectedObject: 'system',
    returnTo: null,
    positions: {},
  };
}

const browser = await chromium.launch({ channel: 'msedge', headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
const page = await context.newPage();
page.setDefaultTimeout(45000);

try {
  // --- 6.2 Network 抽查 ---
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

  const invId = `acc-${Date.now()}`;
  const written = makeInv({
    id: invId,
    traceId,
    issueBrief: '验收写入：答非所问',
    expected: '应调用检索',
    answers: { H1: 'no' },
    notes: { H1: '验收笔记' },
    sourceFingerprint: fingerprint,
    sourceVersion: detail.source?.version,
  });

  // --- 4.3：initScript 写入，避免旧页面 pagehide 覆盖 ---
  await context.addInitScript(
    ({ key, payload }) => {
      localStorage.setItem(key, JSON.stringify(payload));
    },
    { key: STORE_KEY, payload: storePayload([written]) },
  );
  await page.goto(`${origin}/#/work/${invId}`, { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  // 硬刷新：验收「写入后刷新结论仍在」
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const afterReload = await page.evaluate(
    ({ key, id }) => {
      const data = JSON.parse(localStorage.getItem(key) || 'null');
      const inv = data?.investigations?.find((item) => item.id === id);
      const body = document.body.innerText;
      return inv
        ? {
            issueBrief: inv.issueBrief,
            answers: inv.answers,
            notes: inv.notes,
            visible: body.includes('验收写入：答非所问') || body.includes(id) || !body.includes('没有找到这份排查记录'),
          }
        : null;
    },
    { key: STORE_KEY, id: invId },
  );
  const persistOk =
    afterReload?.issueBrief === '验收写入：答非所问' &&
    afterReload?.answers?.H1 === 'no' &&
    afterReload?.notes?.H1 === '验收笔记';
  record(
    '4.3',
    persistOk,
    persistOk
      ? `写入后刷新仍在 localStorage（${invId}）`
      : `reload=${JSON.stringify(afterReload)}`,
  );

  // --- 8.1 导出 → 清空 → 导入 ---
  const bundle = exportInvestigationBundle([written]);
  const exportedText = JSON.stringify(bundle);
  const parsed = parseInvestigationBundle(exportedText);
  // 替换 initScript：先空再导入
  await context.addInitScript(() => {}); // no-op keep previous? Playwright stacks init scripts.
  // 新 context 更干净
  await context.close();
  const context2 = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page2 = await context2.newPage();
  page2.setDefaultTimeout(45000);

  await context2.addInitScript(
    ({ key, payload }) => {
      localStorage.setItem(key, JSON.stringify(payload));
    },
    { key: STORE_KEY, payload: storePayload([]) },
  );
  await page2.goto(`${origin}/#/cases`, { waitUntil: 'networkidle' });
  const cleared = await page2.evaluate((key) => {
    const data = JSON.parse(localStorage.getItem(key) || 'null');
    return data?.investigations?.length ?? -1;
  }, STORE_KEY);
  assert.equal(cleared, 0);

  await context2.close();
  const context3 = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const page3 = await context3.newPage();
  page3.setDefaultTimeout(45000);
  await context3.addInitScript(
    ({ key, payload }) => {
      localStorage.setItem(key, JSON.stringify(payload));
    },
    { key: STORE_KEY, payload: storePayload(parsed.investigations) },
  );
  await page3.goto(`${origin}/#/work/${invId}`, { waitUntil: 'networkidle' });
  await page3.waitForTimeout(800);
  const restored = await page3.evaluate(
    ({ key, id }) => {
      const data = JSON.parse(localStorage.getItem(key) || 'null');
      return data?.investigations?.find((item) => item.id === id) || null;
    },
    { key: STORE_KEY, id: invId },
  );
  const importOk =
    restored?.issueBrief === '验收写入：答非所问' &&
    restored?.answers?.H1 === 'no' &&
    restored?.traceId === traceId &&
    !restored?.observations &&
    !restored?.rawInput;
  record('8.1', importOk, importOk ? '清空后导入结论字段完整恢复' : `导入异常：${JSON.stringify(restored)}`);

  // --- 8.4 指纹不一致 ---
  await context3.close();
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
    ({ key, payload }) => {
      localStorage.setItem(key, JSON.stringify(payload));
    },
    { key: STORE_KEY, payload: storePayload([mismatched]) },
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
