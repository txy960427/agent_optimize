// 语义树推导器：Langfuse 原始 observation 列表 → 可解释的阅读语义树。
// 原则：父子结构是唯一事实，时间只用于同级排序；每条推导带 rule 来源；原始数据永不修改。
// 术语对齐指南：agent 段内的一次决策循环 = 一个"步骤"（step）。
import { messagesOf } from './message-text.mjs';

const timeOf = (o) => new Date(o.startTime ?? 0).getTime() || 0;
const endOf = (o) => new Date(o.endTime ?? o.startTime ?? 0).getTime() || 0;
const metaOf = (o) => (o.metadata && typeof o.metadata === 'object' ? o.metadata : {});
const opOf = (o) => metaOf(o)['gen_ai.operation.name'] ?? '';

// R1 类型/语义优先：识别段容器。中间件命名（before_/after_）不是执行段。
const MIDDLEWARE = /\.(before|after)_(agent|model)$|Middleware\./;
function segmentKind(o) {
  const op = opOf(o);
  if (op === 'invoke_agent') return 'agent';
  if (op === 'invoke_workflow') return 'workflow';
  if (MIDDLEWARE.test(o.name ?? '')) return null;
  if (o.type === 'AGENT') return 'agent';
  return null;
}

// 决策调用：GENERATION（或 OTLP chat），输出带 tool_calls 或为最终回复。
function isChat(o) {
  return o.type === 'GENERATION' || opOf(o) === 'chat';
}
function callsOf(o) {
  if (!o) return [];
  const out = o.output;
  if (Array.isArray(out?.tool_calls)) return out.tool_calls;
  const messages = messagesOf(out);
  for (let i = (messages?.length ?? 0) - 1; i >= 0; i--) {
    const calls = messages[i]?.tool_calls ?? messages[i]?.kwargs?.tool_calls;
    if (Array.isArray(calls) && calls.length) return calls;
  }
  return [];
}
// 动作记录携带的 tool_call_id（LangChain ToolMessage / OTel execute_tool 形态）
function callIdOf(o) {
  const direct = o.input?.tool_call_id ?? o.output?.tool_call_id ?? metaOf(o)['tool_call_id'];
  if (typeof direct === 'string') return direct;
  const messages = messagesOf(o.input);
  for (const m of messages ?? []) {
    const id = m.tool_call_id ?? m.kwargs?.tool_call_id;
    if (typeof id === 'string') return id;
  }
  return null;
}
const isActionType = (o) => o.type === 'TOOL' || opOf(o) === 'execute_tool';

// 内联 tools 批次：容器无子记录，input=tool_calls 数组、output=ToolMessage 列表。
// 批次本体就是动作证据（现网 LangGraph 埋点形态），按 tool_call_id 归属决策步骤。
function inlineCallsOf(o) {
  if (o.name !== 'tools' || !Array.isArray(o.input)) return [];
  return o.input.filter((c) => c && typeof c === 'object' && c.type === 'tool_call' && typeof c.id === 'string');
}

// skill 加载识别：读取 SKILL.md 类文件的动作。
function skillIdOf(o) {
  const text = JSON.stringify(o.input ?? '');
  const match = text.match(/\/skills\/(?:[^"\\/]+\/)*([^"\\/]+)\/SKILL\.md/i);
  return match ? match[1] : null;
}

