import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTrace } from '../../services/api/langfuse-client.mjs';
import { deriveSemanticTree } from '../../services/api/derive-semantic-tree.mjs';
import { mapTrace } from '../../services/api/export-store.mjs';
import { projectTrace } from '../../packages/shared/trace-workspace.mjs';
import { composeRoundTrace, roundKindOf, groupRoundMembers, mergeRoundRootTrace } from '../../services/api/round-compose.mjs';

// —— 夹具：191 一轮问答的三条真实形态（轮头 + 两条续跑），逐条先走真实拆解管线 ——
const T = (s) => `2026-12-20T02:00:${String(s).padStart(2, '0')}.000Z`;
const obs = (traceId, over) => ({
  projectId: 'p5', environment: 'default', userId: '', version: '', statusMessage: '', level: 'DEFAULT',
  sessionId: 's1', endTime: over.startTime, latency: 1, isRootObservation: false, metadata: {}, parentObservationId: null, ...over,
});

function memberTrace(traceId, prefix, { start = 0, error = false, outputText = '最终回复', agentName = 'host-agent', input } = {}) {
  const rows = [
    obs(traceId, { id: prefix + '-r', traceId, parentObservationId: null, isRootObservation: true, type: 'AGENT', name: agentName, startTime: T(start), latency: 3,
      input: input ?? { messages: [{ type: 'human', content: '问题' }] },
      output: { messages: [{ type: 'ai', content: outputText }] } }),
    obs(traceId, { id: prefix + '-ba', traceId, parentObservationId: prefix + '-r', type: 'AGENT', name: 'SkillsMiddleware.before_agent', startTime: T(start) }),
    obs(traceId, { id: prefix + '-bm', traceId, parentObservationId: prefix + '-r', type: 'CHAIN', name: 'SkillsMiddleware.before_model', startTime: T(start + 1) }),
    obs(traceId, { id: prefix + '-m', traceId, parentObservationId: prefix + '-r', type: 'CHAIN', name: 'model', startTime: T(start + 1) }),
    obs(traceId, { id: prefix + '-g', traceId, parentObservationId: prefix + '-m', type: 'GENERATION', name: 'ChatOpenAI', startTime: T(start + 1),
      input: { messages: [{ role: 'user', content: '问题' }] },
      output: { role: 'assistant', content: '回答', tool_calls: [{ name: 'read_file', args: {}, id: prefix + '-call', type: 'tool_call' }] } }),
    obs(traceId, { id: prefix + '-am', traceId, parentObservationId: prefix + '-r', type: 'CHAIN', name: 'CopilotKitMiddleware.after_model', startTime: T(start + 2) }),
    obs(traceId, { id: prefix + '-t', traceId, parentObservationId: prefix + '-r', type: 'CHAIN', name: 'tools', startTime: T(start + 3) }),
    obs(traceId, { id: prefix + '-tool', traceId, parentObservationId: prefix + '-t', type: 'TOOL', name: 'read_file', startTime: T(start + 3),
      level: error ? 'ERROR' : 'DEFAULT', statusMessage: error ? '工具失败' : '',
      input: { tool_call_id: prefix + '-call' }, output: { content: '结果' } }),
    obs(traceId, { id: prefix + '-aa', traceId, parentObservationId: prefix + '-r', type: 'AGENT', name: 'CopilotKitMiddleware.after_agent', startTime: T(start + 4) }),
  ];
  const trace = buildTrace(rows);
  return { trace, tree: deriveSemanticTree(trace.observations), mapping: mapTrace(trace) };
}

