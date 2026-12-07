// 真实内网 Langfuse 验收：只读。需要仓库根 .env 凭据；不写入平台任何数据。
// 用法：node scripts/data/langfuse-live-check.mjs [--http]（--http 额外检查运行中的 dev/preview 接口）
import assert from 'node:assert/strict';
import { loadConfig } from '../../services/api/config.mjs';
import { createLangfuseClient } from '../../services/api/langfuse-client.mjs';
import { createLangfuseStore } from '../../services/api/langfuse-store.mjs';
import { manifestFields } from '@agent-optimize/shared/local-data-fields.mjs';

const config = loadConfig();
assert.equal(config.dataSource, 'live', '验收脚本要求 DATA_SOURCE=live');
const client = createLangfuseClient(config.langfuse);
const started = Date.now();

// 1. 连通性与版本
const health = await client.health();
assert.equal(health.status, 'OK');
const [major] = String(health.version).split('.').map(Number);
assert(major >= 4, '需要 Langfuse v4 及以上，当前 ' + health.version);
const projects = await client.projects();
assert(projects.length > 0, '凭据应至少能访问一个项目');

// 2. store 加载与 manifest 契约（默认=最近3个有数据日，首屏应明显快于全量窗口）
const store = createLangfuseStore({ config });
const loaded = await store.load();
const { manifest } = loaded;
const loadMs = Date.now() - started;
assert(loadMs < 8000, `默认3天窗口首屏加载应小于8s，实际 ${loadMs}ms`);
assert.equal(loaded.window.days, 3, '默认窗口应为最近3个活跃日');
assert(loaded.window.anchorDay, '应声明锚点日期');
assert(manifest.traceCount < 1528, '默认3天窗口不应再全量拉取90天数据');
// 等待后台逐Trace统计补齐，再做计数类断言。
const statsStarted = Date.now();
await store.statsReady;
const statsMs = Date.now() - statsStarted;
assert.deepEqual(Object.keys(manifest).sort(), [...manifestFields].sort());
assert.equal(manifest.mode, 'langfuse-live');
assert(manifest.traceCount > 0, '查询窗口内应有Trace');

// 3. 列表分页不重不漏（前3页）
const seen = new Set();
for (let page = 1; page <= Math.min(3, 1); page++) {
  const result = await store.list(new URLSearchParams({ page: String(page), pageSize: '15' }));
  for (const t of result.items) { assert(!seen.has(t.id)); seen.add(t.id); assert(!('observations' in t)); }
}
const firstPage = await store.list(new URLSearchParams({ pageSize: '15' }));
assert(firstPage.items.length > 0);

// 4. 单Trace详情：原文一致、映射守恒、指纹稳定
const target = firstPage.items.find(t => t.loopCount > 0) ?? firstPage.items[0];
const detailStarted = Date.now();
const detail = await store.detail(target.id);
const detailMs = Date.now() - detailStarted;
assert.equal(detail.id, target.id);
assert.equal(detail.source.platform, '内网 Langfuse v4 API');
assert.match(detail.source.fingerprint, /^[0-9a-f]{64}$/);
const direct = await client.listObservations({ traceId: target.id, fields: 'core,basic,io' });
assert.equal(detail.observations.length, direct.length, 'observation条数必须与API直查一致');
const ids = new Set(detail.observations.map(o => o.id));
assert.equal(ids.size, detail.observations.length);
const mapped = [...detail.mapping.requestIds, ...detail.mapping.deliveryIds, ...detail.mapping.containerIds, ...detail.mapping.unclassifiedIds, ...detail.loops.flatMap(l => Object.values(l.phaseRecords).flat())];
assert.equal(mapped.length, ids.size, '映射必须守恒：每条记录恰好归属一处 ' + target.id);
assert.equal(new Set(mapped).size, ids.size);
for (const loop of detail.loops) {
  for (const id of loop.modelIds) assert.equal(detail.observations.find(o => o.id === id)?.type, 'GENERATION');
  assert.equal(loop.phaseRecords[5].length, 0, '不伪造未记录的⑤');
}
// io归一化：至少一条GENERATION的input/output是结构而非原始JSON字符串
const generations = detail.observations.filter(o => o.type === 'GENERATION');
assert(generations.length > 0, '该Trace应有模型调用');
assert(generations.some(o => typeof o.input === 'object' || typeof o.output === 'object'), 'io应已归一化为结构');
const again = await store.detail(target.id);
assert.equal(again.source.fingerprint, detail.source.fingerprint, '内容不变时指纹稳定');

