import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createLangfuseStore } from '../../services/api/langfuse-store.mjs';

// —— 191 形态夹具：每成员一条真实 Trace（轮头/续跑），经 store 真实查询路径 ——
const BASE = new Date('2026-12-20T02:00:00.000Z').getTime();
const at = (sec) => new Date(BASE + sec * 1000).toISOString();
const io = (v) => JSON.stringify(v);
const row = (over) => ({
  projectId: 'p5', environment: 'default', userId: '', version: '', statusMessage: '', level: 'DEFAULT',
  endTime: over.startTime, latency: 1, isRootObservation: false, metadata: {}, parentObservationId: null, ...over,
});

// 一个成员 = 9 条埋点：root + before_agent + before_model + model + generation + after_model + tools + tool + after_agent
function member(traceId, prefix, sessionId, startSec, { input, outputText, error = false } = {}) {
  const t = (d) => at(startSec + d);
  return [
    row({ id: prefix + '-r', traceId, sessionId, parentObservationId: null, isRootObservation: true, type: 'AGENT', name: 'host-agent', startTime: t(0), latency: 3,
      input: io(input), output: io({ messages: [{ type: 'ai', content: outputText }] }) }),
    row({ id: prefix + '-ba', traceId, sessionId, parentObservationId: prefix + '-r', type: 'AGENT', name: 'SkillsMiddleware.before_agent', startTime: t(0) }),
    row({ id: prefix + '-bm', traceId, sessionId, parentObservationId: prefix + '-r', type: 'CHAIN', name: 'SkillsMiddleware.before_model', startTime: t(1) }),
    row({ id: prefix + '-m', traceId, sessionId, parentObservationId: prefix + '-r', type: 'CHAIN', name: 'model', startTime: t(1) }),
    row({ id: prefix + '-g', traceId, sessionId, parentObservationId: prefix + '-m', type: 'GENERATION', name: 'ChatOpenAI', startTime: t(1),
      input: io({ messages: [{ role: 'user', content: '问' }] }),
      output: io({ role: 'assistant', content: '答', tool_calls: [{ name: 'mcp__job__query_jobs', args: {}, id: prefix + '-call', type: 'tool_call' }] }) }),
    row({ id: prefix + '-am', traceId, sessionId, parentObservationId: prefix + '-r', type: 'CHAIN', name: 'CopilotKitMiddleware.after_model', startTime: t(2) }),
    row({ id: prefix + '-t', traceId, sessionId, parentObservationId: prefix + '-r', type: 'CHAIN', name: 'tools', startTime: t(3) }),
    row({ id: prefix + '-tool', traceId, sessionId, parentObservationId: prefix + '-t', type: 'TOOL', name: 'mcp__job__query_jobs', startTime: t(3),
      level: error ? 'ERROR' : 'DEFAULT', statusMessage: error ? '工具失败' : '',
      input: io({ tool_call_id: prefix + '-call' }), output: io({ content: '结果' }) }),
    row({ id: prefix + '-aa', traceId, sessionId, parentObservationId: prefix + '-r', type: 'AGENT', name: 'CopilotKitMiddleware.after_agent', startTime: t(4) }),
  ];
}