test('轮次组合：轮头与续跑合成一条，记录守恒、步骤连续、异常保留', () => {
  const head = memberTrace('t-head', 'h', { start: 0, outputText: '开场白' });
  const frag1 = memberTrace('t-frag1', 'f1', { start: 10, error: true, outputText: '', input: { resume: { decisions: [{ type: 'approve' }] } } });
  const frag2 = memberTrace('t-frag2', 'f2', { start: 20, outputText: '当前总共有 33 个任务。', input: { resume: { decisions: [{ type: 'approve' }] } } });
  const members = [head, frag1, frag2];
  const sourceBefore = JSON.stringify(members);

  const result = composeRoundTrace(members);
  assert.equal(result.ok, true);
  // 身份：主 ID 用真实轮头 ID，不伪造。
  assert.equal(result.trace.id, 't-head');
  // 记录守恒：一条不少、一条不重、原始 traceId 保留。
  const allIds = members.flatMap((m) => m.trace.observations.map((o) => o.id));
  assert.deepEqual(result.trace.observations.map((o) => o.id), allIds);
  assert.equal(new Set(result.trace.observations.map((o) => o.id)).size, allIds.length);
  assert.equal(result.trace.observations.find((o) => o.id === 'f1-tool').traceId, 't-frag1');
  // 语义树：同名 agent 段合并成一段，3 个步骤连续编号，异常在后段步骤上。
  assert.equal(result.semanticTree.sections.length, 1);
  const steps = result.semanticTree.sections[0].steps;
  assert.equal(steps.length, 3);
  assert.deepEqual(steps.map((s) => s.index), [1, 2, 3]);
  assert.deepEqual(steps.map((s) => s.decisionId), ['h-g', 'f1-g', 'f2-g']);
  assert.equal(steps[1].errorIds.includes('f1-tool'), true);
  assert.equal(steps[0].errorIds.includes('f1-tool'), false);
  // 边界：轮头带输入边界，末条带输出边界；顶层字段用真实值。
  assert.equal(result.semanticTree.boundaryIn.recordIds.length > 0, true);
  assert.equal(result.semanticTree.boundaryOut.recordIds.length > 0, true);
  assert.equal(result.semanticTree.mode, 'agent');
  assert.equal(result.semanticTree.traceId, 't-head');
  assert.equal(result.semanticTree.startTime, head.tree.startTime);
  assert.equal(result.semanticTree.endTime, frag2.tree.endTime);
  // 旧循环映射：循环拼接、序号连续、ID 不重复。
  assert.deepEqual(result.mapping.loops.map((l) => l.index), [1, 2, 3]);
  assert.equal(new Set(result.mapping.loops.map((l) => l.id)).size, 3);
  // 不改动输入对象。
  assert.equal(JSON.stringify(members), sourceBefore);
});

test('轮次组合：projectTrace 投影出连续主路径，不丢步骤不重键', () => {
  const members = [
    memberTrace('t-head', 'h', { start: 0, outputText: '开场白' }),
    memberTrace('t-frag', 'f1', { start: 10, outputText: '最终答案', input: { resume: {} } }),
  ];
  const result = composeRoundTrace(members);
  const projected = projectTrace({ ...result.trace, semanticTree: result.semanticTree, mapping: result.mapping });
  assert.equal(projected.mainSteps.length, 2);
  assert.equal(new Set(projected.positions.keys()).size, projected.positions.size);
  assert.deepEqual(projected.mainOrder, ['input', ...projected.mainSteps.map((s) => s.key), 'output']);
  assert.equal(projected.positions.get('input').ids.length, result.semanticTree.boundaryIn.recordIds.length);
  assert.equal(projected.positions.get('output').ids.length, result.semanticTree.boundaryOut.recordIds.length);
  // 步骤里的记录都能在组合观测里找到（按真实记录号）。
  for (const step of projected.mainSteps) {
    for (const id of step.ids) assert.ok(projected.byId.has(id), `记录缺失：${id}`);
  }
});

test('轮次组合：最终输出取轮内最后一条有文本的助手回复原文', () => {
  const head = memberTrace('t-head', 'h', { start: 0, outputText: '开场白' });
  const empty = memberTrace('t-frag1', 'f1', { start: 10, outputText: '', input: { resume: {} } });
  const final = memberTrace('t-frag2', 'f2', { start: 20, outputText: '最终答案', input: { resume: {} } });
  const result = composeRoundTrace([head, empty, final]);
  assert.equal(result.trace.output, final.trace.output);
  assert.equal(result.diagnostics.outputTraceId, 't-frag2');
});

