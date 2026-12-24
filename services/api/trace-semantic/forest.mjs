// 原始观测森林：去重、冲突隔离、父链校验与无环化。只处理真实身份与父子事实。
const stable = (value) => JSON.stringify(value);

export function buildForest(facts) {
  const diagnostics = [];
  const records = [];
  const ordered = [...facts].sort(
    (a, b) => (a.startMs ?? Infinity) - (b.startMs ?? Infinity) || a.key.localeCompare(b.key),
  );
  const seen = new Map();
  for (const fact of ordered) {
    const signature = stable({ type: fact.sourceType, name: fact.name, parent: fact.parentObservationId, input: fact.input, output: fact.output });
    const first = seen.get(fact.observationId);
    if (first) {
      if (first.signature === signature) {
        diagnostics.push({ code: "duplicate_record", message: `重复观测已去重：${fact.observationId}`, recordKey: first.record.key });
        continue;
      }
      const conflictKey = `${fact.key}#conflict-${records.length + 1}`;
      const conflict = { ...fact, key: conflictKey, conflictOf: fact.key, duplicate: true };
      records.push(conflict);
      diagnostics.push({ code: "duplicate_record_conflict", message: `同号观测内容冲突：${fact.observationId}`, recordKey: conflictKey, sourceKey: fact.key });
      continue;
    }
    const record = { ...fact };
    seen.set(fact.observationId, { signature, record });
    records.push(record);
  }

  const byKey = new Map(records.map((record) => [record.key, record]));
  const uniqueByObs = new Map();
  for (const record of records) {
    if (record.duplicate) continue;
    if (uniqueByObs.has(record.observationId)) uniqueByObs.set(record.observationId, null);
    else uniqueByObs.set(record.observationId, record);
  }
  for (const record of records) {
    if (record.duplicate) {
      record.parentKey = null;
      continue;
    }
    if (!record.parentObservationId) {
      record.parentKey = null;
      continue;
    }
    const parent = uniqueByObs.get(record.parentObservationId);
    if (!parent) {
      const conflicted = records.some((item) => item.duplicate && item.conflictOf.startsWith(`["${record.traceId}",${JSON.stringify(record.parentObservationId)}]`));
      const code = conflicted ? "ambiguous_parent" : "missing_parent";
      diagnostics.push({ code, message: `${code === "ambiguous_parent" ? "父记录身份冲突" : "父记录缺失"}：${record.observationId} → ${record.parentObservationId}`, recordKey: record.key });
      record.parentKey = null;
    } else {
      record.parentKey = parent.key;
    }
  }

  // 切断父链环：每个环节点改为根并留诊断，不修改原始父字段。
  for (const record of records) {
    if (record.duplicate || record.parentKey == null) continue;
    const path = [];
    const seenPath = new Map();
    let current = record;
    while (current && current.parentKey != null) {
      if (seenPath.has(current.key)) {
        const cycle = path.slice(seenPath.get(current.key));
        for (const node of cycle) {
          if (node && node.parentKey != null) {
            node.parentKey = null;
            diagnostics.push({ code: "parent_cycle", message: `父子关系成环，已断开：${node.observationId}`, recordKey: node.key });
          }
        }
        break;
      }
      seenPath.set(current.key, path.length);
      path.push(current);
      current = byKey.get(current.parentKey);
    }
  }

  const children = new Map();
  for (const record of records) {
    if (!children.has(record.key)) children.set(record.key, []);
    if (record.parentKey && byKey.has(record.parentKey)) {
      if (!children.has(record.parentKey)) children.set(record.parentKey, []);
      children.get(record.parentKey).push(record);
    }
  }
  for (const list of children.values()) {
    list.sort((a, b) => (a.startMs ?? Infinity) - (b.startMs ?? Infinity) || a.key.localeCompare(b.key));
  }
  const roots = records.filter((record) => record.duplicate || record.parentKey == null);
  return { traceId: records[0]?.traceId ?? "", records, byKey, children, roots, diagnostics };
}
