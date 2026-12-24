// 通用 Trace 语义模型（v2）前后端共用合同：版本、稳定键与轻量完整性校验。
// 服务端负责推导；网页与排查只消费经校验的模型并保留来源引用。
export const TRACE_SEMANTIC_SCHEMA_VERSION = 2;
export const TRACE_SEMANTIC_PARSER_VERSION = "trace-semantic-v2";
export const TRACE_SEMANTIC_MODES = ["legacy", "shadow", "v2"];

export const RELATION_CERTAINTIES = ["confirmed", "inferred", "unknown"];

/** 复合记录键：项目/来源由详情作用域选定，键内保留真实成员 Trace 与 Observation 身份。 */
export function recordKeyOf(traceId, observationId) {
  return JSON.stringify([String(traceId ?? ""), String(observationId ?? "")]);
}

export function segmentKeyOf(anchorKey) {
  return `seg:${anchorKey}`;
}

export function positionKeyOf(segmentKey, kind, anchorKey) {
  return `pos:${segmentKey}:${kind}:${anchorKey}`;
}

export function actionKeyOf(recordKey, callId) {
  return `act:${recordKey}:${callId == null ? "" : String(callId)}`;
}

export function semanticCountsOf(model) {
  return model?.counts ?? {
    records: 0,
    steps: 0,
    agentSteps: 0,
    flowSteps: 0,
    models: 0,
    tools: 0,
    errors: 0,
    warnings: 0,
    unclassified: 0,
  };
}

/**
 * 把新版语义模型投影成旧版阅读树形状（含多子段数组），仅供工作台/排查渐进迁移。
 * 这不是第二套推导：所有归属、步骤和顺序都直接来自传入模型。
 */
export function semanticTreeFromModel(model) {
  if (!model) return null;
  const idOf = new Map(model.records.map((record) => [record.key, record.observationId]));
  const ids = (keys) => (Array.isArray(keys) ? keys.map((key) => idOf.get(key)).filter(Boolean) : []);
  const segmentByKey = new Map(model.segments.map((segment) => [segment.key, segment]));
  const positionByKey = new Map(model.positions.map((position) => [position.key, position]));
  const actionByKey = new Map(model.actions.map((action) => [action.key, action]));

  const attachedChildKeys = new Set();
  for (const position of model.positions) {
    for (const key of position.childSegmentKeys ?? []) attachedChildKeys.add(key);
    for (const actionKey of position.actionKeys ?? []) {
      const action = actionByKey.get(actionKey);
      for (const key of action?.childSegmentKeys ?? []) attachedChildKeys.add(key);
    }
  }

  const buildSegments = new Map();
  const buildSegment = (segmentKey) => {
    if (buildSegments.has(segmentKey)) return buildSegments.get(segmentKey);
    const segment = segmentByKey.get(segmentKey);
    if (!segment) return null;
    const result = {
      kind: segment.kind,
      name: segment.name,
      containerId: idOf.get(segment.anchorKey) ?? null,
      path: segment.path,
      rule: segment.rule,
      startTime: segment.startTime,
      endTime: segment.endTime,
      recordIds: ids(segment.recordKeys),
      steps: [],
      hasDecision: segment.hasDecision,
      ...(segment.handoffTo ? { handoffTo: segment.handoffTo } : {}),
    };
    buildSegments.set(segmentKey, result);
    result.steps = (segment.positionKeys ?? [])
      .map((positionKey) => positionByKey.get(positionKey))
      .filter(Boolean)
      .map((position) => {
        const stepChildren = [...(position.childSegmentKeys ?? [])].map(buildSegment).filter(Boolean);
        const actionObjects = (position.actionKeys ?? [])
          .map((actionKey) => actionByKey.get(actionKey))
          .filter(Boolean);
        if (position.kind === "flow-step") {
          return {
            kind: "flow-step",
            index: position.ordinal,
            name: position.name,
            containerId: idOf.get(position.anchorKey ?? position.recordKeys?.[0]) ?? null,
            recordIds: ids(position.recordKeys),
            errorIds: ids(position.errorKeys),
            rule: position.rule,
            startTime: position.startTime,
            endTime: position.endTime,
            children: stepChildren,
          };
        }
        return {
          kind: "step",
          index: position.ordinal,
          name: position.name,
          decisionId: idOf.get(position.decisionKey) ?? null,
          modelIds: ids(position.modelKeys),
          containerId: idOf.get(position.anchorKey ?? position.decisionKey) ?? null,
          recordIds: ids(position.recordKeys),
          actions: actionObjects.map((action) => ({
            recordId: idOf.get(action.recordKey) ?? "",
            name: action.name,
            wrapperIds: [],
            rule: action.rule,
            ...(action.callId ? { callId: action.callId } : {}),
            children: (action.childSegmentKeys ?? []).map(buildSegment).filter(Boolean),
          })),
          errorIds: ids(position.errorKeys),
          rule: position.rule,
          startTime: position.startTime,
          endTime: position.endTime,
          phases: Object.fromEntries(
            Object.entries(position.phases ?? {}).map(([phase, keys]) => [phase, ids(keys)]),
          ),
          parallel: position.parallel === true,
          ...(position.followsSkill ? { followsSkill: position.followsSkill } : {}),
          ...(position.retryOf ? { retryOf: position.retryOf } : {}),
          children: stepChildren,
        };
      });
    const unattached = (segment.childSegmentKeys ?? [])
      .filter((childKey) => !attachedChildKeys.has(childKey))
      .map(buildSegment)
      .filter(Boolean);
    if (unattached.length) result.children = unattached;
    return result;
  };

  const sections = (model.roots ?? []).map(buildSegment).filter(Boolean);
  return {
    kind: "trace",
    traceId: model.traceId,
    containerId: null,
    name: sections[0]?.name ?? model.traceId,
    startTime: sections[0]?.startTime ?? "",
    endTime: sections.reduce((latest, section) => (!latest || (section.endTime ?? "") > latest ? section.endTime : latest), null),
    boundaryIn: { recordIds: ids(model.boundaries?.input) },
    boundaryOut: { recordIds: ids(model.boundaries?.output) },
    sections,
    recordIds: ids(model.looseRecordKeys),
    rule: `${model.parserVersion}:${model.mappingFingerprint}`,
    mode: sections.some((section) => section.kind === "agent") ? "agent" : "workflow",
  };
}