export function deriveSemanticTree(observations) {
  if (!observations?.length) throw new Error('无法从空observation列表推导语义树。');
  const ordered = [...observations].sort((a, b) => timeOf(a) - timeOf(b) || String(a.id).localeCompare(String(b.id)));
  const byId = new Map(ordered.map((o) => [o.id, o]));
  const childrenOf = new Map();
  for (const o of ordered) {
    const key = o.parentObservationId ?? '';
    if (!childrenOf.has(key)) childrenOf.set(key, []);
    childrenOf.get(key).push(o);
  }
  const traceId = ordered[0].traceId;
  const rootRow = ordered.find((o) => o.isRootObservation) ?? ordered.find((o) => !o.parentObservationId) ?? ordered[0];

  // 全部段容器（R1）；未被任何段覆盖的 chat 所在容器稍后按 R2 判定。
  const declared = new Map(); // containerId -> 'agent' | 'workflow'
  for (const o of ordered) {
    const kind = segmentKind(o);
    if (kind) declared.set(o.id, kind);
  }

  // 判断一个容器子树是否"模型驱动"（R2）：存在带 tool_calls 输出的 chat，且不属于更深的已声明段。
  function subtreeRows(containerId) {
    const found = [];
    const stack = [...(childrenOf.get(containerId) ?? [])];
    while (stack.length) {
      const o = stack.pop();
      found.push(o);
      stack.push(...(childrenOf.get(o.id) ?? []));
    }
    return found;
  }
  function nearestDeclaredAncestor(o, stopAt = null) {
    let current = byId.get(o.parentObservationId);
    while (current) {
      if (current.id === stopAt) return null;
      if (declared.has(current.id)) return current.id;
      current = byId.get(current.parentObservationId);
    }
    return null;
  }

  // 补充推导段：嵌套 workflow（R2/R4）——非段容器，子树无决策 chat 但有结构（>=1个非中间件子记录）。
  // 只考虑"被动作记录直接包住"或"根容器"的 CHAIN/SPAN，避免把 model/tools 包装误判为段。
  const actionParents = new Set();
  for (const o of ordered) {
    if (isActionType(o) && (childrenOf.get(o.id) ?? []).some((c) => !isChat(c))) actionParents.add(o.id);
  }
  for (const o of ordered) {
    if (declared.has(o.id) || MIDDLEWARE.test(o.name ?? '')) continue;
    const isCandidateContainer =
      actionParents.has(o.parentObservationId) || o.id === rootRow.id;
    if (!isCandidateContainer) continue;
    if (!['CHAIN', 'SPAN', 'AGENT'].includes(o.type)) continue;
    const rows = subtreeRows(o.id);
    if (!rows.length) continue;
    const ownRows = rows.filter((r) => nearestDeclaredAncestor(r, o.id) === null);
    const decisive = ownRows.some((r) => isChat(r) && callsOf(r).length > 0);
    const meaningful = ownRows.some((r) => !MIDDLEWARE.test(r.name ?? '') && (r.type === 'CHAIN' || r.type === 'SPAN' || r.type === 'RETRIEVER' || isChat(r)));
    if (!decisive && meaningful && o.id !== rootRow.id) declared.set(o.id, 'workflow');
    if (!decisive && meaningful && o.id === rootRow.id && !ordered.some((r) => segmentKind(r))) declared.set(o.id, 'workflow');
  }
  // 根是 AGENT 但没有 model 决策链且无子段（如 handoff runner SPAN）：根保持为 trace 容器。

  // —— 构建段节点 ——
  const builtSegments = new Map();
  function buildSegment(containerId, path) {
    if (builtSegments.has(containerId)) return builtSegments.get(containerId);
    const container = byId.get(containerId);
    const kind = declared.get(containerId);
    const name = metaOf(container)['gen_ai.agent.name'] ?? metaOf(container)['gen_ai.workflow.name']
      ?? ((container.name ?? '').replace(/^invoke_(agent|workflow)\s+/, '') || container.name);
    const segPath = [...path, name];
    const node = {
      kind, name, containerId, path: segPath,
      rule: opOf(container) ? 'R1:metadata-semantics' : container.type === 'AGENT' ? 'R1:agent-type' : 'R2:control-flow',
      startTime: container.startTime, endTime: container.endTime ?? null,
      recordIds: [], steps: [],
    };
    builtSegments.set(containerId, node);

    // 直属子记录分类（不深入其他段容器）
    const owned = [];   // 归属本段的记录（含包装容器展开）
    const childSegments = []; // 子段（含隔着包装容器的）
    function scan(parentId, wrappers, insideMiddleware = false) {
      for (const child of childrenOf.get(parentId) ?? []) {
        if (declared.has(child.id)) { childSegments.push({ row: child, wrappers }); continue; }
        if (MIDDLEWARE.test(child.name ?? '')) {
          owned.push({ row: child, wrappers, middleware: true });
          // 中间件内部的辅助调用（如标题生成）不是决策步骤：整棵子树按边界记录处理
          scan(child.id, wrappers, true);
          continue;
        }
        // model / tools 等包装容器：展开归本段，但记录 wrapper 以便标注。
        // 空 tools 容器也是执行证据（模型决策后工具节点跑了但无工具记录），保留为 wrapper。
        const isWrapper = !insideMiddleware && !isChat(child) && !isActionType(child)
          && ((childrenOf.get(child.id) ?? []).length > 0 || child.name === 'tools');
        if (isWrapper) { owned.push({ row: child, wrappers, wrapper: true }); scan(child.id, [...wrappers, child.id], insideMiddleware); continue; }
        owned.push({ row: child, wrappers, middleware: insideMiddleware || undefined });
        scan(child.id, wrappers, insideMiddleware);
      }
    }
    scan(containerId, []);

    if (kind === 'agent') buildAgentSteps(node, container, owned, childSegments, segPath);
    else buildWorkflowSteps(node, container, owned, childSegments, segPath);
    return node;
  }

  // agent 段：R3 循环切分——决策 chat + 其 tool_call_id 对应的动作 = 一个步骤。
  function buildAgentSteps(node, container, owned, childSegments, segPath) {
    // 中间件子树内的记录（含辅助GENERATION）不是决策循环成员：整组按 before/after 边界处理（R6）
    const middlewareRows = owned.filter((e) => e.middleware);
    const decisionOwned = owned.filter((e) => !e.middleware);
    const chats = decisionOwned.filter((e) => isChat(e.row)).map((e) => e.row)
      .sort((a, b) => timeOf(a) - timeOf(b) || a.id.localeCompare(b.id));
    const actionRows = decisionOwned.filter((e) => isActionType(e.row));
    // 每个动作归属：call_id 匹配 > 时间上最近的在前 chat
    const actionByChat = new Map(chats.map((c) => [c.id, []]));
    for (const entry of actionRows) {
      const cid = callIdOf(entry.row);
      let owner = cid ? chats.find((c) => callsOf(c).some((call) => call.id === cid)) : null;
      if (!owner) owner = [...chats].reverse().find((c) => timeOf(c) <= timeOf(entry.row)) ?? chats[0];
      if (owner) actionByChat.get(owner.id).push(entry);
      else node.recordIds.push(entry.row.id); // 无chat可归属：留在段级
    }
    // 内联 tools 批次（R3 扩展）：无 TOOL 子记录时批次本体是动作，按 call_id 归属；
    // 一个批次含多个 call 时按首个 call 的决策归属（并行批次同属一步）。
    const inlineBatches = decisionOwned.filter((e) => e.wrapper && !(childrenOf.get(e.row.id) ?? []).length && inlineCallsOf(e.row).length);
    for (const entry of inlineBatches) {
      const calls = inlineCallsOf(entry.row);
      const owner = chats.find((c) => callsOf(c).some((call) => calls.some((b) => b.id === call.id)))
        ?? [...chats].reverse().find((c) => timeOf(c) <= timeOf(entry.row));
      if (owner) actionByChat.get(owner.id).push({ ...entry, inlineCalls: calls });
      else node.recordIds.push(entry.row.id);
    }
    // 子段挂到派发动作（R4）：
    // ① 段容器是动作的直接子记录；② 段容器与动作同父且落在动作时间窗内；
    // ③ 反向嵌套：段容器嵌在包装容器（如 model）里 → 归属该包装对应的决策步骤，child 挂步骤级。
    const segmentByAction = new Map();
    const segmentByStepChat = new Map();
    const claimedSegments = new Set();
    for (const { row: segRow, wrappers } of childSegments) {
      const directAction = actionRows.find((e) => e.row.id === segRow.parentObservationId)
        ?? actionRows.find((e) => (childrenOf.get(e.row.id) ?? []).some((c) => c.id === segRow.id));
      if (directAction) { segmentByAction.set(directAction.row.id, segRow); claimedSegments.add(segRow.id); continue; }
      // 包装容器路径：找包含该段的最近 wrapper，该 wrapper 内的 chat（时间上在段之前）即宿主步骤
      const hostWrapper = [...wrappers].reverse().find((w) => owned.some((e) => e.wrapper && e.row.id === w));
      if (hostWrapper) {
        const hostChat = [...chats].reverse().find((c) =>
          (c.parentObservationId === hostWrapper || wrappers.includes(c.parentObservationId)) && timeOf(c) <= timeOf(segRow));
        if (hostChat) { segmentByStepChat.set(hostChat.id, segRow); claimedSegments.add(segRow.id); continue; }
      }
      // 平级时间窗匹配：段落在某动作的执行窗口内（同父兄弟）
      const timedAction = actionRows.find((e) => e.row.parentObservationId === segRow.parentObservationId
        && timeOf(e.row) <= timeOf(segRow) && endOf(e.row) >= endOf(segRow));
      if (timedAction) { segmentByAction.set(timedAction.row.id, segRow); claimedSegments.add(segRow.id); }
    }
    // 未认领的子段（handoff/平级）在 trace 层提升为平级段
    node._freeSegments = childSegments.filter(({ row }) => !claimedSegments.has(row.id)).map(({ row }) => row);

    const usedRecords = new Set();
    node.steps = chats.map((chat, i) => {
      // 决策 chat 的直接包装容器（model）：归本步骤③，首个认领防重复
      const modelWrapper = chat.parentObservationId && owned.some((e) => e.wrapper && e.row.id === chat.parentObservationId)
        && !usedRecords.has(chat.parentObservationId) ? chat.parentObservationId : null;
      if (modelWrapper) usedRecords.add(modelWrapper);
      const actions = (actionByChat.get(chat.id) ?? []).map((entry) => {
        const inline = entry.inlineCalls;
        const action = {
          recordId: entry.row.id,
          name: inline ? inline.map((c) => c.name).join('、') : entry.row.name,
          wrapperIds: entry.wrappers.filter((w) => !usedRecords.has(w) && w !== entry.row.id),
          rule: inline ? 'R3:inline-tools-batch' : callIdOf(entry.row) ? 'R3:tool-call-id' : 'R3:time-order',
        };
        entry.wrappers.forEach((w) => usedRecords.add(w));
        if (inline) usedRecords.add(entry.row.id);
        const skillId = skillIdOf(entry.row);
        if (skillId) action.skillLoad = { skillId, rule: 'R7:skill-file' };
        const segRow = segmentByAction.get(entry.row.id);
        if (segRow) { action.child = buildSegment(segRow.id, segPath); action.rule += '+R4:dispatch'; }
        return action;
      });
      const step = {
        kind: 'step', index: i + 1, name: `步骤 ${i + 1}`,
        decisionId: chat.id, modelIds: [chat.id],
        containerId: modelWrapper,
        recordIds: [], actions,
        errorIds: [],
        rule: 'R3:decision-cycle',
        startTime: chat.startTime, endTime: chat.endTime ?? null,
        phases: { 2: [], 3: [], 4: [], 5: [] },
      };
      // 反向嵌套子段：挂步骤级 child（不是动作级），父步骤模型候选仍只含自己的 chat
      const stepSeg = segmentByStepChat.get(chat.id);
      if (stepSeg) { step.child = buildSegment(stepSeg.id, segPath); step.rule += '+R4:nested-segment'; }
      // 六环节标注（独立规则集，标注不出就不造）：
      // ② 决策前的 before_model / retrieval；③ chat 与 after_model；④ 动作及其 tools 包装
      const prevEnd = i === 0 ? timeOf(container) : timeOf(chats[i - 1]);
      for (const entry of middlewareRows) {
        const t = timeOf(entry.row);
        const name = entry.row.name ?? '';
        // 只看中间件容器本身；其内部辅助记录留给边界处理
        if (!MIDDLEWARE.test(name)) continue;
        if (/\.before_model$/.test(name) && t >= prevEnd && t <= timeOf(chat)) step.phases[2].push(entry.row.id);
        else if (/\.after_model$/.test(name) && t >= timeOf(chat) && (i === chats.length - 1 || t < timeOf(chats[i + 1]))) step.phases[3].push(entry.row.id);
      }
      step.phases[3].push(chat.id);
      if (modelWrapper) step.phases[3].push(modelWrapper);
      for (const action of actions) {
        step.phases[4].push(action.recordId, ...action.wrapperIds);
      }
      // 空 tools 容器：本步骤窗口内（chat之后、下一chat之前）的无动作 tools 节点归④
      const nextChatTime = i === chats.length - 1 ? Infinity : timeOf(chats[i + 1]);
      for (const entry of owned) {
        if (!entry.wrapper || entry.row.name !== 'tools' || (childrenOf.get(entry.row.id) ?? []).length) continue;
        const t = timeOf(entry.row);
        if (t >= timeOf(chat) && t < nextChatTime && !usedRecords.has(entry.row.id)) {
          step.phases[4].push(entry.row.id);
          usedRecords.add(entry.row.id);
        }
      }
      // 本步骤其余记录（wrappers中未被动作认领的、错误等）
      const stepErrors = [chat, ...actions.map((a) => byId.get(a.recordId))].filter((r) => r?.level === 'ERROR');
      step.errorIds = stepErrors.map((r) => r.id);
      return step;
    });

    // 空 model 容器（无 GENERATION 的异常运行）：保留无决策模型的步骤，按时间插入正确位置
    const emptyModels = owned.filter((e) => !e.middleware && e.row.type === 'CHAIN' && e.row.name === 'model'
      && !(childrenOf.get(e.row.id) ?? []).length);
    for (const entry of emptyModels) {
      const row = entry.row;
      const step = {
        kind: 'step', index: 0, name: '', decisionId: null, modelIds: [],
        containerId: row.id, recordIds: [], actions: [], errorIds: row.level === 'ERROR' ? [row.id] : [],
        rule: 'R3:empty-model-container', startTime: row.startTime, endTime: row.endTime ?? null,
        phases: { 2: [], 3: [], 4: [], 5: [] }, parallel: false,
      };
      for (const mw of middlewareRows) {
        const name = mw.row.name ?? '';
        if (/\.before_model$/.test(name) && timeOf(mw.row) <= timeOf(row)) step.phases[2].push(mw.row.id);
        else if (/\.after_model$/.test(name) && timeOf(mw.row) >= timeOf(row)) step.phases[3].push(mw.row.id);
      }
      node.steps.push(step);
    }
    if (emptyModels.length) {
      node.steps.sort((a, b) => new Date(a.startTime ?? 0) - new Date(b.startTime ?? 0));
      node.steps.forEach((s, i) => { s.index = i + 1; s.name = `步骤 ${i + 1}`; });
    }

    // 段级记录：model 包装容器（不属于任何动作 wrapper 的）、before/after_model 已进 phases 的不再重复
    const phaseAssigned = new Set(node.steps.flatMap((s) => Object.values(s.phases).flat()));
    const actionAssigned = new Set(node.steps.flatMap((s) => s.actions.flatMap((a) => [a.recordId, ...a.wrapperIds])));
    const decisionAssigned = new Set(chats.map((c) => c.id));
    const stepContainers = new Set(node.steps.map((s) => s.containerId).filter(Boolean));
    for (const entry of owned) {
      const id = entry.row.id;
      if (decisionAssigned.has(id) || actionAssigned.has(id) || phaseAssigned.has(id) || stepContainers.has(id)) continue;
      node.recordIds.push(id);
    }
    // 并行标注：同一步骤内动作时间重叠
    for (const step of node.steps) {
      const rows = step.actions.map((a) => byId.get(a.recordId));
      step.parallel = rows.some((a, i) => rows.some((b, j) => i !== j && timeOf(a) < endOf(b) && timeOf(b) < endOf(a)));
    }
    // skill 遵循标注（R7 候选）：skill 加载后的步骤标记疑似遵循
    let currentSkill = null;
    for (const step of node.steps) {
      const load = step.actions.find((a) => a.skillLoad);
      if (load) { currentSkill = load.skillLoad.skillId; continue; }
      if (currentSkill) step.followsSkill = currentSkill;
    }
    // 重试标注（R3 候选）：决策的工具调用与之前某步骤同名同参数
    for (let i = 1; i < node.steps.length; i++) {
      const calls = callsOf(byId.get(node.steps[i].decisionId));
      for (let j = 0; j < i; j++) {
        const prev = callsOf(byId.get(node.steps[j].decisionId));
        if (calls.length && calls.every((c) => prev.some((p) => p.name === c.name && JSON.stringify(p.args) === JSON.stringify(c.args)))) {
          node.steps[i].retryOf = node.steps[j].index;
          break;
        }
      }
    }
    node.hasDecision = node.steps.some((s) => callsOf(byId.get(s.decisionId)).length > 0);
  }

  // workflow 段：按直属流程节点顺序阅读，不套六环节。
  function buildWorkflowSteps(node, container, owned, childSegments, segPath) {
    node.hasDecision = false;
    const flowRows = owned.filter((e) => !e.middleware && !MIDDLEWARE.test(e.row.name ?? ''));
    // 顶层流程节点 = 直接子记录中的非chat非action结构记录；chat/检索归其所属流程节点
    const direct = (childrenOf.get(container.id) ?? []).filter((c) => !declared.has(c.id) && !MIDDLEWARE.test(c.name ?? ''));
    const structural = direct.filter((c) => !isChat(c));
    node.steps = structural.map((row, i) => {
      const rows = subtreeRows(row.id).filter((r) => nearestDeclaredAncestor(r, row.id) === null);
      return {
        kind: 'flow-step', index: i + 1, name: row.name, containerId: row.id,
        recordIds: rows.map((r) => r.id),
        errorIds: [row, ...rows].filter((r) => r.level === 'ERROR').map((r) => r.id),
        rule: 'R2:flow-node', startTime: row.startTime, endTime: row.endTime ?? null,
      };
    });
    const assigned = new Set(node.steps.flatMap((s) => [s.containerId, ...s.recordIds]));
    for (const entry of flowRows) if (!assigned.has(entry.row.id)) node.recordIds.push(entry.row.id);
    for (const { row } of childSegments) {
      // workflow 内嵌 agent 段：挂到对应流程节点
      const owner = node.steps.find((s) => s.containerId === row.parentObservationId || s.recordIds.includes(row.parentObservationId));
      const child = buildSegment(row.id, segPath);
      if (owner) { (owner.children ??= []).push(child); }
      else (node.children ??= []).push(child);
    }
  }

  // —— trace 层组装 ——
  const tree = {
    kind: 'trace', traceId, containerId: null,
    name: rootRow.name ?? '', startTime: rootRow.startTime, endTime: rootRow.endTime ?? null,
    boundaryIn: { recordIds: [] }, boundaryOut: { recordIds: [] },
    sections: [], recordIds: [],
    rule: 'R6:trace-boundary',
  };

  // 根自身是段 → 单段；根是 runner/流程容器 → 多段平铺
  const rootIsSegment = declared.has(rootRow.id);
  const topSegments = [];
  if (rootIsSegment) {
    topSegments.push(buildSegment(rootRow.id, []));
  } else {
    tree.containerId = rootRow.id;
    // 根的直接段子容器 + 游离段
    for (const child of childrenOf.get(rootRow.id) ?? []) {
      if (declared.has(child.id)) topSegments.push(buildSegment(child.id, []));
    }
    // 根的中间件/其他直属记录归边界
    for (const child of childrenOf.get(rootRow.id) ?? []) {
      if (declared.has(child.id)) continue;
      const name = child.name ?? '';
      const rows = [child, ...subtreeRows(child.id)];
      if (/\.before_agent$/.test(name) || /\.before_/.test(name)) tree.boundaryIn.recordIds.push(...rows.map((r) => r.id));
      else if (/\.after_agent$/.test(name) || /\.after_/.test(name)) tree.boundaryOut.recordIds.push(...rows.map((r) => r.id));
      else tree.recordIds.push(...rows.map((r) => r.id));
    }
  }
  // 段内的 before_agent/after_agent（含其内部辅助GENERATION）归 trace 边界（R6）
  for (const seg of topSegments) {
    const keep = [];
    const movedToBoundary = new Set();
    for (const id of seg.recordIds) {
      const row = byId.get(id);
      const name = row?.name ?? '';
      if (/\.before_agent$/.test(name) || /\.after_agent$/.test(name)) {
        const target = /\.before_agent$/.test(name) ? tree.boundaryIn : tree.boundaryOut;
        const subtree = [id, ...subtreeRows(id).map((r) => r.id)];
        target.recordIds.push(...subtree);
        subtree.forEach((x) => movedToBoundary.add(x));
      } else keep.push(id);
    }
    seg.recordIds = keep.filter((id) => !movedToBoundary.has(id));
    // 段内游离子段（未被动作包住的）提升为平级段（handoff 场景）
    for (const free of seg._freeSegments ?? []) {
      if (!topSegments.some((s) => s.containerId === free.id)) topSegments.push(buildSegment(free.id, []));
    }
    delete seg._freeSegments;
  }
  // 孤立记录（不属于任何段/边界）：归 trace 级，保持可见
  const covered = new Set();
  (function mark(node) {
    if (!node) return;
    if (node.containerId) covered.add(node.containerId);
    for (const id of node.recordIds ?? []) covered.add(id);
    if (node.decisionId) covered.add(node.decisionId);
    for (const action of node.actions ?? []) {
      covered.add(action.recordId);
      for (const id of action.wrapperIds ?? []) covered.add(id);
      if (action.child) mark(action.child);
    }
    if (node.child) mark(node.child);
    for (const step of node.steps ?? []) mark(step);
    for (const child of node.children ?? []) mark(child);
    for (const section of node.sections ?? []) mark(section);
  })({ sections: topSegments, recordIds: [...tree.recordIds, ...tree.boundaryIn.recordIds, ...tree.boundaryOut.recordIds], containerId: tree.containerId });
  for (const row of ordered) {
    if (!covered.has(row.id)) tree.recordIds.push(row.id);
  }
  // handoff 标注（R5）：前段最后的工具调用名含 transfer/handoff 且后段平级
  for (let i = 0; i < topSegments.length - 1; i++) {
    const seg = topSegments[i];
    if (seg.kind !== 'agent') continue;
    const lastStep = seg.steps.at(-1);
    const lastCalls = lastStep ? callsOf(byId.get(lastStep.decisionId)) : [];
    const next = topSegments[i + 1];
    if (lastCalls.some((c) => /transfer|handoff|delegate/i.test(c.name ?? '')) && next.kind === 'agent') {
      seg.handoffTo = next.name;
    }
  }
  tree.sections = topSegments;
  tree.mode = topSegments.some((s) => s.kind === 'agent') ? 'agent' : 'workflow';
  return tree;
}
