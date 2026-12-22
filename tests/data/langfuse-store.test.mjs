import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createLangfuseStore } from '../../services/api/langfuse-store.mjs';
import { LangfuseApiError } from '../../services/api/langfuse-client.mjs';
import { manifestFields } from '@agent-optimize/shared/local-data-fields.mjs';

// —— 夹具：模拟内网 v4 observations-first 返回（io为JSON字符串），3条Trace、1个共享Session、1条无Session ——
const T1 = '2026-11-20T02:00:00.000Z', T2 = '2026-11-21T02:00:00.000Z', T3 = '2026-11-22T02:00:00.000Z';
const io = (value) => JSON.stringify(value);
const row = (over) => ({
  projectId: 'p1', environment: 'default', userId: '', version: '', statusMessage: '', level: 'DEFAULT',
  endTime: over.startTime, latency: 1, isRootObservation: false, ...over,
});
const rows = [
  row({ id: 'r1', traceId: 't1', parentObservationId: null, isRootObservation: true, type: 'AGENT', name: 'host-agent', startTime: T1, latency: 9.5, sessionId: 's1', input: io({ messages: [{ type: 'human', content: '打开应用' }] }), output: io({ messages: [{ type: 'ai', content: '已完成' }] }) }),
  row({ id: 'ba1', traceId: 't1', parentObservationId: 'r1', type: 'AGENT', name: 'SkillsMiddleware.before_agent', startTime: '2026-11-20T02:00:00.100Z', sessionId: 's1' }),
  row({ id: 'bm1', traceId: 't1', parentObservationId: 'r1', type: 'CHAIN', name: 'SkillsMiddleware.before_model', startTime: '2026-11-20T02:00:01.000Z', sessionId: 's1' }),
  row({ id: 'm1', traceId: 't1', parentObservationId: 'r1', type: 'CHAIN', name: 'model', startTime: '2026-11-20T02:00:02.000Z', sessionId: 's1' }),
  row({ id: 'g1', traceId: 't1', parentObservationId: 'm1', type: 'GENERATION', name: 'ChatOpenAI', startTime: '2026-11-20T02:00:02.100Z', sessionId: 's1', input: io({ messages: [{ type: 'human', content: '打开应用' }] }), output: io({ role: 'assistant', content: '我来打开应用。', tool_calls: [{ name: 'open_app', args: { appName: '影像查看器' }, id: 'call_1', type: 'tool_call' }] }) }),
  row({ id: 'am1', traceId: 't1', parentObservationId: 'r1', type: 'CHAIN', name: 'CopilotKitMiddleware.after_model', startTime: '2026-11-20T02:00:03.000Z', sessionId: 's1' }),
  row({ id: 'tc1', traceId: 't1', parentObservationId: 'r1', type: 'CHAIN', name: 'tools', startTime: '2026-11-20T02:00:04.000Z', sessionId: 's1' }),
  row({ id: 'aa1', traceId: 't1', parentObservationId: 'r1', type: 'AGENT', name: 'CopilotKitMiddleware.after_agent', startTime: '2026-11-20T02:00:09.000Z', sessionId: 's1' }),
  row({ id: 'r2', traceId: 't2', parentObservationId: null, isRootObservation: true, type: 'AGENT', name: 'host-agent', startTime: T2, latency: 4, sessionId: 's1', input: io({ messages: [{ type: 'human', content: '继续检查' }] }), output: io({ messages: [{ type: 'ai', content: '失败' }] }) }),
  row({ id: 'm2', traceId: 't2', parentObservationId: 'r2', type: 'CHAIN', name: 'model', startTime: '2026-11-21T02:00:01.000Z', sessionId: 's1' }),
  row({ id: 'g2', traceId: 't2', parentObservationId: 'm2', type: 'GENERATION', name: 'ChatOpenAI', level: 'ERROR', statusMessage: '模型调用失败', startTime: '2026-11-21T02:00:01.100Z', sessionId: 's1', output: io({ content: '报错' }) }),
  row({ id: 'r3', traceId: 't3', parentObservationId: null, isRootObservation: true, type: 'AGENT', name: 'host-agent', startTime: T3, latency: 2, sessionId: '', input: io({ messages: [{ type: 'human', content: '独立运行' }] }), output: io({ messages: [{ type: 'ai', content: '好的' }] }) }),
  row({ id: 'g3', traceId: 't3', parentObservationId: 'r3', type: 'GENERATION', name: '辅助调用', startTime: '2026-11-22T02:00:01.000Z', sessionId: '' }),
];

