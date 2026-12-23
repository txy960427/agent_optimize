// 191 整轮阅读视图：把同一轮问答的多条真实 Trace（逐条派生语义树与旧循环映射后）
// 组合成一条只读拆解视图。约束：不改原始父链与观测对象、不伪造 Trace/记录号、不丢记录；
// 结构无法安全组合（如跨条记录号冲突）时拒绝返回，由调用方保留原始逐条视图。
import { contentText, messagesOf, roleOf } from './message-text.mjs';
import { parseIo } from './langfuse-client.mjs';

export const ROUND_VIEW_RULE = 'round:composed-view-v1';

// 按根输入归类 LangGraph 中断续跑（工具授权 HITL）产生的碎片 Trace：
// head=messages 含 human 消息（新一轮问答）；resume=续跑命令对象；cont=仅有非 human 消息；其余 null（未知，不参与归属）。
export function roundKindOf(input) {
  const value = typeof input === 'string' ? parseIo(input) : input;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if ('resume' in value) return 'resume';
  const messages = messagesOf(value);
  if (messages.length && messages.some(m => roleOf(m) === 'human' || roleOf(m) === 'user')) return 'head';
  if (messages.length) return 'cont';
  return null;
}

// 把同一会话内按时间排序的成员分组成轮：head 开启新一轮，resume/cont 并入前面最近的轮头；
// 无轮头的孤儿碎片、未知形态各自独立成组（未知形态作为边界，不跨它归属）。
export function groupRoundMembers(entries) {
  const runs = [];
  let current = null;
  for (const entry of entries) {
    const kind = entry.kind ?? roundKindOf(entry.input);
    if (kind === 'head') {
      current = { headId: entry.id, memberIds: [entry.id] };
      runs.push(current);
    } else if ((kind === 'resume' || kind === 'cont') && current) {
      current.memberIds.push(entry.id);
    } else {
      current = null;
      runs.push({ headId: entry.id, memberIds: [entry.id] });
    }
  }
  return runs;
}

const clone = (value) => structuredClone(value);
const pushIds = (target, ids) => {
  for (const id of ids ?? []) if (!target.includes(id)) target.push(id);
};

// 取一条根输出的最后一段助手纯文本；纯工具调用或空文本不算最终回复。
export function assistantTextOf(output) {
  const messages = messagesOf(output);
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (roleOf(m) !== 'assistant') continue;
    const text = contentText(m.content ?? m.kwargs?.content ?? m.data?.content);
    if (text.trim()) return text.trim();
  }
  return typeof output === 'string' ? output.trim() : '';
}

// 轮内成员合并后的根级 Trace（只用于列表/详情的摘要载体；完整组合拆解见 composeRoundTrace）。
// 输入取轮头（用户请求）；输出取轮内最后一条有助手文本的成员原文；时长累加；观测按成员顺序拼接、不改原始对象。
export function mergeRoundRootTrace(members) {
  const traces = members.map(x => x.trace ?? x);
  const head = traces[0];
  const outputTrace = [...traces].reverse().find(t => assistantTextOf(t.output)) ?? traces[traces.length - 1];
  const durations = traces.map(t => t.latency).filter(d => Number.isFinite(d));
  const timestamps = traces.map(t => t.timestamp).filter(Boolean).sort();
  return {
    ...head,
    timestamp: timestamps[0] ?? head.timestamp ?? '',
    latency: durations.length ? durations.reduce((n, d) => n + d, 0) : null,
    input: head.input,
    output: outputTrace ? outputTrace.output : head.output,
    observations: traces.flatMap(t => t.observations),
  };
}

