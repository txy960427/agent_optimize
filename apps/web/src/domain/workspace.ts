import type { Investigation } from "./data";
import { mappingFor, type RealTrace, type SemanticTree } from "../api/realData";
import { projectTrace } from '@agent-optimize/shared/trace-workspace.mjs';
import { semanticTreeFromModel } from '@agent-optimize/shared/trace-semantic.mjs';

/** v2 语义模型优先投影为阅读树；旧记录仍走既有 semanticTree/映射。 */
export function semanticTreeFor(trace: RealTrace): SemanticTree | null {
  if (trace.semanticTree) return trace.semanticTree;
  if (trace.semanticModel) return semanticTreeFromModel(trace.semanticModel) as SemanticTree | null;
  return null;
}

export function workspaceFor(trace: RealTrace, inv: Investigation) {
  if (trace.semanticModel) return projectTrace(trace);
  if (trace.semanticTree?.sections.length) return projectTrace(trace);
  const map = mappingFor(trace, inv);
  if (!map.loops.length) return projectTrace(trace);
  // Old exports/manual mappings remain readable without inventing observation records.
  const tree: SemanticTree = {
    kind: "trace",
    traceId: trace.id,
    containerId: null,
    name: trace.name,
    startTime: trace.startTime,
    endTime: null,
    boundaryIn: { recordIds: map.requestIds },
    boundaryOut: { recordIds: map.deliveryIds },
    recordIds: [],
    rule: "legacy-reading-mapping",
    mode: "agent",
    sections: [
      {
        kind: "agent",
        name: trace.name,
        containerId: "legacy:" + trace.id,
        path: [trace.name],
        rule: "legacy-reading-mapping",
        startTime: trace.startTime,
        endTime: null,
        recordIds: [],
        steps: map.loops.map((loop) => ({
          kind: "step",
          index: loop.index,
          name: loop.title,
          decisionId: loop.modelIds?.[0] ?? null,
          modelIds: loop.modelIds ?? [],
          containerId: loop.anchorId,
          recordIds: [],
          actions: (loop.phaseRecords[4] ?? []).map((id) => ({
            recordId: id,
            name:
              trace.observations.find((o) => o.id === id)?.name ?? "执行记录",
            wrapperIds: [],
            rule: "legacy-reading-mapping",
          })),
          errorIds: [],
          rule: "legacy-reading-mapping",
          startTime: loop.startTime ?? trace.startTime,
          endTime: loop.endTime ?? null,
          phases: Object.fromEntries(
            [2, 3, 4, 5].map((phase) => [
              phase,
              loop.phaseRecords[phase as 2 | 3 | 4 | 5] ?? [],
            ]),
          ),
        })),
      },
    ],
  };
  return projectTrace({ ...trace, semanticTree: tree });
}

export function locatedPosition(trace: RealTrace, inv: Investigation) {
  return inv.location
    ? workspaceFor(trace, inv).positions.get(inv.location.key)
    : undefined;
}

export function scopedLocation(trace: RealTrace, inv: Investigation) {
  const position = locatedPosition(trace, inv);
  if (position?.kind !== "step" || !position.segment) return null;
  const tree = semanticTreeFor(trace);
  if (!tree) return null;
  return {
    trace: {
      ...trace,
      semanticModel: null,
      semanticTree: { ...tree, sections: [position.segment.source] },
    },
    inv: { ...inv, loop: position.index, location: undefined },
  };
}
