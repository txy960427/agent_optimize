import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { localDataPlugin } from '../../services/api/plugin.mjs';
import { createExportStore } from '../../services/api/export-store.mjs';
import { LangfuseApiError } from '../../services/api/langfuse-client.mjs';
import { nestedSubagentA, asObservations } from './semantic-fixtures.mjs';

test('夹具Trace经导出store读取：detail携带语义树（嵌套子agent不拍平）', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'semantic-fixture-store-'));
  const rows = asObservations(nestedSubagentA());
  const rootRow = rows.find((r) => r.isRootObservation);
  await fs.writeFile(path.join(dir, 'fixture-nested.json'), JSON.stringify({
    traces: [{
      id: 'nestA', name: 'host-agent', sessionId: 's-nestA', timestamp: rootRow.startTime, latency: 30,
      input: rootRow.input, output: rootRow.output, observations: rows,
    }],
  }));
  const store = createExportStore(dir);
  const call = harness(localDataPlugin({ store }));
  const detail = await call('/api/local-data/traces/nestA');
  assert.equal(detail.status, 200);
  assert(detail.json.semanticTree, 'detail 应携带 semanticTree');
  const tree = detail.json.semanticTree;
  const agents = [];
  (function walk(n) {
    if (!n) return;
    if (n.kind === 'agent') agents.push(n);
    for (const s of n.steps ?? []) walk(s);
    for (const a of n.actions ?? []) walk(a.child);
    for (const c of n.children ?? []) walk(c);
    for (const x of n.sections ?? []) walk(x);
  })(tree);
  assert.deepEqual(agents.map((a) => a.name), ['host-agent', 'planning-subagent']);
  assert.equal(agents[0].steps.length, 2, '父agent步骤不含子agent循环');
  // 旧mapping字段保留（v1算法，含子agent锚点，供旧页面回退）；语义树才是步骤隔离的事实来源。
  assert.equal(detail.json.loops.length, 4);
  assert.equal(detail.json.mapping.version, 'langgraph-export-mapping-v1');
});

// 把 connect 中间件包成可await的调用，模拟 Vite 的 req/res。
function harness(plugin, store) {
  let handler;
  const server = { middlewares: { use: (fn) => { handler = fn; } } };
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

const fakeStore = (overrides = {}) => ({
  load: async () => ({ manifest: { mode: 'langfuse-live', traceCount: 3 }, records: new Map(), cases: [] }),
  list: async () => ({ items: [], total: 0 }),
  sessions: async () => ({ items: [], total: 0 }),
  session: async (id) => (id === 's1' ? { id, traces: [] } : null),
  detail: async (id) => (id === 't1' ? { id, observations: [] } : null),
  raw: async (id) => (id === 't1' ? { id: 't1', observations: [] } : null),
  guideExample: async () => null,
  ...overrides,
});

test('注入store时路由到该store，manifest反映数据来源', async () => {
  const call = harness(localDataPlugin({ store: fakeStore() }));
  const manifest = await call('/api/local-data/manifest');
  assert.equal(manifest.status, 200);
  assert.equal(manifest.json.mode, 'langfuse-live');
  const traces = await call('/api/local-data/traces?pageSize=2');
  assert.equal(traces.status, 200);
  assert.equal(traces.json.total, 0);
});

test('raw路由优先使用store.raw，缺失时404', async () => {
  const call = harness(localDataPlugin({ store: fakeStore() }));
  const raw = await call('/api/local-data/traces/t1/raw');
  assert.equal(raw.status, 200);
  assert.equal(raw.json.id, 't1');
  assert.equal((await call('/api/local-data/traces/none/raw')).status, 404);
  assert.equal((await call('/api/local-data/traces/none')).status, 404);
  assert.equal((await call('/api/local-data/sessions/none')).status, 404);
});

test('写方法405，未知路由404，非API路径放行', async () => {
  const call = harness(localDataPlugin({ store: fakeStore() }));
  assert.equal((await call('/api/local-data/traces', 'POST')).status, 405);
  assert.equal((await call('/api/local-data/nope')).status, 404);
  assert((await call('/other/path')).passed);
});

test('Langfuse错误按类型映射状态码：凭据502、网络503、超时504', async () => {
  const failing = (error) => fakeStore({ load: async () => { throw error; } });
  const auth = harness(localDataPlugin({ store: failing(new LangfuseApiError('凭据无效', { kind: 'auth', status: 401 })) }));
  assert.equal((await auth('/api/local-data/manifest')).status, 502);
  const network = harness(localDataPlugin({ store: failing(new LangfuseApiError('无法连接', { kind: 'network', retryable: true })) }));
  assert.equal((await network('/api/local-data/manifest')).status, 503);
  const timeout = harness(localDataPlugin({ store: failing(new LangfuseApiError('超时', { kind: 'timeout', retryable: true })) }));
  assert.equal((await timeout('/api/local-data/manifest')).status, 504);
});

test('错误响应不回显密钥', async () => {
  const secret = 'sk-lf-super-secret';
  const store = fakeStore({ load: async () => { throw new LangfuseApiError('凭据无效，请核对 .env 配置。', { kind: 'auth' }); } });
  const call = harness(localDataPlugin({ store, config: { langfuse: { secretKey: secret, publicKey: 'pk' } } }));
  const result = await call('/api/local-data/manifest');
  assert(!result.body.includes(secret));
});

test('data目录与.env禁止直接文件访问', async () => {
  const call = harness(localDataPlugin({ store: fakeStore() }));
  assert.equal((await call('/data/traces.json')).status, 403);
  assert.equal((await call('/@fs/F:/agent_optimize/data/traces.json')).status, 403);
});

test('?source=live|export 运行时切换数据源，默认跟随配置', async () => {
  const live = fakeStore({ load: async () => ({ manifest: { mode: 'langfuse-live', traceCount: 3 }, records: new Map(), cases: [] }) });
  const offline = fakeStore({ load: async () => ({ manifest: { mode: 'local-export', traceCount: 100 }, records: new Map(), cases: [] }) });
  const plugin = localDataPlugin({
    config: { dataSource: 'live', langfuse: {} },
    stores: { live, export: offline },
  });
  const call = harness(plugin);
  assert.equal((await call('/api/local-data/manifest')).json.mode, 'langfuse-live');
  assert.equal((await call('/api/local-data/manifest?source=export')).json.mode, 'local-export');
  assert.equal((await call('/api/local-data/manifest?source=live')).json.mode, 'langfuse-live');
  // source 参数只影响数据源选择，不透传给查询过滤。
  const sessions = await call('/api/local-data/sessions?source=export&pageSize=2');
  assert.equal(sessions.status, 200);
  // 非法 source 值明确报错，不静默回退。
  const bad = await call('/api/local-data/manifest?source=mock');
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /source/);
});