// 可编程假client：记录调用，支持 traceId / isRootObservation / id any-of 过滤、fields裁剪、metrics分组计数。
// 与真实 v4 一致：startTime 倒序返回，尊重 fromStartTime / toStartTime 窗口。
function fakeClient(extraRows = []) {
  const all = [...rows, ...extraRows];
  const calls = { list: 0, metrics: 0 };
  const matches = (r, filters = []) => filters.every((f) => {
    if (f.operator === 'any of') return f.value.includes(r[f.column]);
    // v4 未请求字段组时该列缺省：level 默认 DEFAULT，其余为空串。
    const actual = r[f.column] ?? (f.column === 'level' ? 'DEFAULT' : '');
    return String(actual) === String(f.value);
  });
  const inWindow = (r, params) =>
    (!params.fromStartTime || r.startTime >= params.fromStartTime) &&
    (!params.toStartTime || r.startTime <= params.toStartTime);
  const shape = (r, fields) => {
    const groups = (fields ?? '').split(',');
    const copy = { ...r };
    if (!groups.includes('io')) { delete copy.input; delete copy.output; delete copy.metadata; }
    if (!groups.includes('basic')) { delete copy.name; delete copy.level; delete copy.statusMessage; delete copy.sessionId; delete copy.userId; }
    return copy;
  };
  return {
    calls,
    async listObservations(params = {}) {
      calls.list += 1;
      let selected = all;
      if (params.traceId) selected = selected.filter((r) => r.traceId === params.traceId);
      if (params.sessionId) selected = selected.filter((r) => r.sessionId === params.sessionId);
      if (params.userId) selected = selected.filter((r) => r.userId === params.userId);
      if (params.isRootObservation != null) selected = selected.filter((r) => r.isRootObservation === params.isRootObservation);
      if (params.filter) selected = selected.filter((r) => matches(r, params.filter));
      selected = selected.filter((r) => inWindow(r, params));
      selected = [...selected].sort((a, b) => b.startTime.localeCompare(a.startTime));
      if (params.maxRows != null) selected = selected.slice(0, params.maxRows);
      return selected.map((r) => shape(r, params.fields));
    },
    async metrics(query) {
      calls.metrics += 1;
      // 真实 v4 实例禁止按高基数 traceId 分组（400）；夹具同样拒绝，防止实现依赖不存在的能力。
      if (query.dimensions?.some((d) => ['traceId', 'sessionId', 'id', 'userId'].includes(d.field))) {
        throw new LangfuseApiError('高基数维度不允许分组', { kind: 'bad-request', status: 400 });
      }
      const selected = rows.filter((r) => matches(r, query.filters ?? []));
      return [{ count_count: selected.length }];
    },
    // fields=core,basic 的轻量全量行：无 io，用于窗口内逐Trace计数。
    async listCoreObservations(params = {}) {
      calls.list += 1;
      return all.filter((r) => inWindow(r, params)).map((r) => { const { input, output, metadata, ...rest } = r; return rest; });
    },
  };
}

async function fixtureCases() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'langfuse-store-test-'));
  await fs.writeFile(path.join(dir, 'anomaly-2-tool-arg-mismatch.json'), JSON.stringify({
    anomaly_id: 'anomaly-2-tool-arg-mismatch', summary: '工具参数案例', sop_conclusion: { note: '参考' },
    traces: [{ id: 't1', observations: [] }],
  }));
  return dir;
}

const NOW = new Date('2026-11-27T00:00:00.000Z').getTime();
async function makeStore(overrides = {}) {
  const client = fakeClient();
  const dataDirectory = await fixtureCases();
  const store = createLangfuseStore({ client, dataDirectory, now: () => NOW, ...overrides });
  return { store, client, dataDirectory };
}

test('manifest与前端契约字段一致，mode为langfuse-live，统计来自API', async () => {
  const { store } = await makeStore();
  const { manifest } = await store.load();
  assert.deepEqual(Object.keys(manifest).sort(), [...manifestFields].sort());
  assert.equal(manifest.mode, 'langfuse-live');
  assert.equal(manifest.traceCount, 3);
  assert.equal(manifest.sessionCount, 1);
  assert.equal(manifest.tracesWithoutSession, 1);
  assert.equal(manifest.observationCount, rows.length);
  assert.equal(manifest.errorCount, 1);
  assert.equal(manifest.caseCount, 1);
  assert.equal(manifest.earliest, T1);
  assert.equal(manifest.latest, T3);
  assert.deepEqual(manifest.conflicts, []);
});