const QUESTION = { messages: [{ type: 'human', content: '我现在有多少个任务' }] };
const RESUME = { resume: { decisions: [{ type: 'approve' }] } };
const rows = [
  // 会话 s1：一轮问答 = 3 条真实 Trace（轮头 + 两条续跑，续跑①带 ERROR）
  ...member('th', 'h', 's1', 0, { input: QUESTION, outputText: '我来帮你查询' }),
  ...member('tf1', 'f1', 's1', 10, { input: RESUME, outputText: '', error: true }),
  ...member('tf2', 'f2', 's1', 20, { input: RESUME, outputText: '当前总共有 33 个任务' }),
  // 会话 s2：干净单条
  ...member('ts', 's', 's2', 30, { input: { messages: [{ type: 'human', content: '你好' }] }, outputText: '你好呀' }),
  // 会话 s3：两轮问答（各含碎片），不能跨轮合并
  ...member('th1', 'a', 's3', 40, { input: { messages: [{ type: 'human', content: '第一问' }] }, outputText: '第一答' }),
  ...member('tf1r', 'a1', 's3', 45, { input: RESUME, outputText: '第一答完整' }),
  ...member('th2', 'b', 's3', 50, { input: { messages: [{ type: 'human', content: '第二问' }] }, outputText: '第二答' }),
  ...member('tf2r', 'b1', 's3', 55, { input: RESUME, outputText: '第二答完整' }),
  // 会话 s4：跨 UTC+8 日界（窗口边界）的一轮，另有一轮窗口外无关问答
  ...member('th4old', 'old', 's4', 30000, { input: { messages: [{ type: 'human', content: '窗口外旧问' }] }, outputText: '窗口外旧答' }),
  ...member('tf4old', 'old1', 's4', 30005, { input: RESUME, outputText: '窗口外旧答应' }),
  ...member('th4', 'w', 's4', 50390, { input: { messages: [{ type: 'human', content: '跨窗提问' }] }, outputText: '先查' }),
  ...member('tf4a', 'w1', 's4', 50395, { input: RESUME, outputText: '' }),
  ...member('tf4b', 'w2', 's4', 50405, { input: RESUME, outputText: '跨窗答案 42' }),
  // 会话 s5：没有轮头的孤儿续跑记录，保持独立单条
  ...member('torphan', 'orph', 's5', 70, { input: RESUME, outputText: '孤儿回答' }),
];

function fakeClient() {
  const matches = (r, filters = []) => filters.every((f) => {
    if (f.operator === 'any of') return f.value.includes(r[f.column]);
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
    async listObservations(params = {}) {
      let selected = rows;
      if (params.traceId) selected = selected.filter((r) => r.traceId === params.traceId);
      if (params.sessionId) selected = selected.filter((r) => r.sessionId === params.sessionId);
      if (params.isRootObservation != null) selected = selected.filter((r) => r.isRootObservation === params.isRootObservation);
      if (params.filter) selected = selected.filter((r) => matches(r, params.filter));
      selected = selected.filter((r) => inWindow(r, params));
      selected = [...selected].sort((a, b) => b.startTime.localeCompare(a.startTime));
      if (params.maxRows != null) selected = selected.slice(0, params.maxRows);
      return selected.map((r) => shape(r, params.fields));
    },
    async metrics(query) {
      const selected = rows.filter((r) => matches(r, query.filters ?? []));
      return [{ count_count: selected.length }];
    },
    async listCoreObservations(params = {}) {
      return rows.filter((r) => inWindow(r, params)).map((r) => { const { input, output, metadata, ...rest } = r; return rest; });
    },
  };
}

const NOW = new Date('2026-12-27T00:00:00.000Z').getTime();
const rowsOf = (...traces) => rows.filter((r) => traces.includes(r.traceId)).length;
async function makeStore(merged) {
  const dataDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'round-view-store-'));
  const config = merged ? { roundView: { enabled: true } } : undefined;
  const store = createLangfuseStore({ client: fakeClient(), dataDirectory, config, now: () => NOW });
  return { store };
}

test('合并模式会话列表：一律按轮计一条，不再出现轮次/续跑字段', async () => {
  const { store } = await makeStore(true);
  await store.load();
  await store.statsReady;
  const page = await store.sessions(new URLSearchParams({ group: 'sessions' }));
  const bySid = new Map(page.items.map((i) => [i.sessionId, i]));
  assert.equal(bySid.get('s1').traceCount, 1);
  assert.equal('roundCount' in bySid.get('s1'), false);
  assert.equal(bySid.get('s1').input, '我现在有多少个任务');
  assert.equal(bySid.get('s1').errorCount, 1);
  assert.equal(bySid.get('s2').traceCount, 1);
  assert.equal(bySid.get('s3').traceCount, 2);
  for (const item of page.items) assert.equal('roundCount' in item, false);
});

