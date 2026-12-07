import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveSemanticTree } from '../../services/api/derive-semantic-tree.mjs';
import {
  singleAgent, nestedSubagentA, nestedSubagentB, agentWithWorkflow,
  handoff, otlpStyle, pureWorkflow, skillRetryParallel, middlewareAuxGeneration, emptyModelContainer, asObservations,
} from './semantic-fixtures.mjs';

const derive = (rows) => deriveSemanticTree(asObservations(rows));
// 深度优先收集某 kind 的节点（遍历 sections/steps/actions.child/boundary）
function collect(node, kind, out = []) {
  if (!node) return out;
  if (node.kind === kind) out.push(node);
  for (const child of node.children ?? []) collect(child, kind, out);
  for (const section of node.sections ?? []) collect(section, kind, out);
  for (const step of node.steps ?? []) collect(step, kind, out);
  for (const action of node.actions ?? []) if (action.child) collect(action.child, kind, out);
  if (node.child) collect(node.child, kind, out);
  return out;
}

test('场景1 单agent：一个agent段、两个步骤、边界记录齐全，六环节标注可用', () => {
  const tree = derive(singleAgent());
  assert.equal(tree.kind, 'trace');
  const agents = collect(tree, 'agent');
  assert.equal(agents.length, 1);
  assert.equal(agents[0].name, 'host-agent');
  const steps = agents[0].steps;
  assert.equal(steps.length, 2);
  // 步骤1：决策GENERATION s1-g + 动作 read_file（tool_call_id 对应）
  assert.equal(steps[0].decisionId, 's1-g');
  assert.deepEqual(steps[0].actions.map((a) => a.recordId), ['s1-tool']);
  // 步骤2：无动作，最终回复
  assert.equal(steps[1].decisionId, 's2-g');
  assert.equal(steps[1].actions.length, 0);
  // 边界：before_agent 归请求准备，after_agent 归输出交付
  assert(tree.boundaryIn.recordIds.includes('r-ba-SkillsMiddleware.before_agent'));
  assert(tree.boundaryOut.recordIds.includes('r-aa-CopilotKitMiddleware.after_agent'));
  // 六环节标注：② before_model、③ GENERATION+after_model、④ tools
  const phases = steps[0].phases;
  assert(phases[2].includes('s1-bm'));
  assert(phases[3].includes('s1-g'));
  assert(phases[4].includes('s1-tool'));
  // 每条推导带规则来源
  assert(steps[0].rule);
  // 步骤编号从1开始
  assert.deepEqual(steps.map((s) => s.index), [1, 2]);
});

test('场景2 嵌套A：子agent不拍平，父步骤只留派发动作，子agent有自己的步骤', () => {
  const tree = derive(nestedSubagentA());
  const agents = collect(tree, 'agent');
  assert.equal(agents.length, 2, '主agent与子agent各自成段');
  const host = agents.find((a) => a.name === 'host-agent');
  const sub = agents.find((a) => a.name === 'planning-subagent');
  assert.equal(host.steps.length, 2, '父agent只有2步，子agent的循环不拍平进来');
  assert.equal(sub.steps.length, 2);
  // 父步骤1的动作是 task 派发，child 指向子agent段
  const dispatch = host.steps[0].actions[0];
  assert.equal(dispatch.name, 'task');
  assert.equal(dispatch.child?.kind, 'agent');
  assert.equal(dispatch.child?.name, 'planning-subagent');
  // 父步骤的模型候选不含子agent的GENERATION
  assert.deepEqual(host.steps[0].modelIds, ['p1-g']);
  assert.deepEqual(sub.steps[0].modelIds, ['k1-g']);
  // 归属路径
  assert.deepEqual(sub.path, ['host-agent', 'planning-subagent']);
});

test('场景3 嵌套B：父model容器包住子AGENT时，子GENERATION不被吸进父步骤', () => {
  const tree = derive(nestedSubagentB());
  const agents = collect(tree, 'agent');
  const host = agents.find((a) => a.name === 'host-agent');
  const sub = agents.find((a) => a.name === 'classifier-subagent');
  assert(sub, '反向嵌套也要识别出子agent');
  assert.deepEqual(host.steps[0].modelIds, ['pg'], '父步骤只含自己的GENERATION');
  assert.deepEqual(sub.steps[0].modelIds, ['sg']);
  assert.equal(host.steps.length, 2);
});