/**
 * 运行时结构校验：检查主归属、引用完整性与关系确定性取值。
 * 返回 { ok, errors }，不修改模型，不重新推导结构。
 */
export function validateSemanticModel(model) {
  const errors = [];
  if (!model || typeof model !== "object") return { ok: false, errors: ["模型必须为对象"] };
  if (model.schemaVersion !== TRACE_SEMANTIC_SCHEMA_VERSION) {
    errors.push(`不支持的结构版本：${String(model.schemaVersion)}`);
  }
  const arrays = ["records", "segments", "positions", "actions", "relations", "diagnostics"];
  for (const field of arrays) {
    if (!Array.isArray(model[field])) errors.push(`缺少数组字段：${field}`);
  }
  if (errors.length) return { ok: false, errors };
  const recordKeys = new Set();
  for (const record of model.records) {
    if (!record?.key) errors.push("记录缺少稳定键");
    else if (recordKeys.has(record.key)) errors.push(`记录键重复：${record.key}`);
    else recordKeys.add(record.key);
  }
  const segmentKeys = new Set(model.segments.map((s) => s.key));
  const positionKeys = new Set(model.positions.map((p) => p.key));
  const actionKeys = new Set(model.actions.map((a) => a.key));
  const refOk = (key, set, label) => {
    if (key == null) return true;
    if (!set.has(key)) {
      errors.push(`${label} 引用了不存在的键：${key}`);
      return false;
    }
    return true;
  };
  for (const segment of model.segments) {
    refOk(segment.anchorKey, recordKeys, `段 ${segment.key} 锚点`);
    refOk(segment.parentSegmentKey, segmentKeys, `段 ${segment.key} 父段`);
    for (const key of segment.childSegmentKeys ?? []) refOk(key, segmentKeys, `段 ${segment.key} 子段`);
    for (const key of segment.recordKeys ?? []) refOk(key, recordKeys, `段 ${segment.key} 记录`);
  }
  for (const position of model.positions) {
    refOk(position.segmentKey, segmentKeys, `位置 ${position.key} 段`);
    refOk(position.decisionKey, recordKeys, `位置 ${position.key} 决策`);
    for (const key of position.modelKeys ?? []) refOk(key, recordKeys, `位置 ${position.key} 模型`);
    for (const key of position.actionKeys ?? []) refOk(key, actionKeys, `位置 ${position.key} 动作`);
    for (const key of position.childSegmentKeys ?? []) refOk(key, segmentKeys, `位置 ${position.key} 子段`);
    for (const key of position.recordKeys ?? []) refOk(key, recordKeys, `位置 ${position.key} 记录`);
  }
  for (const action of model.actions) {
    refOk(action.recordKey, recordKeys, `动作 ${action.key} 记录`);
    refOk(action.positionKey, positionKeys, `动作 ${action.key} 位置`);
    for (const key of action.childSegmentKeys ?? []) refOk(key, segmentKeys, `动作 ${action.key} 子段`);
  }
  for (const relation of model.relations) {
    if (!RELATION_CERTAINTIES.includes(relation.certainty)) {
      errors.push(`关系 ${relation.kind} 确定性无效：${String(relation.certainty)}`);
    }
    if (!relation.fromKey || !relation.toKey) errors.push(`关系 ${relation.kind} 缺少端点`);
  }
  const owned = new Map();
  for (const record of model.records) {
    if (!record.owner?.kind || !record.owner?.key) {
      errors.push(`记录未归属：${record.observationId ?? record.key}`);
      continue;
    }
    if (owned.has(record.key)) errors.push(`记录重复归属：${record.key}`);
    owned.set(record.key, record.owner);
  }
  return { ok: errors.length === 0, errors };
}
