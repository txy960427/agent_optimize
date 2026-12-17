// A3 兼容防漂移：语义树在全部现网/离线 Trace 上必须与旧 mapping 的步骤切分一致。
// 这是"旧结论可复现"的硬约束：任何解析层改动导致步骤数/顺序漂移，此测试红。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createExportStore } from '../../services/api/export-store.mjs';
import { deriveSemanticTree } from '../../services/api/derive-semantic-tree.mjs';

function agentSegments(tree) {
  const out = [];
  (function walk(node) {
    if (!node) return;
    if (node.kind === 'agent') out.push(node);
    for (const step of node.steps ?? []) walk(step);
    for (const action of node.actions ?? []) walk(action.child);
    for (const child of node.children ?? []) walk(child);
    for (const section of node.sections ?? []) walk(section);
  })(tree);
  return out;
}

test('全部导出Trace：语义树步骤与旧mapping循环数量一致，决策记录集合一致', async () => {
  const store = createExportStore();
  const all = await store.load();
  assert(all.summaries.length >= 70, '夹具库应包含全部现网导出');
  const problems = [];
  for (const summary of all.summaries) {
    const detail = await store.detail(summary.id);
    let tree;
    try {
      tree = deriveSemanticTree(detail.observations);
    } catch (error) {
      problems.push({ id: summary.id, error: error.message });
      continue;
    }
    const steps = agentSegments(tree).flatMap((seg) => seg.steps);
    if (steps.length !== detail.mapping.loops.length) {
      problems.push({ id: summary.id, old: detail.mapping.loops.length, neu: steps.length });
      continue;
    }
    // 旧循环的锚点（model容器）按序对应新步骤的决策记录或其容器
    const oldAnchors = detail.mapping.loops.map((loop) => loop.anchorId);
    const newDecisionContainers = steps.map((step) => {
      if (step.containerId) return step.containerId;
      const decision = detail.observations.find((o) => o.id === step.decisionId);
      return decision?.parentObservationId ?? null;
    });
    assert.deepEqual(newDecisionContainers, oldAnchors, `Trace ${summary.id} 步骤锚点漂移`);
    // 每条记录的归属守恒（不丢不重）
    const seen = new Map();
    const mark = (id) => seen.set(id, (seen.get(id) ?? 0) + 1);
    (function walk(node) {
      if (!node) return;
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
    for (const row of detail.observations) {
      if (!seen.has(row.id)) problems.push({ id: summary.id, missing: row.id, name: row.name });
    }
    for (const [id, count] of seen) {
      if (count !== 1) problems.push({ id: summary.id, duplicated: id, count });
    }
  }
  assert.deepEqual(problems, [], '语义树与现网数据兼容性问题');
});

test('两条案例Trace：新步骤的环节记录覆盖旧mapping的全部环节记录', async () => {
  const store = createExportStore();
  const all = await store.load();
  for (const caseId of ['anomaly-1-selection-state-mismatch', 'anomaly-2-tool-arg-mismatch']) {
    const caseInfo = all.cases.find((c) => c.id === caseId);
    assert(caseInfo, `案例 ${caseId} 应存在`);
    for (const traceId of caseInfo.traceIds) {
      const detail = await store.detail(traceId);
      const tree = deriveSemanticTree(detail.observations);
      const steps = agentSegments(tree).flatMap((seg) => seg.steps);
      const newPhaseRecords = new Set(steps.flatMap((s) => Object.values(s.phases ?? {}).flat()));
      for (const loop of detail.mapping.loops) {
        for (const [phase, ids] of Object.entries(loop.phaseRecords)) {
          for (const id of ids) {
            assert(newPhaseRecords.has(id), `${caseId}/${traceId} 环节${phase} 记录 ${id} 在新树中丢失`);
          }
        }
      }
    }
  }
});
