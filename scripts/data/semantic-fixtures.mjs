// 语义树推导夹具：8类场景，全部使用 Langfuse v4 原始 observation 结构（与 langfuse-store.test.mjs 同构）。
// 命名与字段模拟真实内网 host-agent（LangGraph/deepagents）埋点；OTLP 场景语义放在 metadata。
const T = (s) => `2026-11-20T02:00:${String(s).padStart(2, '0')}.000Z`;
const io = (value) => value; // 夹具直接给结构化对象（normalizeObservation 之后的形态）

const obs = (traceId, over) => ({
  projectId: 'p1', environment: 'default', userId: '', version: '', statusMessage: '', level: 'DEFAULT',
  sessionId: 's-' + traceId, endTime: over.startTime, latency: 1, isRootObservation: false,
  metadata: {}, parentObservationId: null, ...over,
});

// 一次"决策模型调用"：输出 tool_calls 指向 callId；无 callId 则为最终回复。
function generation(traceId, id, parent, at, { callId, tool, args, text = '思考中', input } = {}) {
  return obs(traceId, {
    id, traceId, parentObservationId: parent, type: 'GENERATION', name: 'ChatOpenAI', startTime: T(at), model: 'qwen-max',
    input: input ?? { messages: [{ role: 'user', content: '任务' }] },
    output: callId
      ? { role: 'assistant', content: text, tool_calls: [{ name: tool, args: args ?? {}, id: callId, type: 'tool_call' }] }
      : { role: 'assistant', content: text },
  });
}
// 工具执行记录：输入带 tool_call_id（LangChain ToolMessage 形态），与决策调用形成因果对应。
function toolCall(traceId, id, parent, at, { callId, tool, args, result = 'ok', level = 'DEFAULT' } = {}) {
  return obs(traceId, {
    id, traceId, parentObservationId: parent, type: 'TOOL', name: tool, startTime: T(at), level,
    input: { tool_call_id: callId, args: args ?? {} },
    output: { content: result, tool_call_id: callId },
  });
}
// LangGraph 一轮：before_model → model(含GENERATION) → after_model → tools(含TOOL)
function lgTurn(traceId, prefix, parent, at, { callId, tool, args, result, extraGen } = {}) {
  const rows = [
    obs(traceId, { id: prefix + '-bm', traceId, parentObservationId: parent, type: 'CHAIN', name: 'SkillsMiddleware.before_model', startTime: T(at) }),
    obs(traceId, { id: prefix + '-m', traceId, parentObservationId: parent, type: 'CHAIN', name: 'model', startTime: T(at + 1) }),
    generation(traceId, prefix + '-g', prefix + '-m', at + 1, { callId, tool, args }),
    obs(traceId, { id: prefix + '-am', traceId, parentObservationId: parent, type: 'CHAIN', name: 'CopilotKitMiddleware.after_model', startTime: T(at + 2) }),
  ];
  if (extraGen) rows.push(...extraGen(prefix + '-m', at + 1));
  if (callId) {
    rows.push(obs(traceId, { id: prefix + '-t', traceId, parentObservationId: parent, type: 'CHAIN', name: 'tools', startTime: T(at + 3) }));
    rows.push(toolCall(traceId, prefix + '-tool', prefix + '-t', at + 3, { callId, tool, args, result }));
  }
  return rows;
}
const beforeAgent = (traceId, parent, at, name = 'SkillsMiddleware.before_agent') =>
  obs(traceId, { id: parent + '-ba-' + name, traceId, parentObservationId: parent, type: 'AGENT', name, startTime: T(at) });
const afterAgent = (traceId, parent, at, name = 'CopilotKitMiddleware.after_agent') =>
  obs(traceId, { id: parent + '-aa-' + name, traceId, parentObservationId: parent, type: 'AGENT', name, startTime: T(at) });
const root = (traceId, id, name, at, { type = 'AGENT', input, output } = {}) =>
  obs(traceId, {
    id, traceId, isRootObservation: true, type, name, startTime: T(at), latency: 30,
    input: input ?? { messages: [{ role: 'user', content: '用户请求' }] },
    output: output ?? { messages: [{ role: 'assistant', content: '最终回复' }] },
  });

// —— 场景1：单 agent 两轮（现网形态基线）——
export function singleAgent() {
  const t = 'single';
  return [
    root(t, 'r', 'host-agent', 0),
    beforeAgent(t, 'r', 0),
    ...lgTurn(t, 's1', 'r', 1, { callId: 'c1', tool: 'read_file', args: { path: '/a' }, result: '内容A' }),
    ...lgTurn(t, 's2', 'r', 10, { text: '完成' }),
    afterAgent(t, 'r', 20),
  ];
}

