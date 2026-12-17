import test from 'node:test';
import assert from 'node:assert/strict';
import { createLangfuseClient, parseIo, normalizeObservation, buildTrace, traceSummary } from '../../services/api/langfuse-client.mjs';
import { toolNamesOfTrace } from '../../services/api/message-text.mjs';

const options = { baseUrl: 'http://langfuse.test', publicKey: 'pk-lf-test', secretKey: 'sk-lf-test', timeoutMs: 500, retries: 1, retryDelayMs: 1 };

// 可编程的假fetch：按调用顺序返回预设响应，并记录每次请求。
function fakeFetch(responses) {
  const calls = [];
  let index = 0;
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    const next = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (next instanceof Error) throw next;
    return {
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      json: async () => next.body,
      text: async () => JSON.stringify(next.body ?? ''),
    };
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}
const page = (data, cursor) => ({ status: 200, body: { data, meta: cursor ? { cursor } : {} } });

test('翻页跟随meta.cursor直到缺失，空data带cursor仍继续', async () => {
  const fetchImpl = fakeFetch([
    page([{ id: 'o1' }], 'c1'),
    page([], 'c2'),
    page([{ id: 'o2' }]),
  ]);
  const client = createLangfuseClient({ ...options, fetchImpl });
  const rows = await client.listObservations({ traceId: 't1', fields: 'core,basic,io' });
  assert.deepEqual(rows.map((r) => r.id), ['o1', 'o2']);
  assert.equal(fetchImpl.calls.length, 3);
  assert(fetchImpl.calls[0].url.includes('/api/public/v2/observations?'));
  assert(fetchImpl.calls[0].url.includes('traceId=t1'));
  assert(fetchImpl.calls[0].url.includes('fields=core%2Cbasic%2Cio'));
  assert(fetchImpl.calls[1].url.includes('cursor=c1'));
  assert(fetchImpl.calls[2].url.includes('cursor=c2'));
  assert(!fetchImpl.calls[0].url.includes('cursor='));
});

test('使用BasicAuth，密钥不出现在URL', async () => {
  const fetchImpl = fakeFetch([page([])]);
  const client = createLangfuseClient({ ...options, fetchImpl });
  await client.listObservations({});
  const { url, init } = fetchImpl.calls[0];
  const expected = 'Basic ' + Buffer.from('pk-lf-test:sk-lf-test').toString('base64');
  assert.equal(init.headers.Authorization, expected);
  assert(!url.includes('sk-lf-test'));
  assert(!url.includes('pk-lf-test'));
});

test('401归类为凭据错误且不重试，报错不含密钥', async () => {
  const fetchImpl = fakeFetch([{ status: 401, body: { message: 'unauthorized' } }]);
  const client = createLangfuseClient({ ...options, fetchImpl });
  await assert.rejects(client.listObservations({}), (error) => {
    assert.equal(error.kind, 'auth');
    assert(!error.message.includes('sk-lf-test'));
    return true;
  });
  assert.equal(fetchImpl.calls.length, 1);
});

test('404归类为接口不存在，提示核对版本', async () => {
  const fetchImpl = fakeFetch([{ status: 404, body: {} }]);
  const client = createLangfuseClient({ ...options, fetchImpl });
  await assert.rejects(client.listObservations({}), (error) => error.kind === 'not-found' && /v4/.test(error.message));
});

test('429与5xx按次数重试后成功', async () => {
  const fetchImpl = fakeFetch([{ status: 429, body: {} }, { status: 503, body: {} }, page([{ id: 'o1' }])]);
  const client = createLangfuseClient({ ...options, retries: 2, fetchImpl });
  const rows = await client.listObservations({});
  assert.equal(rows.length, 1);
  assert.equal(fetchImpl.calls.length, 3);
});

test('重试耗尽后报可重试错误', async () => {
  const fetchImpl = fakeFetch([{ status: 503, body: {} }]);
  const client = createLangfuseClient({ ...options, retries: 1, fetchImpl });
  await assert.rejects(client.listObservations({}), (error) => error.kind === 'unavailable' && error.retryable === true);
  assert.equal(fetchImpl.calls.length, 2);
});

