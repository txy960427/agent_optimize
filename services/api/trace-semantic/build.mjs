// 语义构建：在已校验的观测森林上识别运行段、步骤、动作、子段挂载与关系。
// 不读取网络、环境或模型；所有归属必须来自父子、调用号或显式类型。
import { createHash } from "node:crypto";
import {
  TRACE_SEMANTIC_PARSER_VERSION,
  TRACE_SEMANTIC_SCHEMA_VERSION,
  actionKeyOf,
  positionKeyOf,
  segmentKeyOf,
} from "@agent-optimize/shared/trace-semantic.mjs";
import { normalizeFacts } from "./adapters.mjs";
import { buildForest } from "./forest.mjs";

const hash = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16);

export function buildSemanticModel(observations, options = {}) {
  const facts = normalizeFacts(observations, options);
  const forest = buildForest(facts);
  const { traceId, records, byKey, children, roots } = forest;
  const diagnostics = [...forest.diagnostics];

  const segments = [];
  const positions = [];
  const actions = [];
  const relations = [];
  const boundary = { input: [], output: [] };
  const looseRecordKeys = [];
  const owners = new Map();
  const builtSegments = new Map();

  const childrenOf = (key) => children.get(key) ?? [];
  const descendantFacts = (key, { stopSegments = false } = {}) => {
    const out = [];
    const stack = [...childrenOf(key)];
    const seen = new Set();
    while (stack.length) {
      const fact = stack.pop();
      if (!fact || seen.has(fact.key)) continue;
      seen.add(fact.key);
      out.push(fact);
      if (stopSegments && kindCache.get(fact.key)) continue;
      stack.push(...childrenOf(fact.key));
    }
    return out;
  };
  const kindCache = new Map();
  const hasExplicitDescendant = (key) => {
    const stack = [...childrenOf(key)];
    const seen = new Set();
    while (stack.length) {
      const fact = stack.pop();
      if (!fact || seen.has(fact.key)) continue;
      seen.add(fact.key);
      if (fact.explicitKind) return true;
      stack.push(...childrenOf(fact.key));
    }
    return false;
  };
  // 显式语义优先；仅对「动作直接派发的结构容器」和「无显式段的普通根」保留旧版 workflow 启发式。
  const segmentKindOf = (fact) => {
    if (kindCache.has(fact.key)) return kindCache.get(fact.key);
    let kind = fact.explicitKind;
    if (
      !kind &&
      !fact.middleware &&
      ["CHAIN", "SPAN"].includes(fact.sourceType) &&
      fact.name !== "model" &&
      fact.name !== "tools" &&
      childrenOf(fact.key).length &&
      !hasExplicitDescendant(fact.key)
    ) {
      const descendants = descendantFacts(fact.key);
      const decisive = descendants.some((item) => item.isChat && (item.calls?.length ?? 0) > 0);
      const structural = descendants.some(
        (item) => !item.middleware && !item.isChat && !item.isAction && item.sourceType !== "TOOL",
      );
      const parent = byKey.get(fact.parentKey);
      const rootCandidate = fact.parentKey == null && !hasExplicitDescendant(fact.key);
      if (!decisive && structural && (parent?.isAction || rootCandidate)) kind = "workflow";
    }
    kindCache.set(fact.key, kind ?? null);
    return kind ?? null;
  };
  const subtreeKeys = (key, { stopSegments = true } = {}) => {
    const out = [];
    const stack = [key];
    const seen = new Set();
    while (stack.length) {
      const current = stack.pop();
      if (!current || seen.has(current)) continue;
      seen.add(current);
      out.push(current);
      const fact = byKey.get(current);
      if (stopSegments && current !== key && segmentKindOf(fact)) continue;
      for (const child of childrenOf(current)) stack.push(child.key);
    }
    return out;
  };
  const claim = (key, kind, ownerKey) => {
    if (!key || !byKey.has(key)) return;
    if (!owners.has(key)) owners.set(key, { kind, key: ownerKey });
  };
  const pushBoundary = (direction, key) => {
    for (const recordKey of subtreeKeys(key)) {
      if (!boundary[direction].includes(recordKey)) boundary[direction].push(recordKey);
      claim(recordKey, "boundary", direction === "input" ? "boundary:input" : "boundary:output");
    }
  };
  const ancestorChain = (key, stopKey) => {
    const out = [];
    const seen = new Set();
    let current = key;
    while (current && !seen.has(current)) {
      seen.add(current);
      out.push(current);
      if (current === stopKey) break;
      current = byKey.get(current)?.parentKey ?? null;
    }
    return out;
  };
  const addDiagnostic = (code, message, extra = {}) => {
    diagnostics.push({ code, message, ...extra });
  };

  function buildSegment(anchor, parentSegmentKey, path) {
    if (builtSegments.has(anchor.key)) return builtSegments.get(anchor.key);
    const kind = segmentKindOf(anchor) === "workflow" ? "workflow" : "agent";
    const name =
      anchor.metadata?.["gen_ai.agent.name"] ??
      anchor.metadata?.["gen_ai.workflow.name"] ??
      (anchor.name.replace(/^invoke_(agent|workflow)\s+/, "") || anchor.name);
    const segKey = segmentKeyOf(anchor.key);
    const segment = {
      key: segKey,
      kind,
      name: String(name || (kind === "workflow" ? "工作流" : "智能体")),
      anchorKey: anchor.key,
      parentSegmentKey: parentSegmentKey ?? null,
      path: [...path, String(name || kind)],
      depth: path.length,
      rule: anchor.op ? "metadata-semantics" : "agent-type",
      startTime: anchor.startTime,
      endTime: anchor.endTime,
      positionKeys: [],
      childSegmentKeys: [],
      recordKeys: [],
      hasDecision: false,
    };
    builtSegments.set(anchor.key, segment);
    segments.push(segment);
    claim(anchor.key, "segment", segKey);
    if (kind === "agent") buildAgentSegment(segment, anchor, path);
    else buildWorkflowSegment(segment, anchor, path);
    return segment;
  }

  function collectChildSegments(parentKey, anchorKey, wrappers = []) {
    const infos = [];
    for (const child of childrenOf(parentKey)) {
      if (segmentKindOf(child)) {
        infos.push({ anchor: child, directParentKey: parentKey, wrappers: [...wrappers] });
        continue;
      }
      if (child.middleware) continue;
      const nestedChildren = childrenOf(child.key);
      if (nestedChildren.length) {
        infos.push(...collectChildSegments(child.key, anchorKey, [...wrappers, child.key]));
      }
    }
    return infos;
  }

  function attachChildSegments(segment, anchor, childInfos) {
    for (const info of childInfos) {
      const childSegment = buildSegment(info.anchor, segment.key, segment.path);
      if (!segment.childSegmentKeys.includes(childSegment.key)) segment.childSegmentKeys.push(childSegment.key);
      const ancestors = new Set(ancestorChain(info.directParentKey, anchor.key));
      const attachedAction = actions.find(
        (action) => action.recordKey === info.directParentKey || ancestors.has(action.recordKey),
      );
      if (attachedAction) {
        if (!attachedAction.childSegmentKeys.includes(childSegment.key)) attachedAction.childSegmentKeys.push(childSegment.key);
        relations.push({
          kind: "dispatch",
          fromKey: attachedAction.key,
          toKey: childSegment.key,
          certainty: "confirmed",
          rule: "containment:action-child",
          evidence: [attachedAction.recordKey, info.anchor.key],
        });
        continue;
      }
      const attachedPosition = positions.find(
        (position) =>
          position.segmentKey === segment.key &&
          (ancestors.has(position.decisionKey) || (position.wrapperKeys ?? []).some((key) => ancestors.has(key))),
      );
      if (attachedPosition) {
        if (!attachedPosition.childSegmentKeys.includes(childSegment.key)) attachedPosition.childSegmentKeys.push(childSegment.key);
        relations.push({
          kind: "contains",
          fromKey: attachedPosition.key,
          toKey: childSegment.key,
          certainty: "confirmed",
          rule: "containment:wrapper-child",
          evidence: [info.directParentKey, info.anchor.key],
        });
        continue;
      }
      relations.push({
        kind: "contains",
        fromKey: segment.key,
        toKey: childSegment.key,
        certainty: "confirmed",
        rule: "containment:segment-child",
        evidence: [info.directParentKey, info.anchor.key],
      });
    }
  }

  function createAction({ fact, call, callId, positionKey, rule, certainty = "confirmed" }) {
    const key = actionKeyOf(fact.key, callId);
    if (actions.some((action) => action.key === key)) return actions.find((action) => action.key === key);
    const results = (fact.results ?? []).filter((result) => !callId || !result.callId || result.callId === callId);
    const action = {
      key,
      recordKey: fact.key,
      callId: callId ?? null,
      name: call?.name || fact.name || "未命名动作",
      args: call?.args,
      positionKey: positionKey ?? null,
      executionKeys: [fact.key],
      resultKeys: results.length ? [fact.key] : [],
      results,
      childSegmentKeys: [],
      state: fact.level === "ERROR" ? "error" : "done",
      rule,
      certainty,
    };
    actions.push(action);
    return action;
  }

  function linkAction(action, position) {
    if (!position) {
      addDiagnostic("action_owner_ambiguous", `动作缺少唯一归属：${action.name}`, { recordKey: action.recordKey, actionKey: action.key });
      return;
    }
    if (!position.actionKeys.includes(action.key)) position.actionKeys.push(action.key);
    relations.push({
      kind: "tool_call",
      fromKey: position.key,
      toKey: action.key,
      certainty: action.certainty,
      rule: action.rule,
      evidence: [action.recordKey, ...(action.callId ? [action.callId] : [])],
    });
  }

  function buildAgentSegment(segment, anchor, path) {
    const owned = [];
    const childInfos = [];
    const scan = (parentKey, wrappers) => {
      for (const child of childrenOf(parentKey)) {
        if (child.duplicate) continue;
        if (segmentKindOf(child)) {
          childInfos.push({ anchor: child, directParentKey: parentKey, wrappers: [...wrappers] });
          continue;
        }
        if (child.middleware) {
          owned.push({ fact: child, wrappers: [...wrappers], middleware: true, subtree: subtreeKeys(child.key) });
          continue;
        }
        const nested = childrenOf(child.key);
        const inlineBatch = child.inlineCalls?.length > 0 && nested.length === 0;
        if (!child.isChat && !child.isAction && !inlineBatch && (nested.length || child.name === "model" || child.name === "tools")) {
          owned.push({ fact: child, wrappers: [...wrappers], wrapper: true });
          scan(child.key, [...wrappers, child.key]);
          continue;
        }
        owned.push({ fact: child, wrappers: [...wrappers], inlineBatch });
        // 动作记录下可能直接挂子智能体（派发工具），必须继续向下发现子段。
        if (child.isAction && nested.length) scan(child.key, [...wrappers, child.key]);
      }
    };
    scan(anchor.key, []);

    const chats = owned
      .filter((entry) => entry.fact.isChat && !entry.middleware)
      .sort((a, b) => (a.fact.startMs ?? Infinity) - (b.fact.startMs ?? Infinity) || a.fact.key.localeCompare(b.fact.key));
    const chatPositions = new Map();
    chats.forEach((entry, index) => {
      const chat = entry.fact;
      const posKey = positionKeyOf(segment.key, "decision", chat.key);
      const position = {
        key: posKey,
        segmentKey: segment.key,
        kind: "decision",
        ordinal: 0,
        stepIndex: index + 1,
        name: `步骤 ${index + 1}`,
        anchorKey: chat.key,
        decisionKey: chat.key,
        modelKeys: [chat.key],
        wrapperKeys: [],
        actionKeys: [],
        childSegmentKeys: [],
        recordKeys: [],
        errorKeys: chat.level === "ERROR" ? [chat.key] : [],
        phases: { 2: [], 3: [chat.key], 4: [], 5: [] },
        rule: "decision-cycle",
        certainty: "confirmed",
        startTime: chat.startTime,
        endTime: chat.endTime,
        parallel: false,
      };
      positions.push(position);
      segment.positionKeys.push(posKey);
      chatPositions.set(chat.key, position);
      claim(chat.key, "position", posKey);
    });
    segment.hasDecision = chats.length > 0;

    // 包装层：仅当只包住一个决策时归该步骤；共享包装留在段级。
    const wrapperEntries = owned.filter((entry) => entry.wrapper);
    for (const entry of wrapperEntries) {
      const wrapperKey = entry.fact.key;
      const ownersOfChats = chats.filter((chatEntry) => chatEntry.wrappers.includes(wrapperKey));
      if (ownersOfChats.length === 1) {
        const position = chatPositions.get(ownersOfChats[0].fact.key);
        if (position && !position.wrapperKeys.includes(wrapperKey)) {
          position.wrapperKeys.push(wrapperKey);
          position.phases[3].push(wrapperKey);
          claim(wrapperKey, "position", position.key);
        }
      }
    }

    // 中间件与边界：before/after_agent 归边界，before/after_model 按时间落入对应步骤。
    for (const entry of owned.filter((item) => item.middleware)) {
      const fact = entry.fact;
      const name = fact.name;
      if (/\.before_agent$/.test(name) || /\.before_/.test(name) && !/\.before_model$/.test(name)) {
        pushBoundary("input", fact.key);
        continue;
      }
      if (/\.after_agent$/.test(name) || /\.after_/.test(name) && !/\.after_model$/.test(name)) {
        pushBoundary("output", fact.key);
        continue;
      }
      if (/\.before_model$/.test(name)) {
        const target = chats.find((chatEntry) => (chatEntry.fact.startMs ?? Infinity) >= (fact.startMs ?? -Infinity)) ?? chats.at(-1);
        const position = target && chatPositions.get(target.fact.key);
        if (position) {
          position.phases[2].push(fact.key);
          claim(fact.key, "position", position.key);
        } else {
          for (const key of entry.subtree ?? [fact.key]) claim(key, "segment", segment.key);
        }
        continue;
      }
      if (/\.after_model$/.test(name)) {
        const target = [...chats].reverse().find((chatEntry) => (chatEntry.fact.startMs ?? Infinity) <= (fact.startMs ?? -Infinity)) ?? chats[0];
        const position = target && chatPositions.get(target.fact.key);
        if (position) {
          position.phases[3].push(fact.key);
          claim(fact.key, "position", position.key);
        } else {
          for (const key of entry.subtree ?? [fact.key]) claim(key, "segment", segment.key);
        }
        continue;
      }
      for (const key of entry.subtree ?? [fact.key]) claim(key, "segment", segment.key);
    }

    // 空 model 容器保留为异常步骤，不伪造模型调用。
    const ownedChatKeys = new Set(chats.map((entry) => entry.fact.key));
    for (const entry of wrapperEntries) {
      if (entry.fact.name !== "model") continue;
      const subtree = subtreeKeys(entry.fact.key).filter((key) => key !== entry.fact.key);
      const hasChatInside = subtree.some((key) => ownedChatKeys.has(key));
      if (hasChatInside) continue;
      const posKey = positionKeyOf(segment.key, "decision", entry.fact.key);
      if (positions.some((position) => position.key === posKey)) continue;
      const position = {
        key: posKey,
        segmentKey: segment.key,
        kind: "decision",
        ordinal: 0,
        stepIndex: segment.positionKeys.length + 1,
        name: `步骤 ${segment.positionKeys.length + 1}`,
        anchorKey: entry.fact.key,
        decisionKey: null,
        modelKeys: [],
        wrapperKeys: [entry.fact.key],
        actionKeys: [],
        childSegmentKeys: [],
        recordKeys: [],
        errorKeys: entry.fact.level === "ERROR" ? [entry.fact.key] : [],
        phases: { 2: [], 3: [entry.fact.key], 4: [], 5: [] },
        rule: "empty-model-container",
        certainty: "confirmed",
        startTime: entry.fact.startTime,
        endTime: entry.fact.endTime,
        parallel: false,
      };
      positions.push(position);
      segment.positionKeys.push(posKey);
      claim(entry.fact.key, "position", posKey);
    }

    // 动作归属：先按作用域内调用号，再按显式父子；无依据保留待确认，不按时间硬绑。
    const callOwners = new Map();
    for (const entry of chats) {
      for (const call of entry.fact.calls ?? []) {
        if (!call?.id) continue;
        if (!callOwners.has(call.id)) callOwners.set(call.id, []);
        callOwners.get(call.id).push(chatPositions.get(entry.fact.key));
      }
    }
    const actionEntries = [];
    for (const entry of owned) {
      const fact = entry.fact;
      if (fact.isAction) {
        actionEntries.push({ fact, call: null, callId: fact.callId, inline: false });
      } else if (entry.inlineBatch) {
        for (const call of fact.inlineCalls) {
          actionEntries.push({ fact, call, callId: call.id ?? null, inline: true });
        }
      }
    }
    const recordUse = new Map();
    for (const item of actionEntries) {
      const { fact, call, callId, inline } = item;
      let position = null;
      let rule = "unassigned";
      let certainty = "unknown";
      if (callId) {
        const candidates = (callOwners.get(callId) ?? []).filter(Boolean);
        if (candidates.length === 1) {
          position = candidates[0];
          rule = "call-id";
          certainty = "confirmed";
        } else if (candidates.length > 1) {
          addDiagnostic("call_id_ambiguous", `调用号在段内不唯一：${callId}`, { recordKey: fact.key, segmentKey: segment.key });
        }
      }
      if (!position) {
        const parent = byKey.get(fact.parentKey);
        const explicitOwner = parent && chatPositions.get(parent.key);
        if (explicitOwner) {
          position = explicitOwner;
          rule = "explicit-parent";
          certainty = "confirmed";
        }
      }
      const action = createAction({ fact, call, callId, positionKey: position?.key ?? null, rule, certainty });
      if (!inline) recordUse.set(fact.key, (recordUse.get(fact.key) ?? 0) + 1);
      if (position) linkAction(action, position);
      else linkAction(action, null);
    }
    // 内联批次可能一条记录承载多个调用：记录本身归属段级一次，避免重复计数。
    for (const [recordKey, count] of recordUse) {
      if (count === 1) claim(recordKey, "action", actions.find((a) => a.recordKey === recordKey)?.key ?? segment.key);
      else claim(recordKey, "segment", segment.key);
    }
    for (const entry of owned.filter((item) => item.inlineBatch)) {
      claim(entry.fact.key, "segment", segment.key);
    }

    // 段内未归属的普通记录（检索、包装残留等）归段级，保证原始记录可见。
    for (const entry of owned) {
      const fact = entry.fact;
      if (owners.has(fact.key)) continue;
      if (entry.middleware) continue;
      segment.recordKeys.push(fact.key);
      if (!owners.has(fact.key)) claim(fact.key, "segment", segment.key);
    }

    attachChildSegments(segment, anchor, childInfos);
  }

  function buildWorkflowSegment(segment, anchor, path) {
    const childInfos = [];
    const direct = childrenOf(anchor.key);
    let ordinal = 0;
    const makeFlowPosition = (flowAnchor, recordKeys, modelKeys, rule) => {
      const posKey = positionKeyOf(segment.key, "flow-step", flowAnchor.key);
      const position = {
        key: posKey,
        segmentKey: segment.key,
        kind: "flow-step",
        ordinal: 0,
        stepIndex: ++ordinal,
        name: flowAnchor.name || `流程节点 ${ordinal}`,
        anchorKey: flowAnchor.key,
        decisionKey: null,
        modelKeys,
        wrapperKeys: [],
        actionKeys: [],
        childSegmentKeys: [],
        recordKeys,
        errorKeys: recordKeys.filter((key) => byKey.get(key)?.level === "ERROR"),
        phases: {},
        rule,
        certainty: "confirmed",
        startTime: flowAnchor.startTime,
        endTime: flowAnchor.endTime,
      };
      positions.push(position);
      segment.positionKeys.push(posKey);
      claim(flowAnchor.key, "position", posKey);
      for (const key of recordKeys) claim(key, "position", posKey);
      return position;
    };
    for (const child of direct) {
      if (child.duplicate) continue;
      if (segmentKindOf(child)) {
        childInfos.push({ anchor: child, directParentKey: anchor.key, wrappers: [] });
        continue;
      }
      if (child.middleware) {
        if (/\.before_agent$/.test(child.name)) pushBoundary("input", child.key);
        else if (/\.after_agent$/.test(child.name)) pushBoundary("output", child.key);
        else {
          for (const key of subtreeKeys(child.key)) claim(key, "segment", segment.key);
        }
        continue;
      }
      const nested = childrenOf(child.key);
      if (child.isChat) {
        const position = makeFlowPosition(child, [child.key], [child.key], "flow-direct-model");
        if (child.level === "ERROR") position.errorKeys = [child.key];
        continue;
      }
      if (child.isAction || (child.inlineCalls?.length > 0 && !nested.length)) {
        const multiple = child.inlineCalls?.length > 1;
        const keys = multiple ? [child.key] : [child.key];
        const position = makeFlowPosition(child, keys, [], "flow-direct-action");
        const calls = child.inlineCalls?.length ? child.inlineCalls : [null];
        for (const call of calls) {
          const action = createAction({
            fact: child,
            call,
            callId: call?.id ?? child.callId ?? null,
            positionKey: position.key,
            rule: "flow-direct-action",
          });
          linkAction(action, position);
        }
        continue;
      }
      if (nested.length) {
        const keys = [];
        const models = [];
        const stack = [child.key];
        const seen = new Set();
        while (stack.length) {
          const key = stack.pop();
          if (!key || seen.has(key)) continue;
          seen.add(key);
          const fact = byKey.get(key);
          if (key !== child.key && segmentKindOf(fact)) {
            childInfos.push({ anchor: fact, directParentKey: byKey.get(key).parentKey, wrappers: [], ownerFlowAnchor: child.key });
            continue;
          }
          if (key !== child.key) {
            keys.push(key);
            if (fact?.isChat) models.push(key);
          }
          for (const next of childrenOf(key)) stack.push(next.key);
        }
        const position = makeFlowPosition(child, [child.key, ...keys], models, "flow-node");
        position.errorKeys = [child.key, ...keys].map((key) => byKey.get(key)).filter((f) => f?.level === "ERROR").map((f) => f.key);
        if (child.isChat) position.modelKeys.push(child.key);
        // 节点内直接动作（非子段）也独立可见。
        for (const key of [child.key, ...keys]) {
          const fact = byKey.get(key);
          if (fact?.isAction) {
            const action = createAction({ fact, call: null, callId: fact.callId, positionKey: position.key, rule: "flow-node-action" });
            linkAction(action, position);
            claim(key, "action", action.key);
          }
        }
        continue;
      }
      // 叶子结构节点（检索、规则等）保留为流程节点。
      makeFlowPosition(child, [child.key], [], "flow-node");
    }
    // 把节点内发现的子段挂到对应流程节点；根直属的子段挂段级。
    for (const info of childInfos) {
      if (info.ownerFlowAnchor) {
        const position = positions.find((p) => p.segmentKey === segment.key && (p.recordKeys ?? []).includes(info.ownerFlowAnchor));
        if (position) {
          const childSegment = buildSegment(info.anchor, segment.key, segment.path);
          if (!position.childSegmentKeys.includes(childSegment.key)) position.childSegmentKeys.push(childSegment.key);
          if (!segment.childSegmentKeys.includes(childSegment.key)) segment.childSegmentKeys.push(childSegment.key);
          relations.push({
            kind: "contains",
            fromKey: position.key,
            toKey: childSegment.key,
            certainty: "confirmed",
            rule: "containment:flow-node-child",
            evidence: [info.directParentKey, info.anchor.key],
          });
          continue;
        }
      }
    }
    attachChildSegments(
      segment,
      anchor,
      childInfos.filter((info) => !info.ownerFlowAnchor),
    );
  }

  // —— 顶层发现：显式段优先；普通根下的显式段提升为顶层，不吞其他根 ——
  const topAnchors = [];
  const visitedExplicit = new Set();
  const findExplicit = (parentKey) => {
    for (const child of childrenOf(parentKey)) {
      if (child.duplicate) continue;
      if (segmentKindOf(child)) {
        if (!visitedExplicit.has(child.key)) {
          visitedExplicit.add(child.key);
          topAnchors.push(child);
        }
        continue;
      }
      if (child.middleware) continue;
      findExplicit(child.key);
    }
  };
  for (const root of roots) {
    if (root.duplicate) continue;
    if (segmentKindOf(root)) {
      if (!visitedExplicit.has(root.key)) {
        visitedExplicit.add(root.key);
        topAnchors.push(root);
      }
      continue;
    }
    if (root.middleware) {
      if (/\.before_agent$/.test(root.name) || /\.before_/.test(root.name)) pushBoundary("input", root.key);
      else if (/\.after_agent$/.test(root.name) || /\.after_/.test(root.name)) pushBoundary("output", root.key);
      continue;
    }
    findExplicit(root.key);
  }
  topAnchors.sort((a, b) => (a.startMs ?? Infinity) - (b.startMs ?? Infinity) || a.key.localeCompare(b.key));
  for (const anchor of topAnchors) buildSegment(anchor, null, []);

  // 交接线索：顶层相邻 agent 的最后一个决策含 transfer/handoff/delegate 工具名；
  // 仅工具名线索归 inferred，不当作已证实的交接协议。
  for (let index = 0; index < segments.length - 1; index++) {
    const segment = segments[index];
    const next = segments[index + 1];
    if (segment.parentSegmentKey || next.parentSegmentKey || segment.kind !== "agent" || next.kind !== "agent") continue;
    const lastPosition = [...positions].reverse().find((p) => p.segmentKey === segment.key && p.kind === "decision" && p.decisionKey);
    const chat = lastPosition ? byKey.get(lastPosition.decisionKey) : null;
    const calls = chat?.calls ?? [];
    if (calls.some((call) => /transfer|handoff|delegate/i.test(String(call.name ?? "")))) {
      segment.handoffTo = next.name;
      relations.push({
        kind: "handoff",
        fromKey: lastPosition.key,
        toKey: next.key,
        certainty: "inferred",
        rule: "tool-name-handoff",
        evidence: [lastPosition.decisionKey, ...calls.map((call) => String(call.name ?? ""))],
      });
    }
  }

  // 其余未归属记录（普通包装、孤立记录、冲突版本）保留在 Trace 级，不伪造步骤。
  for (const record of records) {
    if (owners.has(record.key)) continue;
    looseRecordKeys.push(record.key);
    claim(record.key, "loose", "trace:loose");
    if (!record.duplicate && !record.parentKey && !record.explicitKind) {
      // 孤立根记录本身已可见，不报错；只有缺少父链时才提示。
    }
  }

  // 生成段内时间重叠关系（只表达时间事实，不推断调度或依赖）。
  for (const segment of segments) {
    const segPositions = positions.filter((p) => p.segmentKey === segment.key);
    for (let i = 0; i < segPositions.length; i++) {
      for (let j = i + 1; j < segPositions.length; j++) {
        const a = segPositions[i];
        const b = segPositions[j];
        const aStart = byKey.get(a.decisionKey ?? a.recordKeys[0])?.startMs;
        const aEnd = byKey.get(a.decisionKey ?? a.recordKeys[0])?.endMs;
        const bStart = byKey.get(b.decisionKey ?? b.recordKeys[0])?.startMs;
        const bEnd = byKey.get(b.decisionKey ?? b.recordKeys[0])?.endMs;
        if ([aStart, aEnd, bStart, bEnd].every(Number.isFinite) && aStart < bEnd && bStart < aEnd) {
          relations.push({
            kind: "time_overlap",
            fromKey: a.key,
            toKey: b.key,
            certainty: "confirmed",
            rule: "time-interval-overlap",
          });
          a.parallel = true;
          b.parallel = true;
        }
      }
    }
    // 段内序号统一从 1 连续编号。
    segPositions.forEach((position, index) => {
      position.ordinal = index + 1;
      position.stepIndex = index + 1;
    });
  }

  // 把归属写回记录，并补齐动作结果与未归属动作的原始引用。
  for (const record of records) {
    record.owner = owners.get(record.key) ?? { kind: "loose", key: "trace:loose" };
    if (!owners.has(record.key)) {
      owners.set(record.key, record.owner);
      if (!looseRecordKeys.includes(record.key)) looseRecordKeys.push(record.key);
    }
  }
  for (const segment of segments) {
    segment.positionKeys = positions.filter((p) => p.segmentKey === segment.key).map((p) => p.key);
  }

  const model = {
    schemaVersion: TRACE_SEMANTIC_SCHEMA_VERSION,
    parserVersion: TRACE_SEMANTIC_PARSER_VERSION,
    traceId,
    roots: segments.filter((s) => !s.parentSegmentKey).map((s) => s.key),
    records,
    segments,
    positions,
    actions,
    relations,
    diagnostics,
    boundaries: boundary,
    looseRecordKeys,
    counts: {
      records: records.length,
      steps: positions.filter((p) => p.kind === "decision").length,
      agentSteps: positions.filter((p) => p.kind === "decision").length,
      flowSteps: positions.filter((p) => p.kind === "flow-step").length,
      models: records.filter((r) => r.isChat).length,
      tools: actions.length,
      errors: records.filter((r) => r.level === "ERROR").length,
      warnings: records.filter((r) => r.level === "WARNING").length,
      unclassified: looseRecordKeys.length,
      segments: segments.length,
    },
    completeness: {
      complete: !diagnostics.some((d) => d.code === "duplicate_record_conflict"),
      reasons: diagnostics.filter((d) => d.code === "duplicate_record_conflict").map((d) => d.message),
    },
  };
  model.mappingFingerprint = hash({
    schemaVersion: model.schemaVersion,
    parserVersion: model.parserVersion,
    traceId: model.traceId,
    roots: model.roots,
    records: records.map((r) => [r.key, r.owner, r.parentKey]),
    segments: segments.map((s) => [s.key, s.kind, s.anchorKey, s.parentSegmentKey, s.childSegmentKeys]),
    positions: positions.map((p) => [p.key, p.segmentKey, p.kind, p.decisionKey, p.modelKeys, p.actionKeys, p.childSegmentKeys]),
    actions: actions.map((a) => [a.key, a.recordKey, a.positionKey, a.callId, a.childSegmentKeys]),
    relations: relations.map((r) => [r.kind, r.fromKey, r.toKey, r.certainty, r.rule]),
  });
  return model;
}