// —— 场景2：嵌套A —— tools 下 task 工具派发子 agent（deepagents 标准形态）
export function nestedSubagentA() {
  const t = 'nestA';
  const rows = [
    root(t, 'r', 'host-agent', 0),
    beforeAgent(t, 'r', 0),
    ...lgTurn(t, 'p1', 'r', 1, { callId: 'c1', tool: 'task', args: { subagent: 'planning', task: '做计划' }, result: '计划完成' }),
  ];
  // 子 agent 挂在 task 工具记录之下（子循环时间嵌在父派发工具的时间窗内）
  rows.push(obs(t, { id: 'sub', traceId: t, parentObservationId: 'p1-tool', type: 'AGENT', name: 'planning-subagent', startTime: T(4), endTime: T(9), latency: 5,
    input: { messages: [{ role: 'user', content: '做计划' }] }, output: { messages: [{ role: 'assistant', content: '计划完成' }] } }));
  rows.push(...lgTurn(t, 'k1', 'sub', 5, { callId: 'sc1', tool: 'search', result: '资料' }));
  rows.push(...lgTurn(t, 'k2', 'sub', 8, { text: '计划完成' }));
  rows.push(...lgTurn(t, 'p2', 'r', 15, { text: '汇总完成' }));
  rows.push(afterAgent(t, 'r', 20));
  // 父派发工具的时间窗覆盖整个子运行（真实埋点如此）
  const dispatch = rows.find((r) => r.id === 'p1-tool');
  dispatch.endTime = T(9); dispatch.latency = 6;
  const toolsBox = rows.find((r) => r.id === 'p1-t');
  toolsBox.endTime = T(9);
  return rows;
}

// —— 场景3：嵌套B —— 父 model 容器包住子 AGENT（反向嵌套，GENERATION 吸附陷阱）
export function nestedSubagentB() {
  const t = 'nestB';
  const rows = [
    root(t, 'r', 'host-agent', 0),
    obs(t, { id: 'pm', traceId: t, parentObservationId: 'r', type: 'CHAIN', name: 'model', startTime: T(1) }),
    generation(t, 'pg', 'pm', 1, { callId: 'c1', tool: 'delegate' }),
    obs(t, { id: 'sub', traceId: t, parentObservationId: 'pm', type: 'AGENT', name: 'classifier-subagent', startTime: T(3), endTime: T(5), latency: 4,
      input: { messages: [{ role: 'user', content: '分类' }] }, output: { messages: [{ role: 'assistant', content: '类别X' }] } }),
    obs(t, { id: 'sm', traceId: t, parentObservationId: 'sub', type: 'CHAIN', name: 'model', startTime: T(4) }),
    generation(t, 'sg', 'sm', 4, { text: '类别X' }),
    ...lgTurn(t, 'p2', 'r', 12, { text: '完成' }),
  ];
  return rows;
}

// —— 场景4：agent 内嵌 workflow —— task 派发固定流程（子树有 GENERATION 但无 tool_calls 决策权）
export function agentWithWorkflow() {
  const t = 'agentwf';
  const rows = [
    root(t, 'r', 'host-agent', 0),
    ...lgTurn(t, 'p1', 'r', 1, { callId: 'c1', tool: 'run_ct_workflow', args: { protocol: 'CT' }, result: '推荐完成' }),
    obs(t, { id: 'wf', traceId: t, parentObservationId: 'p1-tool', type: 'CHAIN', name: 'ct-protocol-workflow', startTime: T(4), endTime: T(9), latency: 6,
      input: { protocol: 'CT' }, output: { recommendation: '方案A' } }),
    obs(t, { id: 'w1', traceId: t, parentObservationId: 'wf', type: 'CHAIN', name: 'retrieve-protocol', startTime: T(5), input: { q: 'CT' }, output: { docs: ['协议1'] } }),
    obs(t, { id: 'w2', traceId: t, parentObservationId: 'wf', type: 'CHAIN', name: 'compose-recommendation', startTime: T(7), input: { docs: ['协议1'] }, output: { recommendation: '方案A' } }),
    // workflow 内的 LLM 调用：受流程控制，输出无 tool_calls
    generation(t, 'wg', 'w2', 8, { text: '方案A' }),
    ...lgTurn(t, 'p2', 'r', 15, { text: '完成' }),
  ];
  const dispatch = rows.find((r) => r.id === 'p1-tool');
  dispatch.endTime = T(9); dispatch.latency = 6;
  rows.find((r) => r.id === 'p1-t').endTime = T(9);
  return rows;
}

