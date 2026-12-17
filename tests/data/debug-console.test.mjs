import test from 'node:test';
import assert from 'node:assert/strict';
import { createDebugConsoleClient, DebugConsoleApiError } from '../../services/api/debug-console.mjs';
import { loadConfig } from '../../services/api/config.mjs';
import { localDataPlugin } from '../../services/api/plugin.mjs';

// 调试台只读代理：透传 191 部署的 /healthz 与 /api/console/state|mode-catalog。
// TDD 依据 docs/product/DEBUG-CONSOLE-INTEGRATION-PLAN.md Step 1。

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

// 临时替换全局 fetch，记录请求并返回可控响应。
function withFetch(impl, fn) {
  const original = globalThis.fetch;
  const calls = [];
  globalThis.fetch = (input, init) => {
    calls.push({ url: String(input), init });
    return impl(input, init);
  };
  return Promise.resolve(fn(calls)).finally(() => { globalThis.fetch = original; });
}

test('客户端按约定路径请求三个端点并解析JSON', async () => {
  await withFetch(() => jsonResponse({ status: 'ok' }), async calls => {
    const client = createDebugConsoleClient({ baseUrl: 'http://10.8.167.191:30423/ucopilot-debug/' });
    const health = await client.healthz();
    assert.equal(calls.at(-1).url, 'http://10.8.167.191:30423/ucopilot-debug/healthz');
    assert.equal(health.status, 'ok');
    // healthz 附带前端所需地址，不硬编码到前端：testtoolUrl（调试台页）与 chatUrl（聊天页 ?debug，跳转重跑用）。
    assert.equal(health.baseUrl, 'http://10.8.167.191:30423/ucopilot-debug');
    assert.equal(health.testtoolUrl, 'http://10.8.167.191:30423/ucopilot-debug/testtool');
    assert.equal(health.chatUrl, 'http://10.8.167.191:30423/ucopilot-ui?debug');

    await client.state();
    assert.equal(calls.at(-1).url, 'http://10.8.167.191:30423/ucopilot-debug/api/console/state');

    await client.modeCatalog();
    assert.equal(calls.at(-1).url, 'http://10.8.167.191:30423/ucopilot-debug/api/console/mode-catalog');
  });
});

test('错误分类：超时504、网络503、上游HTTP错误502', async () => {
  const client = createDebugConsoleClient({ baseUrl: 'http://127.0.0.1:9', timeoutMs: 10 });
  await withFetch(() => { const e = new Error('aborted'); e.name = 'AbortError'; return Promise.reject(e); }, async () => {
    const error = await client.state().then(() => null, e => e);
    assert(error instanceof DebugConsoleApiError);
    assert.equal(error.kind, 'timeout');
    assert.equal(error.statusCode, 504);
  });
  await withFetch(() => Promise.reject(new TypeError('fetch failed')), async () => {
    const error = await client.state().then(() => null, e => e);
    assert.equal(error.kind, 'network');
    assert.equal(error.statusCode, 503);
  });
  await withFetch(() => jsonResponse({ error: 'nope' }, 404), async () => {
    const error = await client.state().then(() => null, e => e);
    assert.equal(error.kind, 'unavailable');
    assert.equal(error.statusCode, 502);
    assert.match(error.message, /ucopilot-debug/);
  });
});

test('baseUrl 必填且须为 http(s)，尾斜杠已归一', () => {
  assert.throws(() => createDebugConsoleClient({}), /baseUrl/);
  assert.throws(() => createDebugConsoleClient({ baseUrl: '10.8.167.191:30423' }), /http/);
});

test('chatPageUrl 显式指定优先，缺省由 baseUrl 同源推导', async () => {
  await withFetch(() => jsonResponse({ status: 'ok' }), async () => {
    const explicit = createDebugConsoleClient({ baseUrl: 'http://10.8.167.191:30423/ucopilot-debug', chatPageUrl: 'http://10.8.167.191:30423/ucopilot-ui?debug&thread=t1' });
    assert.equal((await explicit.healthz()).chatUrl, 'http://10.8.167.191:30423/ucopilot-ui?debug&thread=t1');
    // 部署路径不同（无前缀）时仍按同源推导。
    const bare = createDebugConsoleClient({ baseUrl: 'http://10.8.167.191:30423' });
    assert.equal((await bare.healthz()).chatUrl, 'http://10.8.167.191:30423/ucopilot-ui?debug');
  });
});

test('loadConfig 读取 DEBUG_CONSOLE_URL（可选）与超时', () => {
  const withUrl = loadConfig({ DATA_SOURCE: 'export', DEBUG_CONSOLE_URL: 'http://10.8.167.191:30423/ucopilot-debug/' });
  assert.equal(withUrl.debugConsole.baseUrl, 'http://10.8.167.191:30423/ucopilot-debug');
  assert.equal(withUrl.debugConsole.timeoutMs, 8000);
  assert.equal(withUrl.debugConsole.chatPageUrl, '');
  const withChat = loadConfig({ DATA_SOURCE: 'export', DEBUG_CONSOLE_URL: 'http://10.8.167.191:30423/ucopilot-debug', CHAT_PAGE_URL: 'http://10.8.167.191:30423/ucopilot-ui?debug' });
  assert.equal(withChat.debugConsole.chatPageUrl, 'http://10.8.167.191:30423/ucopilot-ui?debug');
  const without = loadConfig({ DATA_SOURCE: 'export' });
  assert.equal(without.debugConsole.baseUrl, '');
  assert.throws(() => loadConfig({ DATA_SOURCE: 'export', DEBUG_CONSOLE_TIMEOUT_MS: 'x' }), /DEBUG_CONSOLE_TIMEOUT_MS/);
});