test('网络失败与超时归类为network', async () => {
  const client = createLangfuseClient({ ...options, fetchImpl: fakeFetch([new TypeError('fetch failed')]) });
  await assert.rejects(client.listObservations({}), (error) => error.kind === 'network' && error.retryable === true);
  const abort = new Error('aborted');
  abort.name = 'AbortError';
  const timedOut = createLangfuseClient({ ...options, fetchImpl: fakeFetch([abort]) });
  await assert.rejects(timedOut.listObservations({}), (error) => error.kind === 'timeout');
});

test('health返回版本，filter参数JSON编码', async () => {
  const fetchImpl = fakeFetch([{ status: 200, body: { status: 'OK', version: '4.83.0' } }, page([])]);
  const client = createLangfuseClient({ ...options, fetchImpl });
  assert.equal((await client.health()).version, '4.83.0');
  const filter = [{ type: 'string', column: 'sessionId', operator: '=', value: 's-1' }];
  await client.listObservations({ filter });
  assert(fetchImpl.calls[1].url.includes('filter=' + encodeURIComponent(JSON.stringify(filter))));
});

test('parseIo解析v4的JSON字符串输入输出，普通文本保留原文', () => {
  assert.deepEqual(parseIo('{"messages": [{"type": "human", "content": "你好"}]}'), { messages: [{ type: 'human', content: '你好' }] });
  assert.equal(parseIo('纯文本输出'), '纯文本输出');
  assert.equal(parseIo('123'), '123');
  assert.equal(parseIo('true'), 'true');
  assert.equal(parseIo(null), null);
  assert.equal(parseIo(undefined), undefined);
  const object = { a: 1 };
  assert.equal(parseIo(object), object);
});

const rootRow = {
  id: 'root-1', traceId: 't-1', parentObservationId: null, isRootObservation: true,
  type: 'AGENT', name: 'host-agent', level: 'DEFAULT', statusMessage: '',
  startTime: '2026-11-26T19:59:52.829Z', endTime: '2026-11-26T20:00:02.242Z',
  latency: 9.413, sessionId: 's-1', userId: '', environment: 'default', projectId: 'p-1',
};
const childRow = {
  id: 'gen-1', traceId: 't-1', parentObservationId: 'root-1', isRootObservation: false,
  type: 'GENERATION', name: 'model-call', level: 'ERROR', statusMessage: 'boom',
  startTime: '2026-11-26T19:59:53.000Z', endTime: '2026-11-26T19:59:54.000Z',
  latency: 1, sessionId: 's-1', environment: 'default', projectId: 'p-1',
};

test('normalizeObservation解析io字符串并保留全部原始字段', () => {
  const normalized = normalizeObservation({ ...childRow, input: '{"messages": []}', output: '"完成"', metadata: '{"k":1}' });
  assert.deepEqual(normalized.input, { messages: [] });
  assert.equal(normalized.output, '完成');
  assert.deepEqual(normalized.metadata, { k: 1 });
  assert.equal(normalized.id, 'gen-1');
  assert.equal(normalized.level, 'ERROR');
  assert.equal(normalized.parentObservationId, 'root-1');
  assert.equal(normalized.statusMessage, 'boom');
});

test('buildTrace用根记录重建Trace，输入输出与导出结构一致', () => {
  const root = normalizeObservation({ ...rootRow, input: '{"messages": [{"type": "human", "content": "任务"}]}', output: '{"messages": [{"type": "ai", "content": "答复"}]}' });
  const trace = buildTrace([normalizeObservation(childRow), root]);
  assert.equal(trace.id, 't-1');
  assert.equal(trace.sessionId, 's-1');
  assert.equal(trace.name, 'host-agent');
  assert.equal(trace.timestamp, rootRow.startTime);
  assert.equal(trace.latency, 9.413);
  assert.deepEqual(trace.input, { messages: [{ type: 'human', content: '任务' }] });
  assert.deepEqual(trace.output, { messages: [{ type: 'ai', content: '答复' }] });
  assert.equal(trace.observations.length, 2);
});