// 动作涉及的 tool_call_id：来自内联 tools 批次 input、TOOL 的 input/output 或 ToolMessage。
function actionCallIds(action, byId) {
  const ids = new Set();
  for (const recordId of [action.recordId, ...(action.wrapperIds ?? [])]) {
    const record = byId.get(recordId);
    if (!record) continue;
    const input = record.input;
    if (Array.isArray(input)) {
      for (const call of input) {
        if (call && typeof call === 'object' && typeof call.id === 'string') ids.add(call.id);
      }
    } else if (input && typeof input === 'object') {
      if (typeof input.tool_call_id === 'string') ids.add(input.tool_call_id);
      if (typeof input.id === 'string' && input.type === 'tool_call') ids.add(input.id);
    }
    const output = record.output;
    if (output && typeof output === 'object') {
      if (typeof output.tool_call_id === 'string') ids.add(output.tool_call_id);
      if (Array.isArray(output)) {
        for (const item of output) if (typeof item?.tool_call_id === 'string') ids.add(item.tool_call_id);
      }
      if (Array.isArray(output.tool_calls)) {
        for (const call of output.tool_calls) if (typeof call?.id === 'string') ids.add(call.id);
      }
      for (const message of messagesOf(output) ?? []) {
        if (typeof message?.tool_call_id === 'string') ids.add(message.tool_call_id);
      }
    }
  }
  return ids;
}

function actionHasResult(action, byId) {
  for (const recordId of [action.recordId, ...(action.wrapperIds ?? [])]) {
    const record = byId.get(recordId);
    if (!record) continue;
    const output = record.output;
    if (output == null) continue;
    if (typeof output === 'string') {
      if (output.trim()) return true;
      continue;
    }
    if (Array.isArray(output)) {
      if (output.length) return true;
      continue;
    }
    if (typeof output === 'object') {
      if (typeof output.tool_call_id === 'string' || output.status || output.content != null) return true;
      if (messagesOf(output)?.length) return true;
    }
  }
  return false;
}