test('列表摘要含循环数/模型数/错误数，分页不重不漏，时间倒序', async () => {
  const { store } = await makeStore();
  const page = await store.list(new URLSearchParams({ pageSize: '2' }));
  assert.equal(page.total, 3);
  assert.equal(page.pages, 2);
  assert.deepEqual(page.items.map((t) => t.id), ['t3', 't2']);
  const page2 = await store.list(new URLSearchParams({ pageSize: '2', page: '2' }));
  assert.deepEqual(page2.items.map((t) => t.id), ['t1']);
  const t1 = page2.items[0];
  assert.equal(t1.loopCount, 1);
  assert.equal(t1.generationCount, 1);
  assert.equal(t1.observationCount, 8);
  assert.equal(t1.input, '打开应用');
  assert.equal(t1.output, '已完成');
  assert.equal(t1.duration, 9.5);
  assert.deepEqual(t1.caseIds, ['anomaly-2-tool-arg-mismatch']);
  const t2 = page.items.find((t) => t.id === 't2');
  assert.equal(t2.errorCount, 1);
  assert(page.items.every((t) => !('observations' in t)));
});

test('ID精确查询、ERROR过滤、UTC+8日期过滤与案例过滤', async () => {
  const { store } = await makeStore();
  const byId = await store.list(new URLSearchParams({ q: 't2', mode: 'session' }));
  assert.equal(byId.total, 1);
  const bySession = await store.list(new URLSearchParams({ q: 's1', mode: 'session' }));
  assert.equal(bySession.total, 2);
  const errors = await store.list(new URLSearchParams({ status: 'error' }));
  assert.deepEqual(errors.items.map((t) => t.id), ['t2']);
  // T2 = 11-21 02:00Z → UTC+8 为 11-21 10:00
  const day = await store.list(new URLSearchParams({ from: '2026-11-21', to: '2026-11-21' }));
  assert.deepEqual(day.items.map((t) => t.id), ['t2']);
  const byCase = await store.list(new URLSearchParams({ case: 'anomaly-2-tool-arg-mismatch' }));
  assert.deepEqual(byCase.items.map((t) => t.id), ['t1']);
});

test('关键词命中显示字段与片段，覆盖范围如实声明', async () => {
  const { store } = await makeStore();
  const hit = await store.list(new URLSearchParams({ q: '打开应用', mode: 'keyword', scope: 'summary' }));
  assert.equal(hit.total, 1);
  assert.equal(hit.items[0].id, 't1');
  assert(hit.items[0].match.snippet.includes('打开应用'));
  assert(hit.coverage.scanned > 0);
  assert.equal(hit.coverage.timezone, 'Asia/Shanghai');
  const miss = await store.list(new URLSearchParams({ q: '不存在的词-xyz', mode: 'keyword', scope: 'summary' }));
  assert.equal(miss.total, 0);
});

test('scope=all有界扫描Observation原文并声明扫描上限', async () => {
  const { store } = await makeStore({ maxObservationScan: 5 });
  // 按时间倒序：t3(2条)未命中、t2(3条)命中，预算恰好耗尽；t1未扫描，声明截断。
  const hit = await store.list(new URLSearchParams({ q: '模型调用失败', mode: 'keyword', scope: 'all' }));
  assert.equal(hit.total, 1);
  assert.equal(hit.items[0].id, 't2');
  assert.match(hit.items[0].match.field, /^observation:g2\./);
  assert.equal(hit.coverage.truncated, true);
  assert.equal(hit.coverage.scanned, 5);
  // 预算充足时命中更深的Trace；只在子记录出现的词不能被根记录预过滤排除。
  const { store: ample } = await makeStore({ maxObservationScan: 50 });
  const deep = await ample.list(new URLSearchParams({ q: '影像查看器', mode: 'keyword', scope: 'all' }));
  assert.equal(deep.total, 1);
  assert.equal(deep.items[0].id, 't1');
  assert.match(deep.items[0].match.field, /^observation:g1\./);
  assert.equal(deep.coverage.truncated, false);
  assert.equal(deep.coverage.scanned, 13);
});

test('会话聚合保留完整轮次，无Session的Trace独立成组', async () => {
  const { store } = await makeStore();
  const sessions = await store.sessions(new URLSearchParams({ group: 'sessions' }));
  assert.equal(sessions.total, 1);
  assert.equal(sessions.items[0].sessionId, 's1');
  assert.equal(sessions.items[0].traceCount, 2);
  assert.equal(sessions.items[0].errorCount, 1);
  assert.equal(sessions.items[0].input, '打开应用');
  const unassigned = await store.sessions(new URLSearchParams({ group: 'unassigned' }));
  assert.equal(unassigned.total, 1);
  assert.equal(unassigned.items[0].id, 't3');
  const detail = await store.session('s1');
  assert.deepEqual(detail.traces.map((t) => t.id), ['t1', 't2']);
  assert.equal(await store.session('no-such-session'), null);
});