// —— 场景5：handoff —— 同一父下两个平级 agent 段交接（OpenAI Agents SDK 风格）
export function handoff() {
  const t = 'handoff';
  return [
    root(t, 'r', 'triage-runner', 0, { type: 'SPAN' }),
    obs(t, { id: 'a1', traceId: t, parentObservationId: 'r', type: 'AGENT', name: 'triage-agent', startTime: T(1), latency: 5,
      input: { messages: [{ role: 'user', content: '预约检查' }] }, output: { messages: [{ role: 'assistant', content: '转给预约agent' }] } }),
    obs(t, { id: 'a1m', traceId: t, parentObservationId: 'a1', type: 'CHAIN', name: 'model', startTime: T(2) }),
    generation(t, 'a1g', 'a1m', 2, { callId: 'h1', tool: 'transfer_to_booking' }),
    obs(t, { id: 'a2', traceId: t, parentObservationId: 'r', type: 'AGENT', name: 'booking-agent', startTime: T(8), latency: 6,
      input: { messages: [{ role: 'user', content: '预约检查' }] }, output: { messages: [{ role: 'assistant', content: '已预约' }] } }),
    obs(t, { id: 'a2m', traceId: t, parentObservationId: 'a2', type: 'CHAIN', name: 'model', startTime: T(9) }),
    generation(t, 'a2g', 'a2m', 9, { text: '已预约' }),
  ];
}

// —— 场景6：OTLP 风格 —— 类型全是 SPAN，语义在 metadata（gen_ai.operation.name）
export function otlpStyle() {
  const t = 'otlp';
  const meta = (op, name) => ({ 'gen_ai.operation.name': op, 'gen_ai.agent.name': name });
  return [
    obs(t, { id: 'r', traceId: t, isRootObservation: true, type: 'SPAN', name: 'invoke_agent supervisor', startTime: T(0), latency: 30, metadata: meta('invoke_agent', 'supervisor'),
      input: { messages: [{ role: 'user', content: '任务' }] }, output: { report: '报告' } }),
    obs(t, { id: 'm1', traceId: t, parentObservationId: 'r', type: 'SPAN', name: 'chat qwen-max', startTime: T(1), metadata: { 'gen_ai.operation.name': 'chat' },
      input: { messages: [{ role: 'user', content: '任务' }] },
      output: { role: 'assistant', content: '', tool_calls: [{ name: 'delegate', args: {}, id: 'c1', type: 'tool_call' }] } }),
    obs(t, { id: 'sub', traceId: t, parentObservationId: 'r', type: 'SPAN', name: 'invoke_agent researcher', startTime: T(3), endTime: T(5), latency: 5, metadata: meta('invoke_agent', 'researcher'),
      input: { task: '调研' }, output: { result: '结论' } }),
    obs(t, { id: 'sm', traceId: t, parentObservationId: 'sub', type: 'SPAN', name: 'chat qwen-max', startTime: T(4), metadata: { 'gen_ai.operation.name': 'chat' },
      input: { messages: [{ role: 'user', content: '调研' }] }, output: { role: 'assistant', content: '结论' } }),
    obs(t, { id: 'wf', traceId: t, parentObservationId: 'r', type: 'SPAN', name: 'invoke_workflow report-pipeline', startTime: T(10), endTime: T(12), latency: 4, metadata: { 'gen_ai.operation.name': 'invoke_workflow', 'gen_ai.workflow.name': 'report-pipeline' },
      input: { data: '结论' }, output: { report: '报告' } }),
    obs(t, { id: 'w1', traceId: t, parentObservationId: 'wf', type: 'SPAN', name: 'format-report', startTime: T(11), input: {}, output: {} }),
  ];
}

// —— 场景7：纯 workflow —— 整条 trace 无决策 GENERATION
export function pureWorkflow() {
  const t = 'purewf';
  return [
    root(t, 'r', 'ct-recommendation', 0, { type: 'CHAIN', input: { patient: 'P1' }, output: { plan: '方案B' } }),
    obs(t, { id: 'w1', traceId: t, parentObservationId: 'r', type: 'RETRIEVER', name: 'retrieve-protocol', startTime: T(1), input: { q: 'CT' }, output: { docs: ['协议2'] } }),
    obs(t, { id: 'w2', traceId: t, parentObservationId: 'r', type: 'CHAIN', name: 'rule-filter', startTime: T(3), input: { docs: ['协议2'] }, output: { docs: ['协议2'] } }),
    obs(t, { id: 'w3', traceId: t, parentObservationId: 'r', type: 'CHAIN', name: 'compose-plan', startTime: T(5), input: {}, output: { plan: '方案B' } }),
    generation(t, 'wg', 'w3', 6, { text: '方案B' }),
  ];
}