test('轮次组合：跨条记录号冲突时拒绝合并', () => {
  const a = memberTrace('t-a', 'x', { start: 0 });
  const b = memberTrace('t-b', 'x', { start: 5, input: { resume: {} } }); // 同前缀 → 记录号相同
  const result = composeRoundTrace([a, b]);
  assert.equal(result.ok, false);
  assert.match(result.reason, /冲突/);
});

test('roundKindOf：轮头/续跑/续跑碎片/未知四形态分类', () => {
  assert.equal(roundKindOf({ messages: [{ type: 'human', content: '问' }] }), 'head');
  assert.equal(roundKindOf({ messages: [{ role: 'user', content: '问' }] }), 'head');
  assert.equal(roundKindOf({ resume: { decisions: [{ type: 'approve' }] } }), 'resume');
  assert.equal(roundKindOf({ messages: [{ type: 'tool', content: '结果' }], subagent_states: {} }), 'cont');
  assert.equal(roundKindOf('纯文本输入'), null);
  assert.equal(roundKindOf({ other: 1 }), null);
  assert.equal(roundKindOf(undefined), null);
  assert.equal(roundKindOf(JSON.stringify({ messages: [{ type: 'human', content: '问' }] })), 'head');
});

test('groupRoundMembers：轮头开新轮，碎片归前轮头，孤儿/未知独立成组', () => {
  const runs = groupRoundMembers([
    { id: 'o', kind: 'resume' },
    { id: 'h1', kind: 'head' },
    { id: 'f1', kind: 'resume' },
    { id: 'f2', kind: 'cont' },
    { id: 'x', kind: 'none' },
    { id: 'f3', kind: 'resume' },
    { id: 'h2', kind: 'head' },
  ]);
  assert.deepEqual(runs, [
    { headId: 'o', memberIds: ['o'] },
    { headId: 'h1', memberIds: ['h1', 'f1', 'f2'] },
    { headId: 'x', memberIds: ['x'] },
    { headId: 'f3', memberIds: ['f3'] },
    { headId: 'h2', memberIds: ['h2'] },
  ]);
});

test('轮次组合：空成员/缺语义树拒绝，不同名分段不强并', () => {
  assert.equal(composeRoundTrace([]).ok, false);
  assert.equal(composeRoundTrace([{ trace: { observations: [] } }]).ok, false);
  const a = memberTrace('t-a', 'a', { start: 0, agentName: 'host-agent' });
  const b = memberTrace('t-b', 'b', { start: 10, agentName: 'other-agent', input: { resume: {} } });
  const result = composeRoundTrace([a, b]);
  assert.equal(result.ok, true);
  assert.equal(result.semanticTree.sections.length, 2);
  assert.deepEqual(result.semanticTree.sections.map((s) => s.name), ['host-agent', 'other-agent']);
});


test('轮次根摘要：耗时累计不含中间等待，时间窗取最早起点', () => {
  const base = { id: 'r', sessionId: 's', input: {}, output: {}, observations: [] };
  const head = { ...base, id: 'r1', timestamp: '2026-12-20T02:00:00.000Z', latency: 2 };
  const frag = { ...base, id: 'r2', timestamp: '2026-12-20T02:00:12.000Z', latency: 3 };
  const merged = mergeRoundRootTrace([{ trace: head }, { trace: frag }]);
  assert.equal(merged.latency, 5);
  assert.equal(merged.timestamp, '2026-12-20T02:00:00.000Z');
  const unknown = mergeRoundRootTrace([{ trace: { ...head, latency: null } }, { trace: { ...frag, latency: undefined } }]);
  assert.equal(unknown.latency, null);
});