test('sessionForLocate：按type=GENERATION过滤补工具名链，缓存命中不重复拉取', async () => {
  const { store, client } = await makeStore();
  const located = await store.sessionForLocate('s1');
  assert.deepEqual(located.traces.map((t) => t.id), ['t1', 't2']);
  // t1 的生成记录带 open_app 调用；t2 的生成输出无 tool_calls，链为空（空数组下游不渲染 toolChain）。
  assert.deepEqual(located.traces.find((t) => t.id === 't1').toolNames, ['open_app']);
  assert.deepEqual(located.traces.find((t) => t.id === 't2').toolNames, []);
  // 首次：会话根记录1次 + GENERATION过滤1次。
  const fetched = client.calls.list;
  assert.equal(fetched >= 2, true);
  // ttl内二次调用：会话缓存与链缓存都命中，不再发请求，结果一致。
  const again = await store.sessionForLocate('s1');
  assert.deepEqual(again.traces.find((t) => t.id === 't1').toolNames, ['open_app']);
  assert.equal(client.calls.list, fetched);
  assert.equal(await store.sessionForLocate('no-such-session'), null);
});

test('sessionForLocate：生成记录拉取失败时降级为无链，不阻断定位', async () => {
  const client = fakeClient();
  const baseList = client.listObservations.bind(client);
  client.listObservations = async (params = {}) => {
    if (params.filter) throw new LangfuseApiError('过滤拉取失败', { kind: 'unavailable', status: 503, retryable: true });
    return baseList(params);
  };
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), now: () => NOW });
  const located = await store.sessionForLocate('s1');
  assert.deepEqual(located.traces.map((t) => t.id), ['t1', 't2']);
  // 降级：链为空数组（根记录里没有生成调用），但会话与其余信号照常返回。
  assert.deepEqual(located.traces[0].toolNames, []);
});

test('Trace详情：原文归一化、映射守恒、来源指纹与同Session关联', async () => {
  const { store } = await makeStore();
  const trace = await store.detail('t1');
  assert.equal(trace.observations.length, 8);
  const g1 = trace.observations.find((o) => o.id === 'g1');
  assert.deepEqual(g1.output.tool_calls[0].args, { appName: '影像查看器' });
  assert.deepEqual(trace.rawInput, { messages: [{ type: 'human', content: '打开应用' }] });
  assert.equal(trace.loops.length, 1);
  assert.deepEqual(trace.loops[0].modelIds, ['g1']);
  const mapped = [...trace.mapping.requestIds, ...trace.mapping.deliveryIds, ...trace.mapping.containerIds, ...trace.mapping.unclassifiedIds, ...trace.loops.flatMap((l) => Object.values(l.phaseRecords).flat())];
  assert.equal(new Set(mapped).size, 8);
  assert.equal(mapped.length, 8);
  assert(trace.mapping.requestIds.includes('ba1'));
  assert(trace.mapping.deliveryIds.includes('aa1'));
  assert.equal(trace.source.platform, '内网 Langfuse v4 API');
  assert.match(trace.source.fingerprint, /^[0-9a-f]{64}$/);
  assert.deepEqual(trace.related.map((t) => t.id), ['t2']);
  assert.equal(trace.caseReferences.length, 1);
  assert.equal(trace.caseReferences[0].analysis.note, '参考');
  assert.equal(await store.detail('no-such-trace'), null);
});

test('详情错误数=完整读取实数，并回写会话列表，消除外有内无', async () => {
  // 窗口外的Trace：窗口统计不含它（errorCount=0），但完整读取有1个ERROR埋点。
  const old = row({ id: 'rX', traceId: 'tX', parentObservationId: null, isRootObservation: true, type: 'AGENT', name: 'host-agent', startTime: '2026-10-05T02:00:00.000Z', latency: 2, sessionId: 'sX', input: io({ messages: [{ type: 'human', content: '历史异常运行' }] }), output: io({ messages: [{ type: 'ai', content: '失败' }] }) });
  const oldErr = row({ id: 'gX', traceId: 'tX', parentObservationId: 'rX', type: 'GENERATION', name: 'ChatOpenAI', level: 'ERROR', statusMessage: '历史调用失败', startTime: '2026-10-05T02:00:01.000Z', sessionId: 'sX', output: io({ content: '报错' }) });
  const client = fakeClient([old, oldErr]);
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), now: () => NOW });
  const before = await store.session('sX');
  assert.equal(before.traces[0].errorCount, 0, '窗口统计不含历史Trace，根记录阶段无错误信息');
  const detail = await store.detail('tX');
  assert.equal(detail.errorCount, 1, '详情以完整读取实数为准');
  assert.equal(detail.warningCount, detail.observations.filter((o) => o.level === 'WARNING').length);
  // 回写后：同会话列表与聚合口径同步为实数（存储内摘要被修正）。
  const loaded = await store.load();
  const known = loaded.summaries.find((s) => s.id === 'tX');
  if (known) assert.equal(known.errorCount, 1, '窗口内摘要应被详情实数回写');
  const t2 = await store.detail('t2');
  assert.equal(t2.errorCount, 1);
  const after = await store.session('s1');
  assert.equal(after.traces.find((t) => t.id === 't2').errorCount, 1);
});