// 跨成员中断调用对账：后段成员开头的工具结果（按真实 tool_call_id 匹配）归回前段发起它的步骤，
// 保持记录号与父链不变，避免界面把待授权的空返回和下一步的错误拆开显示。
function reconcileCrossMemberCalls(sections, semanticTree, mapping, byId) {
  const uniq = (ids) => [...new Set(ids.filter(Boolean))];
  const steps = sections.flatMap((section) =>
    section.kind === 'agent' ? (section.steps ?? []).filter((step) => step.kind === 'step') : [],
  );
  const pending = [];
  const results = [];
  steps.forEach((step, stepIndex) => {
    for (const action of step.actions ?? []) {
      const callIds = actionCallIds(action, byId);
      if (!callIds.size) continue;
      if (actionHasResult(action, byId)) results.push({ step, stepIndex, action, callIds });
      else pending.push({ step, stepIndex, action, callIds });
    }
  });
  const used = new Set();
  const reconciledCalls = [];
  const loopOfStep = (step) =>
    (mapping.loops ?? []).find(
      (loop) => (loop.modelIds ?? []).includes(step.decisionId) || (loop.anchorId && loop.anchorId === step.containerId),
    );
  for (const later of results) {
    if (used.has(later)) continue;
    const laterTraceId = byId.get(later.action.recordId)?.traceId ?? '';
    const earlier = pending.find(
      (candidate) =>
        !used.has(candidate) &&
        candidate.stepIndex < later.stepIndex &&
        (byId.get(candidate.action.recordId)?.traceId ?? '') !== laterTraceId &&
        [...candidate.callIds].some((id) => later.callIds.has(id)),
    );
    if (!earlier) continue;
    used.add(earlier);
    used.add(later);
    const fromStep = earlier.step;
    const toStep = later.step;
    const fromAction = earlier.action;
    const laterAction = later.action;
    const shared = [...earlier.callIds].filter((id) => later.callIds.has(id));
    reconciledCalls.push(...shared);
    const movedIds = uniq([laterAction.recordId, ...(laterAction.wrapperIds ?? [])]);
    const mergedAction = {
      ...laterAction,
      name: laterAction.name || fromAction.name,
      rule: laterAction.rule || fromAction.rule,
      wrapperIds: uniq([
        ...(laterAction.wrapperIds ?? []),
        ...(fromAction.wrapperIds ?? []),
        fromAction.recordId,
      ].filter((id) => id !== laterAction.recordId)),
    };
    if (!mergedAction.skillLoad && fromAction.skillLoad) mergedAction.skillLoad = fromAction.skillLoad;
    if (!mergedAction.child && fromAction.child) mergedAction.child = fromAction.child;
    fromStep.actions = (fromStep.actions ?? []).map((action) => (action === fromAction ? mergedAction : action));
    toStep.actions = (toStep.actions ?? []).filter((action) => action !== laterAction);
    // 阶段记录随动作迁移：从后的步骤移除，并入发起步骤的④。
    const removed = new Set(movedIds);
    for (const phase of ['2', '3', '4', '5']) {
      if (Array.isArray(toStep.phases?.[phase])) {
        toStep.phases[phase] = toStep.phases[phase].filter((id) => !removed.has(id));
      }
    }
    if (Array.isArray(toStep.recordIds)) toStep.recordIds = toStep.recordIds.filter((id) => !removed.has(id));
    fromStep.phases ??= { 2: [], 3: [], 4: [], 5: [] };
    fromStep.phases[4] = uniq([...(fromStep.phases[4] ?? []), ...movedIds, mergedAction.recordId, ...(mergedAction.wrapperIds ?? [])]);
    // 异常随真实记录迁移到发起步骤。
    toStep.errorIds = (toStep.errorIds ?? []).filter((id) => !removed.has(id));
    for (const id of movedIds) {
      if (byId.get(id)?.level === 'ERROR') fromStep.errorIds = uniq([...(fromStep.errorIds ?? []), id]);
    }
    const movedEnd = movedIds.map((id) => byId.get(id)?.endTime).filter(Boolean).sort().at(-1);
    if (movedEnd && (!fromStep.endTime || movedEnd > fromStep.endTime)) fromStep.endTime = movedEnd;
    // 旧循环映射同步：结果记录从目标循环与未分类移回发起循环的④。
    for (const loop of mapping.loops ?? []) {
      for (const phase of ['2', '3', '4', '5']) {
        if (Array.isArray(loop.phaseRecords?.[phase])) {
          loop.phaseRecords[phase] = loop.phaseRecords[phase].filter((id) => !removed.has(id));
        }
      }
    }
    if (Array.isArray(mapping.unclassifiedIds)) {
      mapping.unclassifiedIds = mapping.unclassifiedIds.filter((id) => !removed.has(id));
    }
    const originLoop = loopOfStep(fromStep);
    if (originLoop) {
      originLoop.phaseRecords ??= { 2: [], 3: [], 4: [], 5: [] };
      originLoop.phaseRecords[4] = uniq([...(originLoop.phaseRecords[4] ?? []), ...movedIds]);
      if (movedEnd && (!originLoop.endTime || movedEnd > originLoop.endTime)) originLoop.endTime = movedEnd;
    }
  }
  // 成员开头的内联 tools 结果可能留在段级或顶层散记录（无 TOOL 子记录）：同样按调用号归回发起动作。
  const loose = [];
  const collectLoose = (ids) => {
    for (const id of ids ?? []) {
      if (loose.some((item) => item.id === id)) continue;
      const record = byId.get(id);
      if (!record || !(record.name === 'tools' || record.type === 'TOOL')) continue;
      const pseudo = { recordId: id, wrapperIds: [] };
      const callIds = actionCallIds(pseudo, byId);
      if (!callIds.size || !actionHasResult(pseudo, byId)) continue;
      loose.push({ id, record, callIds });
    }
  };
  for (const section of sections) collectLoose(section.recordIds);
  collectLoose(semanticTree?.recordIds);
  for (const candidate of pending) {
    if (used.has(candidate)) continue;
    const fromRecord = byId.get(candidate.action.recordId);
    const match = loose.find(
      (item) =>
        !used.has(item) &&
        item.record.traceId !== (fromRecord?.traceId ?? '') &&
        [...candidate.callIds].some((id) => item.callIds.has(id)) &&
        (!fromRecord?.startTime || !item.record.startTime || item.record.startTime >= fromRecord.startTime),
    );
    if (!match) continue;
    used.add(candidate);
    used.add(match);
    const fromStep = candidate.step;
    const fromAction = candidate.action;
    const shared = [...candidate.callIds].filter((id) => match.callIds.has(id));
    reconciledCalls.push(...shared);
    const mergedAction = {
      ...fromAction,
      recordId: match.id,
      name: fromAction.name || match.record.name,
      wrapperIds: uniq([...(fromAction.wrapperIds ?? []), fromAction.recordId].filter((id) => id !== match.id)),
    };
    for (const section of sections) {
      if (Array.isArray(section.recordIds)) section.recordIds = section.recordIds.filter((id) => id !== match.id);
    }
    if (Array.isArray(semanticTree?.recordIds)) {
      semanticTree.recordIds = semanticTree.recordIds.filter((id) => id !== match.id);
    }
    if (Array.isArray(mapping.unclassifiedIds)) {
      mapping.unclassifiedIds = mapping.unclassifiedIds.filter((id) => id !== match.id);
    }
    fromStep.actions = (fromStep.actions ?? []).map((action) => (action === fromAction ? mergedAction : action));
    fromStep.phases ??= { 2: [], 3: [], 4: [], 5: [] };
    fromStep.phases[4] = uniq([...(fromStep.phases[4] ?? []), match.id, fromAction.recordId, ...(fromAction.wrapperIds ?? [])]);
    if (match.record.level === 'ERROR') fromStep.errorIds = uniq([...(fromStep.errorIds ?? []), match.id]);
    if (match.record.endTime && (!fromStep.endTime || match.record.endTime > fromStep.endTime)) fromStep.endTime = match.record.endTime;
    const originLoop = loopOfStep(fromStep);
    if (originLoop) {
      originLoop.phaseRecords ??= { 2: [], 3: [], 4: [], 5: [] };
      originLoop.phaseRecords[4] = uniq([...(originLoop.phaseRecords[4] ?? []), match.id, fromAction.recordId]);
      if (match.record.endTime && (!originLoop.endTime || match.record.endTime > originLoop.endTime)) originLoop.endTime = match.record.endTime;
    }
  }
  return uniq(reconciledCalls);
}