test('轮次组合：跨成员中断的工具结果归回发起步骤，不写成下一步的异常', () => {
  // 轮头：模型第 2 步调用 mcp__job__query_jobs（inline tools 批次，等待授权 output=null）
  const headRows = [
    obs('t-h', { id: 'h-r', traceId: 't-h', parentObservationId: null, isRootObservation: true, type: 'AGENT', name: 'host-agent', startTime: T(1), latency: 2,
      input: { messages: [{ type: 'human', content: '我现在的任务有多少' }] }, output: { messages: [{ type: 'ai', content: '' }] } }),
    obs('t-h', { id: 'h-bm', traceId: 't-h', parentObservationId: 'h-r', type: 'CHAIN', name: 'SkillsMiddleware.before_model', startTime: T(1) }),
    obs('t-h', { id: 'h-m', traceId: 't-h', parentObservationId: 'h-r', type: 'CHAIN', name: 'model', startTime: T(1) }),
    obs('t-h', { id: 'h-g', traceId: 't-h', parentObservationId: 'h-m', type: 'GENERATION', name: 'ChatOpenAI', startTime: T(1),
      input: { messages: [{ role: 'user', content: '我现在的任务有多少' }] },
      output: { role: 'assistant', content: '', tool_calls: [{ name: 'mcp__job__query_jobs', args: {}, id: 'call-d37', type: 'tool_call' }] } }),
    obs('t-h', { id: 'h-tools', traceId: 't-h', parentObservationId: 'h-r', type: 'CHAIN', name: 'tools', startTime: T(1),
      input: [{ name: 'mcp__job__query_jobs', args: {}, id: 'call-d37', type: 'tool_call' }], output: null,
      statusMessage: 'Interrupt(tool_authorization_confirmation)' }),
    obs('t-h', { id: 'h-am', traceId: 't-h', parentObservationId: 'h-r', type: 'CHAIN', name: 'CopilotKitMiddleware.after_model', startTime: T(2) }),
  ];
  // 续跑：授权通过后执行 query_jobs 报错，随后模型第 3 步根据报错追问用户（无工具调用）
  const fragRows = [
    obs('t-f', { id: 'f-r', traceId: 't-f', parentObservationId: null, isRootObservation: true, type: 'AGENT', name: 'host-agent', startTime: T(10), latency: 2,
      input: { resume: { decisions: [{ type: 'approve' }] } }, output: { messages: [{ type: 'ai', content: '请补充过滤条件' }] } }),
    obs('t-f', { id: 'f-tools', traceId: 't-f', parentObservationId: 'f-r', type: 'CHAIN', name: 'tools', startTime: T(10),
      input: [{ name: 'mcp__job__query_jobs', args: {}, id: 'call-d37', type: 'tool_call' }],
      output: { messages: [{ type: 'tool', name: 'mcp__job__query_jobs', tool_call_id: 'call-d37', status: 'error', content: [{ type: 'text', text: 'At least one filter required' }] }] } }),
    obs('t-f', { id: 'f-tool', traceId: 't-f', parentObservationId: 'f-tools', type: 'TOOL', name: 'mcp__job__query_jobs', startTime: T(10), level: 'ERROR', statusMessage: '缺过滤条件',
      input: {}, output: { name: 'mcp__job__query_jobs', tool_call_id: 'call-d37', status: 'error', content: [{ type: 'text', text: 'At least one filter required' }] } }),
    obs('t-f', { id: 'f-bm', traceId: 't-f', parentObservationId: 'f-r', type: 'CHAIN', name: 'SkillsMiddleware.before_model', startTime: T(11) }),
    obs('t-f', { id: 'f-m', traceId: 't-f', parentObservationId: 'f-r', type: 'CHAIN', name: 'model', startTime: T(11) }),
    obs('t-f', { id: 'f-g', traceId: 't-f', parentObservationId: 'f-m', type: 'GENERATION', name: 'ChatOpenAI', startTime: T(11),
      input: { messages: [{ role: 'user', content: '我现在的任务有多少' }] },
      output: { role: 'assistant', content: '请补充过滤条件' } }),
    obs('t-f', { id: 'f-am', traceId: 't-f', parentObservationId: 'f-r', type: 'CHAIN', name: 'CopilotKitMiddleware.after_model', startTime: T(12) }),
    obs('t-f', { id: 'f-aa', traceId: 't-f', parentObservationId: 'f-r', type: 'AGENT', name: 'CopilotKitMiddleware.after_agent', startTime: T(12) }),
  ];
  const member = (rows) => {
    const trace = buildTrace(rows);
    return { trace, tree: deriveSemanticTree(trace.observations), mapping: mapTrace(trace) };
  };
  const head = member(headRows);
  const frag = member(fragRows);
  // 组合前：续跑把前置工具结果挂在自己的决策步骤上。
  assert.equal(frag.tree.sections[0].steps[0].actions.length, 1);
  const result = composeRoundTrace([head, frag]);
  assert.equal(result.ok, true);
  const steps = result.semanticTree.sections[0].steps;
  assert.equal(steps.length, 2);
  // 发起步骤：动作指向真实错误记录，包装保留两条 tools 容器，异常落在本步。
  assert.equal(steps[0].actions.length, 1);
  const action = steps[0].actions[0];
  assert.equal(action.name, 'mcp__job__query_jobs');
  assert.equal(action.recordId, 'f-tool');
  assert.equal(action.wrapperIds.includes('f-tools'), true);
  assert.equal(action.wrapperIds.includes('h-tools'), true);
  assert.deepEqual(steps[0].errorIds, ['f-tool']);
  assert.equal(steps[0].phases[4].includes('f-tool'), true);
  assert.equal(steps[0].phases[4].includes('h-tools'), true);
  assert.ok(steps[0].endTime >= '2026-12-20T02:00:10.000Z');
  // 下一步：只剩模型决策与最终回复，不再把上一步工具报错算作本步动作/异常。
  assert.equal(steps[1].actions.length, 0);
  assert.deepEqual(steps[1].errorIds, []);
  assert.equal(steps[1].phases[4].includes('f-tool'), false);
  assert.equal(steps[1].phases[4].includes('f-tools'), false);
  // 记录守恒：真实记录在组合观测中一条不少。
  const allIds = [...headRows, ...fragRows].map((o) => o.id);
  assert.deepEqual(result.trace.observations.map((o) => o.id).sort(), allIds.sort());
  // 旧循环映射：结果记录归到发起循环的④，不再留在未分类或下一步循环。
  const loopA = result.mapping.loops.find((l) => l.modelIds.includes('h-g'));
  const loopB = result.mapping.loops.find((l) => l.modelIds.includes('f-g'));
  assert.equal(loopA.phaseRecords[4].includes('f-tool'), true);
  assert.equal(loopA.phaseRecords[4].includes('f-tools'), true);
  assert.equal(loopB.phaseRecords[4].includes('f-tool'), false);
  assert.equal(result.mapping.unclassifiedIds.includes('f-tool'), false);
  assert.equal(result.mapping.unclassifiedIds.includes('f-tools'), false);
  assert.equal(result.mapping.warnings.some((w) => /暂未映射/.test(w)), false);
  // 投影：发起步骤能看到真实错误记录；下一步没有工具执行。
  const projected = projectTrace({ ...result.trace, semanticTree: result.semanticTree, mapping: result.mapping });
  assert.equal(projected.mainSteps[0].executions.length, 1);
  assert.equal(projected.mainSteps[0].executions[0].record.level, 'ERROR');
  assert.equal(projected.mainSteps[1].executions.length, 0);
});