test('raw返回API重建的原始结构，指纹稳定', async () => {
  const { store } = await makeStore();
  const raw = await store.raw('t1');
  assert.equal(raw.id, 't1');
  assert.equal(raw.observations.length, 8);
  const a = await store.detail('t1');
  const b = await store.detail('t1');
  assert.equal(a.source.fingerprint, b.source.fingerprint);
});

test('首次加载快速返回根记录列表，逐Trace统计后台补齐', async () => {
  const client = fakeClient();
  let releaseCore;
  const coreGate = new Promise((resolve) => { releaseCore = resolve; });
  const baseCore = client.listCoreObservations.bind(client);
  client.listCoreObservations = async (params) => { await coreGate; return baseCore(params); };
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), now: () => NOW });
  // core统计被阻塞时，load仍应在根记录就绪后返回。
  const loaded = await store.load();
  assert.equal(loaded.manifest.traceCount, 3);
  assert.equal(loaded.summaries.find((s) => s.id === 't2').errorCount, 0, '统计未就绪时不伪造错误数');
  assert.equal(loaded.statsPending, true);
  releaseCore();
  await store.statsReady;
  const refreshed = await store.load();
  assert.equal(refreshed.summaries.find((s) => s.id === 't2').errorCount, 1);
  assert.equal(refreshed.summaries.find((s) => s.id === 't1').loopCount, 1);
  assert.equal(refreshed.manifest.observationCount, rows.length);
  assert.equal(refreshed.statsPending, false);
});

test('TTL内复用缓存，过期后先返回旧窗口并在后台重新拉取', async () => {
  let current = NOW;
  const client = fakeClient();
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), cacheTtlMs: 60000, now: () => current });
  await store.load();
  const listCalls = client.calls.list;
  await store.load();
  assert.equal(client.calls.list, listCalls, 'TTL内不应重复拉取');
  current += 60001;
  const stale = await store.load();
  assert.equal(stale.stale, true, '过期后应立刻返回上一份窗口');
  assert(client.calls.list > listCalls, '过期后应在后台重新拉取');
  const fresh = await store.load();
  assert.equal(fresh.stale, undefined, '刷新完成后的下一次读取不再标记为旧数据');
});

test('打开会话不拉取整段时间窗口', async () => {
  let current = NOW;
  const calls = [];
  const client = fakeClient();
  const original = client.listObservations.bind(client);
  client.listObservations = async (params) => {
    calls.push({ sessionId: params.sessionId ?? '', traceId: params.traceId ?? '', root: params.isRootObservation === true });
    return original(params);
  };
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), cacheTtlMs: 60000, now: () => current });
  const opened = await store.session('s1');
  assert.deepEqual(opened.traces.map((t) => t.id), ['t1', 't2']);
  assert.equal(calls.some((c) => c.root && !c.sessionId && !c.traceId), false, '打开会话不应拉取默认窗口的全部根记录');
  const reads = client.calls.list;
  await store.session('s1');
  assert.equal(client.calls.list, reads, 'TTL内重复打开同一会话不再请求');
  await store.load();
  current += 60001;
  const before = calls.length;
  const again = await store.session('s1');
  assert.deepEqual(again.traces.map((t) => t.id), ['t1', 't2']);
  assert.equal(calls.length, before, '窗口里已有的会话过期后仍直接返回');
});

test('Trace详情不拉取整段时间窗口，仍带回同会话的其他运行', async () => {
  const calls = [];
  const client = fakeClient();
  const original = client.listObservations.bind(client);
  client.listObservations = async (params) => {
    calls.push({ sessionId: params.sessionId ?? '', traceId: params.traceId ?? '', root: params.isRootObservation === true });
    return original(params);
  };
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), now: () => NOW });
  const trace = await store.detail('t1');
  assert.deepEqual(trace.related.map((t) => t.id), ['t2']);
  assert.equal(trace.caseReferences.length, 1);
  assert.equal(calls.some((c) => c.root && !c.sessionId && !c.traceId), false);
});

test('按 Session ID 查询不顺带拉取默认窗口', async () => {
  const old = row({ id: 'r9', traceId: 't9', parentObservationId: null, isRootObservation: true, type: 'AGENT', name: 'host-agent', startTime: '2026-10-01T02:00:00.000Z', latency: 1, sessionId: 's9', input: io({ messages: [{ type: 'human', content: '历史运行' }] }), output: io({ messages: [{ type: 'ai', content: '历史回复' }] }) });
  const calls = [];
  const client = fakeClient([old]);
  const original = client.listObservations.bind(client);
  client.listObservations = async (params) => {
    calls.push({ sessionId: params.sessionId ?? '', traceId: params.traceId ?? '' });
    return original(params);
  };
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), now: () => NOW });
  const found = await store.sessions(new URLSearchParams({ sid: 's9' }));
  assert.equal(found.total, 1);
  assert.equal(found.coverage.identityLookup, true);
  assert.equal(calls.every((c) => c.sessionId === 's9'), true);
});