test('没有根记录时退回最早observation，缺失字段不伪造', () => {
  const trace = buildTrace([normalizeObservation(childRow)]);
  assert.equal(trace.id, 't-1');
  assert.equal(trace.name, 'model-call');
  assert.equal(trace.timestamp, childRow.startTime);
  assert.equal(trace.latency, null);
  assert.equal(trace.input, undefined);
});

test('traceSummary与导出摘要同构：正文全文保留、错误计数、时间倒序键、工具名链', () => {
  const long = 'x'.repeat(1000);
  const root = normalizeObservation({ ...rootRow, input: { messages: [{ type: 'human', content: long }] }, output: { messages: [{ type: 'ai', content: '短答复' }] } });
  const generation = normalizeObservation({
    ...childRow,
    output: '{"role":"assistant","content":"","tool_calls":[{"name":"open_app","args":{"appName":"Viewer"}}]}',
  });
  const trace = buildTrace([root, generation]);
  const summary = traceSummary(trace, { loops: [{ id: 'l1' }], unclassifiedIds: [] }, ['anomaly-x']);
  assert.equal(summary.id, 't-1');
  assert.equal(summary.sessionId, 's-1');
  assert.equal(summary.input, long);
  assert.equal('inputSummaryTruncated' in summary, false);
  assert.equal('outputSummaryTruncated' in summary, false);
  assert.deepEqual(summary.toolNames, ['open_app']);
  assert.equal(summary.observationCount, 2);
  assert.equal(summary.loopCount, 1);
  assert.equal(summary.generationCount, 1);
  assert.equal(summary.errorCount, 1);
  assert.equal(summary.warningCount, 0);
  assert.deepEqual(summary.caseIds, ['anomaly-x']);
  assert.deepEqual(summary.sources, ['langfuse']);
  assert.equal(summary.duration, 9.413);
});

test('toolNamesOfTrace：认内网顶层与导出 messages 两种 tool_calls 形态，按时间排序，TOOL 记录兜底', () => {
  const base = { traceId: 't-9', parentObservationId: null, isRootObservation: true, sessionId: 's-9', environment: 'default', projectId: 'p-1' };
  // 内网形态：GENERATION 输出顶层 tool_calls（{name,args}）
  const liveShape = toolNamesOfTrace({
    observations: [
      { ...base, id: 'g-2', type: 'GENERATION', startTime: '2026-12-01T00:00:02Z', output: { role: 'assistant', content: '', tool_calls: [{ name: 'open_app', args: {} }] } },
      { ...base, id: 'g-1', type: 'GENERATION', startTime: '2026-12-01T00:00:01Z', output: { role: 'assistant', content: '', tool_calls: [{ name: 'read_file', args: {} }] } },
    ],
  });
  assert.deepEqual(liveShape, ['read_file', 'open_app']);
  // 导出形态：GENERATION 输出 messages[].tool_calls（{function:{name}}）
  const exportShape = toolNamesOfTrace({
    observations: [
      { ...base, id: 'g-3', type: 'GENERATION', startTime: '2026-12-01T00:00:03Z', output: { messages: [{ role: 'assistant', content: '', tool_calls: [{ id: 'c1', function: { name: 'save_config', arguments: '{}' } }] }] } },
    ],
  });
  assert.deepEqual(exportShape, ['save_config']);
  // 无生成调用时回退 TOOL 记录名
  const fallback = toolNamesOfTrace({
    observations: [
      { ...base, id: 't-1', type: 'TOOL', name: 'mcp__pa__search_patients', startTime: '2026-12-01T00:00:01Z' },
    ],
  });
  assert.deepEqual(fallback, ['mcp__pa__search_patients']);
  assert.deepEqual(toolNamesOfTrace({ observations: [] }), []);
});