// —— plugin 路由（harness 模式与 plugin.test.mjs 一致）——
function harness(plugin) {
  let handler;
  const server = { middlewares: { use: fn => { handler = fn; } } };
  plugin.configureServer(server);
  return async (path, method = 'GET') => {
    const res = {
      statusCode: 200, headers: {}, body: '',
      setHeader(k, v) { this.headers[k] = v; },
      end(payload) { if (payload != null) this.body = String(payload); },
    };
    let passed = false;
    await handler({ url: path, method }, res, () => { passed = true; });
    let json = null;
    try { json = JSON.parse(res.body); } catch { /* 非JSON */ }
    return { status: res.statusCode, headers: res.headers, body: res.body, json, passed };
  };
}

const fakeStore = () => ({
  load: async () => ({ manifest: { mode: 'export' }, records: new Map(), cases: [] }),
  list: async () => ({ items: [], total: 0 }),
  sessions: async () => ({ items: [], total: 0 }),
  session: async () => null,
  detail: async () => null,
  raw: async () => null,
  guideExample: async () => null,
});

const fakeClient = (overrides = {}) => ({
  healthz: async () => ({ status: 'ok', baseUrl: 'http://10.8.167.191:30423/ucopilot-debug', testtoolUrl: 'http://10.8.167.191:30423/ucopilot-debug/testtool', chatUrl: 'http://10.8.167.191:30423/ucopilot-ui?debug' }),
  state: async () => ({ release: { published: true, version: 'v0003' }, drafts: [], versions: [] }),
  modeCatalog: async () => ({ modes: [{ name: 'default', override: 'none' }] }),
  ...overrides,
});

const exportConfig = { dataSource: 'export', langfuse: { baseUrl: '', publicKey: '', secretKey: '', timeoutMs: 15000, cacheTtlMs: 60000, projects: [] }, debugConsole: { baseUrl: '', timeoutMs: 8000 } };

test('plugin 透传三个调试台端点', async () => {
  const call = harness(localDataPlugin({ store: fakeStore(), config: exportConfig, debugConsole: fakeClient() }));
  const health = await call('/api/debug-console/healthz');
  assert.equal(health.status, 200);
  assert.equal(health.json.status, 'ok');
  assert.equal(health.json.testtoolUrl, 'http://10.8.167.191:30423/ucopilot-debug/testtool');
  assert.equal(health.json.chatUrl, 'http://10.8.167.191:30423/ucopilot-ui?debug');
  const state = await call('/api/debug-console/state');
  assert.equal(state.status, 200);
  assert.equal(state.json.release.version, 'v0003');
  const catalog = await call('/api/debug-console/mode-catalog');
  assert.equal(catalog.status, 200);
  assert.equal(catalog.json.modes[0].name, 'default');
});

test('未知路由404、非GET 405、未配置503', async () => {
  const call = harness(localDataPlugin({ store: fakeStore(), config: exportConfig, debugConsole: fakeClient() }));
  assert.equal((await call('/api/debug-console/nope')).status, 404);
  const post = await call('/api/debug-console/state', 'POST');
  assert.equal(post.status, 405);
  assert.equal(post.json.error, '调试台接口只允许只读GET请求。');
  const unconfigured = harness(localDataPlugin({ store: fakeStore(), config: exportConfig }));
  const missing = await unconfigured('/api/debug-console/state');
  assert.equal(missing.status, 503);
  assert.match(missing.json.error, /DEBUG_CONSOLE_URL/);
});

test('调试台错误映射状态码并带统一前缀', async () => {
  const timeoutError = new DebugConsoleApiError('调试台请求超时（8000ms）。', { kind: 'timeout' });
  const call = harness(localDataPlugin({ store: fakeStore(), config: exportConfig, debugConsole: fakeClient({ state: async () => { throw timeoutError; } }) }));
  const result = await call('/api/debug-console/state');
  assert.equal(result.status, 504);
  assert.match(result.json.error, /^调试台读取失败：/);
});

test('配置了 DEBUG_CONSOLE_URL 时 plugin 自动建客户端', async () => {
  const configured = { ...exportConfig, debugConsole: { baseUrl: 'http://10.8.167.191:30423/ucopilot-debug', timeoutMs: 8000 } };
  await withFetch(() => jsonResponse({ status: 'ok' }), async () => {
    const call = harness(localDataPlugin({ store: fakeStore(), config: configured }));
    const health = await call('/api/debug-console/healthz');
    assert.equal(health.status, 200);
    assert.equal(health.json.baseUrl, 'http://10.8.167.191:30423/ucopilot-debug');
  });
});