test('合并模式会话详情：窗口路径与直达路径都只给一条整轮运行', async () => {
  const { store } = await makeStore(true);
  await store.load();
  await store.statsReady;
  const session = await store.session('s1');
  assert.equal(session.traces.length, 1);
  const run = session.traces[0];
  assert.equal(run.id, 'th');
  assert.deepEqual(run.memberIds, ['th', 'tf1', 'tf2']);
  assert.equal(run.input, '我现在有多少个任务');
  assert.ok(run.output.includes('33 个任务'));
  assert.equal(run.errorCount, 1);
  assert.equal(run.observationCount, rowsOf('th', 'tf1', 'tf2'));
  assert.equal('roundKind' in run, false);

  // 新 store 不先拉窗口，走 pullSession 直达路径，同样合并。
  const { store: direct } = await makeStore(true);
  const directSession = await direct.session('s1');
  assert.equal(directSession.traces.length, 1);
  assert.equal(directSession.traces[0].id, 'th');
  assert.deepEqual(directSession.traces[0].memberIds, ['th', 'tf1', 'tf2']);
  assert.ok(directSession.traces[0].output.includes('33 个任务'));
  const two = await direct.session('s3');
  assert.deepEqual(two.traces.map((t) => t.id), ['th1', 'th2']);
  assert.deepEqual(two.traces.map((t) => t.memberIds), [['th1', 'tf1r'], ['th2', 'tf2r']]);
});

test('合并模式 detail：整轮完整拆解，任一并员 ID 反查到同一条，单条会话原样', async () => {
  const { store } = await makeStore(true);
  const d = await store.detail('th');
  const total = rowsOf('th', 'tf1', 'tf2');
  assert.equal(d.id, 'th');
  assert.equal(d.observations.length, total);
  assert.equal(new Set(d.observations.map((o) => o.id)).size, total);
  assert.equal(d.observations.find((o) => o.id === 'f1-tool').traceId, 'tf1');
  assert.equal(d.semanticTree.sections.length, 1);
  assert.equal(d.semanticTree.sections[0].steps.length, 3);
  assert.equal(d.mapping.loops.length, 3);
  assert.equal(d.observationCount, total);
  assert.ok(d.mapping.loops.every((l) => l.index >= 1));
  assert.ok(JSON.stringify(d.rawOutput).includes('33 个任务'));
  assert.ok(d.semanticTree.sections[0].steps[1].errorIds.includes('f1-tool'));

  const dm = await store.detail('tf1');
  assert.equal(dm.id, 'th');
  assert.deepEqual(dm.memberIds, ['th', 'tf1', 'tf2']);
  assert.equal(dm.source.fingerprint, d.source.fingerprint);

  const single = await store.detail('ts');
  assert.equal(single.id, 'ts');
  assert.equal(single.observations.length, rowsOf('ts'));
  assert.equal(single.semanticTree.sections[0].steps.length, 1);

  // 原始读取保持逐条真实 Trace。
  const rawHead = await store.raw('th');
  assert.equal(rawHead.observations.length, rowsOf('th'));
  const rawFrag = await store.raw('tf1');
  assert.equal(rawFrag.observations.length, rowsOf('tf1'));
  assert.equal(rawFrag.id, 'tf1');
});

test('合并模式搜索：关键词命中后段输出也能找到所属轮且只计一条', async () => {
  const { store } = await makeStore(true);
  const page = await store.sessions(new URLSearchParams({ q: '33 个任务', group: 'sessions' }));
  assert.equal(page.total, 1);
  assert.equal(page.items[0].sessionId, 's1');
  assert.equal(page.items[0].traceCount, 1);
});