test('?project= 在 Langfuse 项目之间切换，未知项目 400，sources 不回显密钥', async () => {
  const alpha = fakeStore({ load: async () => ({ manifest: { mode: 'langfuse-live', traceCount: 1 }, records: new Map(), cases: [] }) });
  const beta = fakeStore({
    load: async () => ({ manifest: { mode: 'langfuse-live', traceCount: 9 }, records: new Map(), cases: [] }),
    sessions: async (query) => {
      assert.equal(query.get('project'), null);
      assert.equal(query.get('source'), null);
      return { items: [], total: 0 };
    },
  });
  const offline = fakeStore({ load: async () => ({ manifest: { mode: 'local-export', traceCount: 100 }, records: new Map(), cases: [] }) });
  const call = harness(localDataPlugin({
    config: {
      dataSource: 'live',
      langfuse: {
        publicKey: 'pk-default',
        secretKey: 'sk-default-secret',
        projects: [
          { id: 'aaaaaaa1', name: '10.8.166.7', publicKey: 'pk-default', secretKey: 'sk-default-secret', baseUrl: 'http://10.8.167.16:30000' },
          { id: 'bbbbbbb2', name: '10.8.166.79', publicKey: 'pk-other', secretKey: 'sk-other-secret', baseUrl: 'http://10.8.167.16:30000' },
        ],
      },
    },
    stores: { live: alpha, export: offline },
    liveStores: new Map([['aaaaaaa1', alpha], ['bbbbbbb2', beta]]),
  }));
  assert.equal((await call('/api/local-data/manifest')).json.traceCount, 1);
  assert.equal((await call('/api/local-data/manifest?source=live&project=bbbbbbb2')).json.traceCount, 9);
  assert.equal((await call('/api/local-data/manifest?source=export&project=bbbbbbb2')).json.mode, 'local-export');
  assert.equal((await call('/api/local-data/sessions?project=bbbbbbb2')).status, 200);
  const bad = await call('/api/local-data/manifest?project=nope');
  assert.equal(bad.status, 400);
  assert.match(bad.json.error, /project/);
  const sources = await call('/api/local-data/sources');
  assert.equal(sources.json.defaultProject, 'aaaaaaa1');
  assert.deepEqual(sources.json.projects.map(project => project.name), ['10.8.166.7', '10.8.166.79']);
  assert.equal(sources.body.includes('sk-other-secret'), false);
  assert.equal(sources.body.includes('pk-other'), false);
});

test('sources路由列出可用数据源与当前默认', async () => {
  const plugin = localDataPlugin({
    config: { dataSource: 'live', langfuse: {} },
    stores: { live: fakeStore(), export: fakeStore() },
  });
  const call = harness(plugin);
  const result = await call('/api/local-data/sources');
  assert.equal(result.status, 200);
  assert.equal(result.json.default, 'live');
  assert.deepEqual(result.json.available, ['live', 'export']);
});