// members：已按时间排序的一轮成员 [{ trace, tree, mapping }]（trace=buildTrace，tree=deriveSemanticTree，mapping=mapTrace）。
// 返回 { ok:true, trace, semanticTree, mapping, diagnostics } 或 { ok:false, reason }。
export function composeRoundTrace(members) {
  if (!Array.isArray(members) || members.length === 0) return { ok: false, reason: '没有可组合的成员' };
  const seen = new Map();
  const byId = new Map();
  for (const member of members) {
    const obs = member?.trace?.observations;
    const tree = member?.tree;
    const mapping = member?.mapping;
    if (!Array.isArray(obs) || !obs.length || !tree || !Array.isArray(tree.sections) || !mapping || !Array.isArray(mapping.loops)) {
      return { ok: false, reason: '成员记录不完整：缺少观测记录、语义树或循环映射' };
    }
    for (const o of obs) {
      if (seen.has(o.id)) return { ok: false, reason: `跨条记录号冲突：${o.id}` };
      seen.set(o.id, member.trace.id);
      byId.set(o.id, o);
    }
  }
  const head = members[0];
  const mainId = head.trace.id;

  // 语义树：同名 agent 段合并成一段（步骤连续编号，主路径像单条 Trace）；其他段各保持独立。
  const sections = [];
  const boundaryIn = [], boundaryOut = [], loose = [];
  let startTime = '', endTime = null;
  for (const member of members) {
    const tree = member.tree;
    for (const section of tree.sections) {
      const key = `${section.kind}|${section.name ?? ''}|${(section.path ?? []).join('/')}`;
      const src = clone(section);
      const existing = section.kind === 'agent' ? sections.find((s) => s._mergeKey === key) : null;
      if (existing) {
        existing.steps.push(...(src.steps ?? []));
        pushIds(existing.recordIds, src.recordIds);
        if (src.children?.length) (existing.children ??= []).push(...src.children);
        existing.hasDecision = existing.hasDecision || src.hasDecision;
        if (src.startTime && (!existing.startTime || src.startTime < existing.startTime)) existing.startTime = src.startTime;
        if (src.endTime && (!existing.endTime || src.endTime > existing.endTime)) existing.endTime = src.endTime;
      } else {
        sections.push({ ...src, _mergeKey: key });
      }
    }
    pushIds(boundaryIn, tree.boundaryIn?.recordIds);
    pushIds(boundaryOut, tree.boundaryOut?.recordIds);
    pushIds(loose, tree.recordIds);
    if (tree.startTime && (!startTime || tree.startTime < startTime)) startTime = tree.startTime;
    if (tree.endTime && (!endTime || tree.endTime > endTime)) endTime = tree.endTime;
  }
  for (const section of sections) {
    delete section._mergeKey;
    (section.steps ?? []).forEach((step, i) => {
      step.index = i + 1;
      if (step.kind === 'step') step.name = '步骤 ' + step.index;
    });
  }
  const semanticTree = {
    kind: 'trace',
    traceId: mainId,
    containerId: null,
    name: head.tree.name ?? head.trace.name ?? '',
    startTime: startTime || head.tree.startTime || '',
    endTime: endTime ?? head.tree.endTime ?? null,
    boundaryIn: { recordIds: boundaryIn },
    boundaryOut: { recordIds: boundaryOut },
    sections,
    recordIds: loose,
    rule: ROUND_VIEW_RULE,
    mode: sections.some((s) => s.kind === 'agent') ? 'agent' : 'workflow',
  };

  // 旧循环映射：逐条循环拼接，序号全局连续；不再伪造在共享对象上的增量状态。
  const loops = [];
  const requestIds = [], deliveryIds = [], containerIds = [], unclassifiedIds = [];
  const warnings = [];
  let loopIndex = 0;
  for (const member of members) {
    for (const loop of member.mapping.loops ?? []) {
      loopIndex += 1;
      loops.push({ ...clone(loop), index: loopIndex, title: '模型决策 ' + loopIndex });
    }
    pushIds(requestIds, member.mapping.requestIds);
    pushIds(deliveryIds, member.mapping.deliveryIds);
    pushIds(containerIds, member.mapping.containerIds);
    pushIds(unclassifiedIds, member.mapping.unclassifiedIds);
    for (const w of member.mapping.warnings ?? []) if (!warnings.includes(w)) warnings.push(w);
  }
  if (members.length > 1) {
    warnings.push(`整轮视图由 ${members.length} 条真实 Trace 逐条拆解后组合，原始记录与父子关系未改动。`);
  }
  const mapping = {
    loops,
    requestIds,
    deliveryIds,
    containerIds,
    unclassifiedIds,
    version: head.mapping.version,
    confirmed: false,
    warnings,
  };
  const reconciledCalls = reconcileCrossMemberCalls(sections, semanticTree, mapping, byId);
  // 未分类记录可能因跨成员对账而变化，警告按组合后的实际数量重算，不保留成员的旧计数。
  const normalizedWarnings = mapping.warnings.filter((w) => !/条记录暂未映射/.test(w));
  if (mapping.unclassifiedIds.length) {
    normalizedWarnings.push(`${mapping.unclassifiedIds.length}条记录暂未映射，保留在原始树中。`);
  }
  mapping.warnings = normalizedWarnings;

  // 最终输出：取轮内最后一条有助手文本的成员原文；没有有效文本时保留最后一条原文供核对。
  let outputTraceId = null;
  let outputRaw;
  for (let i = members.length - 1; i >= 0; i--) {
    if (assistantTextOf(members[i].trace.output)) {
      outputTraceId = members[i].trace.id;
      outputRaw = members[i].trace.output;
      break;
    }
  }
  if (!outputTraceId) outputRaw = members[members.length - 1].trace.output;
  const durations = members.map((m) => m.trace.latency).filter((d) => Number.isFinite(d));
  const timestamps = members.map((m) => m.trace.timestamp).filter(Boolean).sort();
  const trace = {
    id: mainId,
    sessionId: head.trace.sessionId ?? '',
    name: head.trace.name ?? '',
    timestamp: timestamps[0] ?? head.trace.timestamp ?? '',
    latency: durations.length ? durations.reduce((n, d) => n + d, 0) : null,
    input: head.trace.input,
    output: outputRaw,
    observations: members.flatMap((m) => m.trace.observations),
  };
  return {
    ok: true,
    trace,
    semanticTree,
    mapping,
    diagnostics: {
      memberIds: members.map((m) => m.trace.id),
      observationCount: trace.observations.length,
      outputTraceId,
      outputText: outputTraceId ? assistantTextOf(outputRaw) : '',
      reconciledCalls,
    },
  };
}