test('场景4 agent内嵌workflow：派发步骤下挂workflow段，流程节点不套六环节', () => {
  const tree = derive(agentWithWorkflow());
  const host = collect(tree, 'agent').find((a) => a.name === 'host-agent');
  const dispatch = host.steps[0].actions[0];
  assert.equal(dispatch.child?.kind, 'workflow');
  const wf = dispatch.child;
  assert.equal(wf.name, 'ct-protocol-workflow');
  assert.deepEqual(wf.steps.map((s) => s.name), ['retrieve-protocol', 'compose-recommendation']);
  // workflow 步骤无 phases（六环节不适用），但保留记录与内部GENERATION归属
  assert.equal(wf.steps[0].phases, undefined);
  assert(wf.steps[1].recordIds.includes('wg'), 'workflow内的LLM调用归其流程节点');
  // workflow 段整体 hasDecision=false
  assert.equal(wf.hasDecision, false);
});

test('场景5 handoff：平级两个agent段按时间排列，标注交接候选', () => {
  const tree = derive(handoff());
  const agents = collect(tree, 'agent');
  assert.deepEqual(agents.map((a) => a.name), ['triage-agent', 'booking-agent']);
  assert.equal(agents[0].handoffTo, 'booking-agent', '前段最后的transfer工具指向后段');
  assert.deepEqual(agents[1].path, ['booking-agent']);
});

test('场景6 OTLP风格：type全SPAN时按metadata语义识别agent/workflow', () => {
  const tree = derive(otlpStyle());
  const agents = collect(tree, 'agent');
  assert.deepEqual(agents.map((a) => a.name).sort(), ['researcher', 'supervisor']);
  const wfs = collect(tree, 'workflow');
  assert.equal(wfs.length, 1);
  assert.equal(wfs[0].name, 'report-pipeline');
});

test('场景7 纯workflow：整条trace无决策循环，按流程节点阅读，不伪造步骤循环', () => {
  const tree = derive(pureWorkflow());
  const agents = collect(tree, 'agent');
  assert.equal(agents.length, 0, '没有模型驱动段，不造agent');
  const wfs = collect(tree, 'workflow');
  assert.equal(wfs.length, 1);
  assert.deepEqual(wfs[0].steps.map((s) => s.name), ['retrieve-protocol', 'rule-filter', 'compose-plan']);
  assert.equal(tree.mode, 'workflow');
});

test('场景8 skill加载标注 + 并行工具 + 重试识别', () => {
  const tree = derive(skillRetryParallel());
  const host = collect(tree, 'agent').find((a) => a.name === 'host-agent');
  // skill 加载点：步骤1的 read_file SKILL.md
  const skill = host.steps[0].actions[0].skillLoad;
  assert.equal(skill?.skillId, 'intelligent-perception');
  // 后续步骤标注疑似遵循该skill（候选，需人工确认）
  assert.equal(host.steps[1].followsSkill, 'intelligent-perception');
  // 并行：步骤2的两个工具时间重叠 → parallel 标注
  assert.equal(host.steps[1].actions.length, 2);
  assert(host.steps[1].parallel, '同一步骤内时间重叠的动作标注并行');
  // 重试：步骤3与步骤2的工具同名同参数 → retryOf 指向步骤2（候选标注）
  assert.equal(host.steps[2].retryOf, 2);
  // ERROR 归属：步骤3含ERROR记录
  assert(host.steps[2].errorIds.includes('s3-tool'));
});

test('场景9 中间件内辅助GENERATION：不算决策步骤，归①请求接收边界', () => {
  const tree = derive(middlewareAuxGeneration());
  const host = collect(tree, 'agent').find((a) => a.name === 'host-agent');
  assert.equal(host.steps.length, 1, '辅助调用不产生步骤');
  assert.equal(host.steps[0].decisionId, 's1-g');
  assert(tree.boundaryIn.recordIds.includes('aux-g'), '辅助GENERATION归请求接收边界');
  assert(tree.boundaryIn.recordIds.includes('tt-ba'));
});

test('场景10 空model容器：保留一个无决策模型的步骤（异常运行不静默丢弃）', () => {
  const tree = derive(emptyModelContainer());
  const host = collect(tree, 'agent').find((a) => a.name === 'host-agent');
  assert.equal(host.steps.length, 1);
  assert.equal(host.steps[0].decisionId, null);
  assert.deepEqual(host.steps[0].modelIds, []);
  assert.equal(host.steps[0].containerId, 'm', '空model容器本体由containerId承载可见');
});