test('窗口过期后列表先返回已有结果，刷新被挡住时也不等待', async () => {
  let current = NOW;
  let gate = null;
  const client = fakeClient();
  const original = client.listObservations.bind(client);
  client.listObservations = async (params) => {
    if (gate && params.isRootObservation && !params.sessionId && !params.traceId) await gate;
    return original(params);
  };
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), cacheTtlMs: 60000, now: () => current });
  const first = await store.sessions(new URLSearchParams());
  current += 60001;
  let release;
  gate = new Promise((resolve) => { release = resolve; });
  const second = await store.sessions(new URLSearchParams());
  assert.equal(second.coverage.stale, true);
  assert.equal(second.total, first.total);
  release();
  gate = null;
  const third = await store.sessions(new URLSearchParams());
  assert.equal(third.coverage.stale, undefined);
});

test('guideExample从实时Trace中提取工具参数片段', async () => {
  const { store } = await makeStore();
  const example = await store.guideExample();
  assert.equal(example.traceId, 't1');
  assert.equal(example.observationId, 'g1');
  assert.equal(example.toolName, 'open_app');
  assert.equal(example.argumentValue, '影像查看器');
  assert.equal(example.fieldPath, 'observation:g1.output.tool_calls[0].args.appName');
});

test('默认窗口锚定最近有数据的3天（UTC+8日界），不做90天全量拉取', async () => {
  const { store } = await makeStore();
  const loaded = await store.load();
  // 夹具最新数据 T3=2026-11-22T02:00Z（UTC+8为11-22 10:00），窗口应为 11-20 00:00(+8) → 11-23 00:00(+8)
  assert.equal(loaded.window.fromStartTime, '2026-11-19T16:00:00.000Z');
  assert.equal(loaded.window.toStartTime, '2026-11-22T16:00:00.000Z');
  assert.equal(loaded.window.days, 3);
  assert.equal(loaded.window.anchorDay, '2026-11-22');
  assert.equal(loaded.manifest.traceCount, 3, '3个活跃日的数据都在窗口内');
});

test('更早的历史数据不进入默认窗口，但可按days扩大或from/to显式查询', async () => {
  const old = row({ id: 'r9', traceId: 't9', parentObservationId: null, isRootObservation: true, type: 'AGENT', name: 'host-agent', startTime: '2026-10-01T02:00:00.000Z', latency: 1, sessionId: 's9', input: io({ messages: [{ type: 'human', content: '历史运行' }] }), output: io({ messages: [{ type: 'ai', content: '历史回复' }] }) });
  const client = fakeClient([old]);
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), now: () => NOW });
  const base = await store.list(new URLSearchParams());
  assert.deepEqual(base.items.map((t) => t.id), ['t3', 't2', 't1'], '默认窗口不含10月的数据');
  const wide = await store.list(new URLSearchParams({ days: '90' }));
  assert.equal(wide.total, 4);
  assert(wide.items.some((t) => t.id === 't9'));
  const custom = await store.list(new URLSearchParams({ from: '2026-10-01', to: '2026-10-02' }));
  assert.deepEqual(custom.items.map((t) => t.id), ['t9']);
});

test('显式时间窗超过默认锚点窗口时直接按用户窗口向API查询', async () => {
  const { store, client } = await makeStore();
  const before = client.calls.list;
  await store.list(new URLSearchParams({ from: '2026-11-20', to: '2026-11-21' }));
  assert(client.calls.list > before, '用户改窗口应触发新的API查询而非复用默认缓存');
  const page = await store.list(new URLSearchParams({ from: '2026-11-20', to: '2026-11-21' }));
  assert.deepEqual(page.items.map((t) => t.id), ['t2', 't1']);
  assert.equal(page.coverage.window.fromStartTime, '2026-11-19T16:00:00.000Z');
});

test('userId精确过滤（导出与实时同构），空userId如实为空', async () => {
  const urow = row({ id: 'r5', traceId: 't5', parentObservationId: null, isRootObservation: true, type: 'AGENT', name: 'host-agent', startTime: T3, latency: 1, sessionId: 's5', userId: 'u-42', input: io({ messages: [{ type: 'human', content: '带用户的运行' }] }), output: io({ messages: [{ type: 'ai', content: '好' }] }) });
  const client = fakeClient([urow]);
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), now: () => NOW });
  const byUser = await store.list(new URLSearchParams({ user: 'u-42' }));
  assert.deepEqual(byUser.items.map((t) => t.id), ['t5']);
  assert.equal(byUser.items[0].userId, 'u-42');
  assert.equal((await store.list(new URLSearchParams({ user: 'nobody' }))).total, 0);
  const base = await store.list(new URLSearchParams());
  assert.equal(base.items.find((t) => t.id === 't1').userId, '', '未记录userId时如实为空串');
});