// —— 场景8：skill 加载 + 重试 + 并行
export function skillRetryParallel() {
  const t = 'skillrp';
  const rows = [
    root(t, 'r', 'host-agent', 0),
    // 第1步：读 SKILL.md（skill 加载点）
    ...lgTurn(t, 's1', 'r', 1, { callId: 'c1', tool: 'read_file', args: { file_path: '/skills/built_in/intelligent-perception/SKILL.md' }, result: 'skill正文' }),
    // 第2步：疑似按 skill 执行；两个并行工具（时间重叠）
    obs(t, { id: 's2-bm', traceId: t, parentObservationId: 'r', type: 'CHAIN', name: 'SkillsMiddleware.before_model', startTime: T(5) }),
    obs(t, { id: 's2-m', traceId: t, parentObservationId: 'r', type: 'CHAIN', name: 'model', startTime: T(6) }),
    obs(t, { id: 's2-g', traceId: t, parentObservationId: 's2-m', type: 'GENERATION', name: 'ChatOpenAI', startTime: T(6), model: 'qwen-max',
      input: { messages: [{ role: 'user', content: '任务' }] },
      output: { role: 'assistant', content: '', tool_calls: [
        { name: 'get_module_state', args: { module: 'PA' }, id: 'c2', type: 'tool_call' },
        { name: 'get_module_state', args: { module: 'Dashboard' }, id: 'c3', type: 'tool_call' },
      ] } }),
    obs(t, { id: 's2-t', traceId: t, parentObservationId: 'r', type: 'CHAIN', name: 'tools', startTime: T(7) }),
    toolCall(t, 's2-tool1', 's2-t', 7, { callId: 'c2', tool: 'get_module_state', result: 'PA状态' }),
    toolCall(t, 's2-tool2', 's2-t', 7, { callId: 'c3', tool: 'get_module_state', result: 'Dashboard状态' }),
    // 第3步：重试——第2步失败后同一工具同参数再次调用（新 call_id，语义重复）
    obs(t, { id: 's3-m', traceId: t, parentObservationId: 'r', type: 'CHAIN', name: 'model', startTime: T(12) }),
    generation(t, 's3-g', 's3-m', 12, { callId: 'c4', tool: 'get_module_state', args: { module: 'PA' } }),
    obs(t, { id: 's3-t', traceId: t, parentObservationId: 'r', type: 'CHAIN', name: 'tools', startTime: T(13) }),
    toolCall(t, 's3-tool', 's3-t', 13, { callId: 'c4', tool: 'get_module_state', result: 'PA状态', level: 'ERROR' }),
    ...lgTurn(t, 's4', 'r', 16, { text: '完成' }),
  ];
  // 标记并行：两个工具 endTime 重叠
  rows.find((r) => r.id === 's2-tool1').endTime = T(9);
  rows.find((r) => r.id === 's2-tool2').endTime = T(9);
  return rows;
}

// —— 场景9：中间件内辅助GENERATION（真实现网形态：ThreadTrackingMiddleware.before_agent 内嵌标题生成调用）
export function middlewareAuxGeneration() {
  const t = 'mwaux';
  return [
    root(t, 'r', 'host-agent', 0),
    obs(t, { id: 'tt-ba', traceId: t, parentObservationId: 'r', type: 'AGENT', name: 'ThreadTrackingMiddleware.before_agent', startTime: T(0) }),
    generation(t, 'aux-g', 'tt-ba', 0, { text: '会话标题' }),
    beforeAgent(t, 'r', 1),
    ...lgTurn(t, 's1', 'r', 2, { text: '完成' }),
    afterAgent(t, 'r', 10),
  ];
}

// —— 场景10：空 model 容器（真实异常运行：model 节点无 GENERATION，旧映射保留空步骤）
export function emptyModelContainer() {
  const t = 'emptymodel';
  return [
    root(t, 'r', 'host-agent', 0),
    beforeAgent(t, 'r', 0),
    obs(t, { id: 'bm', traceId: t, parentObservationId: 'r', type: 'CHAIN', name: 'SkillsMiddleware.before_model', startTime: T(1) }),
    obs(t, { id: 'm', traceId: t, parentObservationId: 'r', type: 'CHAIN', name: 'model', startTime: T(2), endTime: T(3) }),
    obs(t, { id: 'am', traceId: t, parentObservationId: 'r', type: 'CHAIN', name: 'CopilotKitMiddleware.after_model', startTime: T(4) }),
    afterAgent(t, 'r', 5),
  ];
}

export const allFixtures = { singleAgent, nestedSubagentA, nestedSubagentB, agentWithWorkflow, handoff, otlpStyle, pureWorkflow, skillRetryParallel, middlewareAuxGeneration, emptyModelContainer };

// 夹具 → buildTrace 输入形态（按 startTime 排序，字段与 normalizeObservation 输出一致）
export function asObservations(rows) {
  return [...rows].sort((a, b) => a.startTime.localeCompare(b.startTime) || a.id.localeCompare(b.id));
}