// 场景11：内联tools批次——tools容器无TOOL子记录，input=tool_calls数组、output=ToolMessage列表（现网15处此形态）
export function inlineToolsBatch() {
  const t = 'inlinetools';
  const T = (s) => `2026-11-20T02:00:${String(s).padStart(2, '0')}.000Z`;
  const base = (over) => ({ projectId: 'p1', environment: 'default', userId: '', version: '', statusMessage: '', level: 'DEFAULT', sessionId: 's-' + t, endTime: over.startTime, latency: 1, isRootObservation: false, metadata: {}, parentObservationId: null, traceId: t, ...over });
  return [
    base({ id: 'r', isRootObservation: true, type: 'AGENT', name: 'host-agent', startTime: T(0), latency: 30, input: { messages: [{ role: 'user', content: '任务' }] }, output: { messages: [{ role: 'assistant', content: '完成' }] } }),
    base({ id: 'bm', parentObservationId: 'r', type: 'CHAIN', name: 'SkillsMiddleware.before_model', startTime: T(1) }),
    base({ id: 'm', parentObservationId: 'r', type: 'CHAIN', name: 'model', startTime: T(2) }),
    base({ id: 'g', parentObservationId: 'm', type: 'GENERATION', name: 'ChatOpenAI', startTime: T(2), model: 'qwen-max',
      input: { messages: [{ role: 'user', content: '任务' }] },
      output: { role: 'assistant', content: '', tool_calls: [{ name: 'get_status', args: {}, id: 'c1', type: 'tool_call' }] } }),
    base({ id: 'am', parentObservationId: 'r', type: 'CHAIN', name: 'CopilotKitMiddleware.after_model', startTime: T(3) }),
    base({ id: 'tb', parentObservationId: 'r', type: 'CHAIN', name: 'tools', startTime: T(4), endTime: T(5),
      input: [{ name: 'get_status', args: {}, id: 'c1', type: 'tool_call' }],
      output: { messages: [{ role: 'tool', content: '状态OK', tool_call_id: 'c1' }] } }),
    base({ id: 'm2', parentObservationId: 'r', type: 'CHAIN', name: 'model', startTime: T(6) }),
    base({ id: 'g2', parentObservationId: 'm2', type: 'GENERATION', name: 'ChatOpenAI', startTime: T(6), model: 'qwen-max',
      input: { messages: [{ role: 'user', content: '任务' }, { role: 'tool', content: '状态OK', tool_call_id: 'c1' }] },
      output: { role: 'assistant', content: '完成' } }),
  ];
}

test('场景11 内联tools批次：无TOOL子记录时批次本体是动作证据，反馈按tool_call_id归属', () => {
  const tree = derive(inlineToolsBatch());
  const host = collect(tree, 'agent').find((a) => a.name === 'host-agent');
  assert.equal(host.steps.length, 2);
  const s1 = host.steps[0];
  assert.deepEqual(s1.actions.map((a) => a.recordId), ['tb'], '内联批次应作为步骤1的动作');
  assert.equal(s1.actions[0].name, 'get_status', '动作名取tool_call名而非tools');
  assert(s1.phases[4].includes('tb'), '批次归④');
  assert.deepEqual(host.steps[1].actions, [], '步骤2无动作');
});

test('通用守恒：每条原始记录在树中恰好归属一次，不丢不重', () => {
  for (const make of [singleAgent, nestedSubagentA, nestedSubagentB, agentWithWorkflow, handoff, otlpStyle, pureWorkflow, skillRetryParallel, middlewareAuxGeneration, emptyModelContainer, inlineToolsBatch]) {
    const rows = asObservations(make());
    const tree = derive(rows);
    const seen = new Map();
    const mark = (id) => seen.set(id, (seen.get(id) ?? 0) + 1);
    (function walk(node) {
      if (!node) return;
      // 容器记录：trace根 / 段根 / 步骤内非决策非动作的辅助记录
      if (node.containerId) mark(node.containerId);
      for (const id of node.recordIds ?? []) mark(id);
      if (node.decisionId) mark(node.decisionId);
      for (const action of node.actions ?? []) {
        mark(action.recordId);
        for (const id of action.wrapperIds ?? []) mark(id);
        if (action.child) walk(action.child);
      }
      if (node.child) walk(node.child);
      for (const child of node.children ?? []) walk(child);
      for (const section of node.sections ?? []) walk(section);
      for (const step of node.steps ?? []) walk(step);
    })(tree);
    for (const boundary of [tree.boundaryIn, tree.boundaryOut]) {
      for (const id of boundary?.recordIds ?? []) mark(id);
    }
    for (const row of rows) {
      assert(seen.has(row.id), `${tree.traceId}: 记录 ${row.id} (${row.name}) 未归属`);
    }
    for (const [id, n] of seen) {
      assert.equal(n, 1, `${tree.traceId}: 记录 ${id} 归属了 ${n} 次`);
    }
  }
});