test('轮次组合：成员开头内联工具结果（无 TOOL 子记录）也能归回前段发起步骤', () => {
  const headRows = [
    obs('t-h', { id: 'h-r', traceId: 't-h', parentObservationId: null, isRootObservation: true, type: 'AGENT', name: 'host-agent', startTime: T(1), latency: 2,
      input: { messages: [{ type: 'human', content: '帮我打开张三这个数据' }] }, output: { messages: [{ type: 'ai', content: '' }] } }),
    obs('t-h', { id: 'h-bm', traceId: 't-h', parentObservationId: 'h-r', type: 'CHAIN', name: 'SkillsMiddleware.before_model', startTime: T(1) }),
    obs('t-h', { id: 'h-m', traceId: 't-h', parentObservationId: 'h-r', type: 'CHAIN', name: 'model', startTime: T(1) }),
    obs('t-h', { id: 'h-g', traceId: 't-h', parentObservationId: 'h-m', type: 'GENERATION', name: 'ChatOpenAI', startTime: T(1),
      input: { messages: [{ role: 'user', content: '帮我打开张三这个数据' }] },
      output: { role: 'assistant', content: '', tool_calls: [{ name: 'get_patient_info_by_study', args: { studyUID: '1' }, id: 'call-loose', type: 'tool_call' }] } }),
    obs('t-h', { id: 'h-tools', traceId: 't-h', parentObservationId: 'h-r', type: 'CHAIN', name: 'tools', startTime: T(1),
      input: [{ name: 'get_patient_info_by_study', args: { studyUID: '1' }, id: 'call-loose', type: 'tool_call' }], output: null }),
    obs('t-h', { id: 'h-am', traceId: 't-h', parentObservationId: 'h-r', type: 'CHAIN', name: 'CopilotKitMiddleware.after_model', startTime: T(2) }),
  ];
  const fragRows = [
    obs('t-f', { id: 'f-r', traceId: 't-f', parentObservationId: null, isRootObservation: true, type: 'AGENT', name: 'host-agent', startTime: T(10), latency: 2,
      input: { resume: { decisions: [{ type: 'approve' }] } }, output: { messages: [{ type: 'ai', content: '已获取患者信息' }] } }),
    obs('t-f', { id: 'f-inline', traceId: 't-f', parentObservationId: 'f-r', type: 'CHAIN', name: 'tools', startTime: T(10),
      input: [{ name: 'get_patient_info_by_study', args: { studyUID: '1' }, id: 'call-loose', type: 'tool_call' }],
      output: { messages: [{ type: 'tool', name: null, tool_call_id: 'call-loose', status: 'success', content: '{"patientId":"P00042"}' }] } }),
    obs('t-f', { id: 'f-bm', traceId: 't-f', parentObservationId: 'f-r', type: 'CHAIN', name: 'SkillsMiddleware.before_model', startTime: T(11) }),
    obs('t-f', { id: 'f-m', traceId: 't-f', parentObservationId: 'f-r', type: 'CHAIN', name: 'model', startTime: T(11) }),
    obs('t-f', { id: 'f-g', traceId: 't-f', parentObservationId: 'f-m', type: 'GENERATION', name: 'ChatOpenAI', startTime: T(11),
      input: { messages: [{ role: 'user', content: '帮我打开张三这个数据' }] },
      output: { role: 'assistant', content: '已获取患者信息' } }),
    obs('t-f', { id: 'f-am', traceId: 't-f', parentObservationId: 'f-r', type: 'CHAIN', name: 'CopilotKitMiddleware.after_model', startTime: T(12) }),
  ];
  const member = (rows) => {
    const trace = buildTrace(rows);
    return { trace, tree: deriveSemanticTree(trace.observations), mapping: mapTrace(trace) };
  };
  const head = member(headRows);
  const frag = member(fragRows);
  // 组合前：续跑把前置内联工具结果留在段级未归类。
  assert.equal(frag.tree.sections[0].steps[0].actions.length, 0);
  assert.ok(frag.tree.sections[0].recordIds.includes('f-inline'));
  const result = composeRoundTrace([head, frag]);
  assert.equal(result.ok, true);
  const section = result.semanticTree.sections[0];
  const steps = section.steps;
  assert.equal(steps.length, 2);
  assert.equal(steps[0].actions.length, 1);
  const action = steps[0].actions[0];
  assert.equal(action.name, 'get_patient_info_by_study');
  assert.equal(action.recordId, 'f-inline');
  assert.equal(action.wrapperIds.includes('h-tools'), true);
  assert.equal(section.recordIds.includes('f-inline'), false);
  assert.equal(result.semanticTree.recordIds.includes('f-inline'), false);
  assert.equal(result.mapping.unclassifiedIds.includes('f-inline'), false);
  assert.equal(result.mapping.warnings.some((w) => /暂未映射/.test(w)), false);
  const loop = result.mapping.loops.find((l) => l.modelIds.includes('h-g'));
  assert.equal(loop.phaseRecords[4].includes('f-inline'), true);
  assert.ok(steps[0].endTime >= '2026-12-20T02:00:10.000Z');
  assert.equal(steps[1].actions.length, 0);
  const projected = projectTrace({ ...result.trace, semanticTree: result.semanticTree, mapping: result.mapping });
  assert.equal(projected.mainSteps[0].executions.length, 1);
  assert.equal(projected.mainSteps[0].executions[0].recordId, 'f-inline');
  assert.ok(projected.mainSteps[0].executions[0].result, '应带出真实工具结果');
});
