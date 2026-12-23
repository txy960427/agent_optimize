// 191 整轮视图测试夹具：模拟 v4 observations-first 接口的根记录/完整读取。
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

export const QUESTION = { messages: [{ type: 'human', content: '我现在有多少个任务' }] };
export const RESUME = { resume: { decisions: [{ type: 'approve' }] } };

export const rows = [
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

export function fakeClient() {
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