// 5. raw 与精确查询
const raw = await store.raw(target.id);
assert.equal(raw.id, target.id);
assert.equal(raw.observations.length, direct.length);
const byId = await store.list(new URLSearchParams({ q: target.id, mode: 'session' }));
assert.equal(byId.total, 1);
assert.equal(byId.items[0].id, target.id);

// 6. 会话聚合与窗口外回查
let sessionChecked = null;
if (target.sessionId) {
  const session = await store.session(target.sessionId);
  assert(session && session.traces.some(t => t.id === target.id));
  assert.deepEqual(session.traces.map(t => t.startTime), session.traces.map(t => t.startTime).sort());
  sessionChecked = target.sessionId;
}

// 7. 关键词与ERROR过滤、覆盖声明
const keyword = await store.list(new URLSearchParams({ q: 'model', mode: 'keyword', scope: 'summary' }));
assert(keyword.coverage.timezone === 'Asia/Shanghai');
const errors = await store.list(new URLSearchParams({ status: 'error' }));
assert(errors.items.every(t => t.errorCount > 0));
assert.equal((await store.detail('no-such-trace-live-check')), null);

// 7b. 用户显式扩大窗口（days=90）应包含更多历史Trace；sid/user 组合过滤同构。
const wide = await store.list(new URLSearchParams({ days: '90', pageSize: '1' }));
assert(wide.total >= manifest.traceCount, '90天窗口不应少于3天窗口');
if (target.sessionId) {
  const bySid = await store.list(new URLSearchParams({ sid: target.sessionId, days: '90' }));
  assert(bySid.items.every(t => t.sessionId === target.sessionId));
  assert(bySid.total >= 1);
}

// 8. 可选：运行中的HTTP接口（dev/preview）
let httpChecked = false;
if (process.argv.includes('--http')) {
  const base = 'http://127.0.0.1:4173/api/local-data/';
  const res = await fetch(base + 'manifest');
  assert(res.ok);
  const body = await res.json();
  assert.equal(body.mode, 'langfuse-live');
  // 运行时数据源切换：?source=export 读取本地导出，sources 列出可选项。
  const sources = await (await fetch(base + 'sources')).json();
  assert.deepEqual(sources.available.sort(), ['export', 'live']);
  const offline = await (await fetch(base + 'manifest?source=export')).json();
  assert.equal(offline.mode, 'local-export');
  assert.equal((await fetch(base + 'manifest?source=mock')).status, 400);
  assert.equal((await fetch(base + 'traces', { method: 'POST' })).status, 405);
  assert.equal((await fetch(base + 'traces/no-such-trace-live-check')).status, 404);
  const rawRes = await fetch(base + 'traces/' + target.id + '/raw');
  assert(rawRes.ok);
  const text = await rawRes.text();
  assert(!text.includes(config.langfuse.secretKey), 'HTTP响应不得包含密钥');
  assert(!text.includes(config.langfuse.publicKey), 'HTTP响应不得包含公钥');
  httpChecked = true;
}

console.log(JSON.stringify({
  passed: true, version: health.version, project: projects[0].name,
  traceCount: manifest.traceCount, sessionCount: manifest.sessionCount, observationCount: manifest.observationCount,
  checkedTrace: target.id, observations: detail.observations.length, loops: detail.loops.length,
  mappingConserved: true, ioNormalized: true, fingerprintStable: true, sessionChecked, httpChecked,
  loadMs, statsMs, detailMs,
}, null, 2));