test('跨时间窗：窗口只含后段碎片也能补齐整轮，且不纳入窗口外无关问答', async () => {
  const query = new URLSearchParams({ from: '2026-12-21', to: '2026-12-21' });
  const { store } = await makeStore(true);
  await store.load(false, query);
  await store.statsReady;
  const page = await store.sessions(new URLSearchParams({ from: '2026-12-21', to: '2026-12-21', group: 'sessions' }));
  assert.equal(page.total, 1);
  assert.equal(page.items[0].sessionId, 's4');
  assert.equal(page.items[0].traceCount, 1);
  const session = await store.session('s4');
  assert.equal(session.traces.length, 1);
  const run = session.traces[0];
  assert.equal(run.id, 'th4');
  assert.deepEqual(run.memberIds, ['th4', 'tf4a', 'tf4b']);
  assert.ok(run.output.includes('跨窗答案 42'));
  const d = await store.detail('th4');
  assert.equal(d.observations.length, rowsOf('th4', 'tf4a', 'tf4b'));
  assert.ok(JSON.stringify(d.rawOutput).includes('跨窗答案 42'));

  // 窗口只含前段（轮头 + 中段）时也应补齐到完整轮。
  const { store: headStore } = await makeStore(true);
  await headStore.load(false, new URLSearchParams({ from: '2026-12-20', to: '2026-12-20' }));
  await headStore.statsReady;
  const headSession = await headStore.session('s4');
  assert.equal(headSession.traces.length, 2);
  const full = headSession.traces.find((t) => t.id === 'th4');
  assert.deepEqual(full.memberIds, ['th4', 'tf4a', 'tf4b']);
  assert.ok(full.output.includes('跨窗答案 42'));
  const old = headSession.traces.find((t) => t.id === 'th4old');
  assert.deepEqual(old.memberIds, ['th4old', 'tf4old']);
});

test('合并模式按轮筛选与分页：1 条/1 条以上准确，翻页不重不漏', async () => {
  const { store } = await makeStore(true);
  const one = await store.sessions(new URLSearchParams({ group: 'sessions', traces: '1' }));
  const oneSids = one.items.map((item) => item.sessionId);
  assert.ok(oneSids.includes('s1'));
  assert.ok(oneSids.includes('s2'));
  assert.equal(oneSids.includes('s3'), false);
  assert.equal(oneSids.includes('s4'), false);
  const many = await store.sessions(new URLSearchParams({ group: 'sessions', traces: '1+' }));
  assert.ok(many.items.some((item) => item.sessionId === 's3' && item.traceCount === 2));
  assert.equal(many.items.some((item) => item.sessionId === 's1'), false);

  const all = await store.sessions(new URLSearchParams({ group: 'sessions', pageSize: '2' }));
  assert.equal(all.total, 5);
  const seen = [];
  for (let page = 1; page <= all.pages; page += 1) {
    const current = await store.sessions(
      new URLSearchParams({ group: 'sessions', pageSize: '2', page: String(page) }),
    );
    assert.equal(current.total, all.total);
    assert.equal(current.pages, all.pages);
    seen.push(...current.items.map((item) => item.sessionId));
  }
  assert.equal(seen.length, all.total);
  assert.equal(new Set(seen).size, seen.length);
});

test('孤儿续跑记录不并入其他轮次，保持独立单条可读', async () => {
  const { store } = await makeStore(true);
  const session = await store.session('s5');
  assert.equal(session.traces.length, 1);
  assert.equal(session.traces[0].id, 'torphan');
  assert.equal('memberIds' in session.traces[0], false);
  const d = await store.detail('torphan');
  assert.equal(d.id, 'torphan');
  assert.equal(d.observations.length, rowsOf('torphan'));
});

test('原始模式（默认关闭）：逐条真实 Trace，无合并字段与旧标签', async () => {
  const { store } = await makeStore(false);
  await store.load();
  await store.statsReady;
  const page = await store.sessions(new URLSearchParams({ group: 'sessions' }));
  const bySid = new Map(page.items.map((i) => [i.sessionId, i]));
  assert.equal(bySid.get('s1').traceCount, 3);
  assert.equal('roundCount' in bySid.get('s1'), false);
  const session = await store.session('s1');
  assert.deepEqual(session.traces.map((t) => t.id), ['th', 'tf1', 'tf2']);
  for (const t of session.traces) {
    assert.equal('roundKind' in t, false);
    assert.equal('roundHeadTraceId' in t, false);
    assert.equal('memberIds' in t, false);
  }
  const single = await store.detail('tf1');
  assert.equal(single.id, 'tf1');
  assert.equal(single.observations.length, rowsOf('tf1'));
});