test('关键词、Session ID、用户 ID 不受时间窗限制', async () => {
  const old = row({ id: 'r9', traceId: 't9', parentObservationId: null, isRootObservation: true, type: 'AGENT', name: 'host-agent', startTime: '2026-10-01T02:00:00.000Z', latency: 1, sessionId: 's9', userId: 'u-old', input: io({ messages: [{ type: 'human', content: '历史专属词' }] }), output: io({ messages: [{ type: 'ai', content: '历史回复' }] }) });
  const child = row({ id: 'g9', traceId: 't9', parentObservationId: 'r9', type: 'GENERATION', name: 'ChatOpenAI', level: 'ERROR', statusMessage: '窗口外的模型失败', startTime: '2026-10-01T02:00:01.000Z', sessionId: 's9', userId: 'u-old' });
  const client = fakeClient([old, child]);
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), now: () => NOW });
  const found = await store.sessions(new URLSearchParams({ sid: 's9' }));
  assert.equal(found.total, 1);
  assert.equal(found.items[0].sessionId, 's9');
  assert.equal(found.coverage.identityLookup, true);
  const dated = await store.sessions(new URLSearchParams({ sid: 's9', from: '2026-11-20', to: '2026-11-22' }));
  assert.equal(dated.total, 1);
  assert.equal(dated.items[0].sessionId, 's9');
  const week = await store.sessions(new URLSearchParams({ sid: 's9', days: '7' }));
  assert.equal(week.total, 1);
  const byUser = await store.sessions(new URLSearchParams({ user: 'u-old', from: '2026-11-20', to: '2026-11-22' }));
  assert.equal(byUser.total, 1);
  assert.equal(byUser.items[0].userId, 'u-old');
  const byWord = await store.sessions(new URLSearchParams({ q: '历史专属词', days: '7' }));
  assert.equal(byWord.total, 1);
  assert.equal(byWord.items[0].sessionId, 's9');
  const byChild = await store.sessions(new URLSearchParams({ q: '窗口外的模型失败', from: '2026-11-20', to: '2026-11-22' }));
  assert.equal(byChild.total, 1);
  const browse = await store.sessions(new URLSearchParams({ from: '2026-11-20', to: '2026-11-22' }));
  assert.equal(browse.items.some((item) => item.sessionId === 's9'), false);
});

test('关键词不限时间，但单次根记录扫描有上限', async () => {
  const old = row({ id: 'r9', traceId: 't9', parentObservationId: null, isRootObservation: true, type: 'AGENT', name: 'host-agent', startTime: '2026-10-01T02:00:00.000Z', latency: 1, sessionId: 's9', input: io({ messages: [{ type: 'human', content: '很老的词' }] }), output: io({ messages: [{ type: 'ai', content: '历史回复' }] }) });
  const client = fakeClient([old]);
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), maxIdentityRoots: 1, now: () => NOW });
  const page = await store.sessions(new URLSearchParams({ q: '很老的词' }));
  assert.equal(page.total, 0);
  assert.equal(page.coverage.truncated, true);
});

test('Session ID 查询的子记录不带输入输出，错误数仍在', async () => {
  const calls = [];
  const client = fakeClient();
  const original = client.listObservations.bind(client);
  client.listObservations = async (params) => {
    calls.push({ sessionId: params.sessionId ?? '', root: params.isRootObservation, fields: params.fields ?? '' });
    return original(params);
  };
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), now: () => NOW });
  const found = await store.sessions(new URLSearchParams({ sid: 's1', status: 'error' }));
  assert.equal(found.total, 1);
  assert.equal(found.items[0].errorCount > 0, true);
  assert.equal(calls.some((c) => c.sessionId === 's1' && c.root === true && c.fields.includes('io')), true);
  assert.equal(calls.some((c) => c.sessionId === 's1' && c.root === false && c.fields === 'core,basic'), true);
  assert.equal(calls.some((c) => c.root === false && c.fields.includes('io')), false);
});

test('换一个关键词复用已下载的根记录', async () => {
  const calls = [];
  const client = fakeClient();
  const original = client.listObservations.bind(client);
  client.listObservations = async (params) => {
    calls.push({ root: params.isRootObservation === true, traceId: params.traceId ?? '', sessionId: params.sessionId ?? '' });
    return original(params);
  };
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), now: () => NOW });
  const rootCalls = () => calls.filter((c) => c.root && !c.traceId && !c.sessionId).length;
  const first = await store.sessions(new URLSearchParams({ q: '打开应用' }));
  assert.equal(first.total, 1);
  const downloaded = rootCalls();
  assert.equal(downloaded > 0, true);
  const second = await store.sessions(new URLSearchParams({ q: '继续检查' }));
  assert.equal(second.total, 1);
  assert.equal(second.items[0].sessionId, 's1');
  assert.equal(rootCalls(), downloaded, '第二个关键词不应重新下载根记录');
});

test('关键词语料过期后先返回上一份', async () => {
  let current = NOW;
  let gate = null;
  const client = fakeClient();
  const original = client.listObservations.bind(client);
  client.listObservations = async (params) => {
    if (gate && params.isRootObservation && !params.sessionId && !params.traceId) await gate;
    return original(params);
  };
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), cacheTtlMs: 60000, now: () => current });
  const first = await store.sessions(new URLSearchParams({ q: '打开应用' }));
  assert.equal(first.total, 1);
  current += 60001;
  let release;
  gate = new Promise((resolve) => { release = resolve; });
  const second = await store.sessions(new URLSearchParams({ q: '继续检查' }));
  assert.equal(second.coverage.stale, true);
  assert.equal(second.total, 1);
  release();
  gate = null;
  const third = await store.sessions(new URLSearchParams({ q: '打开应用' }));
  assert.equal(third.coverage.stale, undefined);
  assert.equal(third.total, 1);
});

test('sid精确过滤Session，与关键词可组合', async () => {
  const { store } = await makeStore();
  const bySid = await store.list(new URLSearchParams({ sid: 's1' }));
  assert.deepEqual(bySid.items.map((t) => t.id), ['t2', 't1']);
  const combined = await store.sessions(new URLSearchParams({ sid: 's1', status: 'error' }));
  assert.equal(combined.total, 1);
  assert.equal(combined.items[0].sessionId, 's1');
  assert.equal((await store.list(new URLSearchParams({ sid: 'no-such' }))).total, 0);
});

test('sessions聚合同样应用时间窗与userId过滤', async () => {
  const { store } = await makeStore();
  const day = await store.sessions(new URLSearchParams({ from: '2026-11-22', to: '2026-11-22' }));
  assert.equal(day.total, 1);
  assert.equal(day.items[0].id, 't3');
});

test('API错误原样向上传递，不回退假数据', async () => {
  const failure = new LangfuseApiError('无法连接内网Langfuse', { kind: 'network', retryable: true });
  const client = {
    listObservations: async () => { throw failure; },
    listCoreObservations: async () => { throw failure; },
    metrics: async () => { throw failure; },
  };
  const store = createLangfuseStore({ client, dataDirectory: await fixtureCases(), now: () => NOW });
  await assert.rejects(store.load(), (error) => error === failure);
});

test('临时过滤：10.8.166.7 项目下不显示 taubench 开头的测试会话', async () => {
  const probeRow = row({
    id: 'r4', traceId: 't4', parentObservationId: null, isRootObservation: true, type: 'AGENT',
    name: 'host-agent', startTime: '2026-11-22T05:00:00.000Z', sessionId: 'taubench-probe-abc123',
    input: io({ messages: [{ type: 'human', content: '探针请求' }] }), output: io({ messages: [{ type: 'ai', content: '探针回复' }] }),
  });
  const roundRow = row({
    id: 'r5', traceId: 't5', parentObservationId: null, isRootObservation: true, type: 'AGENT',
    name: 'host-agent', startTime: '2026-11-22T06:00:00.000Z', sessionId: 'taubench-ff28bd12-r11',
    input: io({ messages: [{ type: 'human', content: '轮次测试' }] }), output: io({ messages: [{ type: 'ai', content: '完成' }] }),
  });
  const client = fakeClient([probeRow, roundRow]);
  const dataDirectory = await fixtureCases();
  const withConfig = (projectName) => createLangfuseStore({
    client, dataDirectory, now: () => NOW,
    config: { langfuse: { projectName } },
  });
  const other = await withConfig('10.8.166.79').sessions(new URLSearchParams());
  assert.equal(other.total, 4, '其他项目仍显示 taubench 会话');
  assert.ok(other.items.some((item) => item.sessionId === 'taubench-probe-abc123'));
  assert.ok(other.items.some((item) => item.sessionId === 'taubench-ff28bd12-r11'));
  const seven = await withConfig('10.8.166.7').sessions(new URLSearchParams());
  assert.equal(seven.total, 2, '10.8.166.7 下 taubench 会话被隐藏');
  assert.ok(!seven.items.some((item) => (item.sessionId ?? '').startsWith('taubench')));
  const searched = await withConfig('10.8.166.7').sessions(new URLSearchParams({ sid: 'taubench-probe-abc123' }));
  assert.equal(searched.total, 0, '按 sid 搜 taubench 会话也不显示');
});
