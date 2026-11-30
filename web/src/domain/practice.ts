import type {
  Investigation,
  Observation,
  PracticeState,
  StepCheck,
} from "./data";
import { deriveDecision } from "./data";
import { locatedPosition, scopedLocation } from './workspace';
import {
  mappingFor,
  messagesOf,
  roleOf,
  contextGroup,
  type RealTrace,
  type SemanticSegment,
  type SemanticStep,
  type SemanticFlowStep,
} from "../api/realData";

export const emptyCheck = (): StepCheck => ({
  expected: "",
  verdict: "",
  note: "",
  missing: "",
});
export function practiceState(inv: Investigation): PracticeState {
  return (
    inv.practice ?? {
      pane: inv.stage === 1 ? "judge" : "inspect",
      scope: "all",
      stepChecks: {
        [inv.loop]: {
          expected: inv.expected,
          verdict: "",
          note: inv.symptom,
          missing: inv.pending,
        },
      },
      rootSubmitted: inv.stage >= 3,
    }
  );
}
// 语义步骤索引：旧 loop.index ↔ 语义树 step（含子运行跳转线索）。
// 语义树存在时以它为准（步骤隔离/派发下钻）；不存在时回退旧 mapping，行为不变。
export type ChildSegmentLink = {
  name: string;
  kind: "agent" | "workflow";
  containerId: string;
  decisionId: string | null;
  path: string[];
};
function semanticStepIndex(trace: RealTrace) {
  const index = new Map<
    number,
    { step: SemanticStep; segment: SemanticSegment; children: ChildSegmentLink[] }
  >();
  const tree = trace.semanticTree;
  if (!tree) return index;
  let counter = 0;
  // 只索引顶层段（主agent / handoff平级段）；嵌套子段通过跳转线索下钻，不占步骤编号。
  const visit = (segment: SemanticSegment) => {
    for (const step of segment.steps) {
      if (step.kind !== "step") continue;
      counter += 1;
      const children: ChildSegmentLink[] = [];
      const pushChild = (child: SemanticSegment | undefined) => {
        if (!child) return;
        const firstStep = child.steps[0];
        children.push({
          name: child.name,
          kind: child.kind,
          containerId: child.containerId,
          decisionId:
            firstStep && firstStep.kind === "step" ? firstStep.decisionId : null,
          path: child.path,
        });
      };
      pushChild(step.child);
      for (const action of step.actions) pushChild(action.child);
      index.set(counter, { step, segment, children });
    }
  };
  for (const section of tree.sections) visit(section);
  return index;
}
export function stepsFor(trace: RealTrace, inv: Investigation) {
  const scoped=scopedLocation(trace,inv);
  if(scoped){trace=scoped.trace;inv=scoped.inv;}
  const byId = new Map(trace.observations.map((o) => [o.id, o]));
  const semantic = semanticStepIndex(trace);
  // 语义树存在时以主agent段步骤为准（子agent循环不拍平）；旧mapping仅作回退。
  if (semantic.size && trace.semanticTree) {
    let index = 0;
    const loops = trace.semanticTree.sections
      .filter((s) => s.kind === "agent")
      .flatMap((seg) =>
        seg.steps
          .filter((s): s is SemanticStep => s.kind === "step")
          .map((s) => {
            index += 1;
            return {
              id: "semantic-step:" + (s.containerId ?? s.decisionId ?? index),
              index,
              title: "模型决策 " + index,
              anchorId: s.containerId ?? s.decisionId ?? "",
              owner: seg.name,
              modelIds: s.modelIds,
              phaseRecords: {
                2: s.phases?.[2] ?? [],
                3: s.phases?.[3] ?? [],
                4: s.phases?.[4] ?? [],
                5: s.phases?.[5] ?? [],
              } as Record<number, string[]>,
            };
          }),
      );
    return loops.map((loop) => {
      const records = Object.values(loop.phaseRecords)
        .flatMap((ids) => ids ?? [])
        .map((id) => byId.get(id))
        .filter((o): o is Observation => !!o);
      const models = (loop.modelIds ?? [])
        .map((id) => byId.get(id))
        .filter((o): o is Observation => !!o);
      const model = models[0];
      const messages = messagesOf(model?.input) ?? [];
      const feedback = messages.filter(
        (m, i) =>
          contextGroup(m, i, messages) === "feedback" && roleOf(m) === "tool",
      );
      const semanticEntry = semantic.get(loop.index);
      return {
        loop,
        records,
        models,
        model,
        messages,
        feedback,
        actions: (loop.phaseRecords[4] ?? [])
          .map((id) => byId.get(id))
          .filter((o): o is Observation => !!o),
        errors: records.filter((o) => o.level === "ERROR"),
        childSegments: semanticEntry?.children ?? [],
        semanticStep: semanticEntry?.step ?? null,
      };
    });
  }
  return mappingFor(trace, inv).loops.map((loop) => {
    const records = Object.values(loop.phaseRecords)
      .flatMap((ids) => ids ?? [])
      .map((id) => byId.get(id))
      .filter((o): o is Observation => !!o);
    const models = (loop.modelIds ?? [])
      .map((id) => byId.get(id))
      .filter((o): o is Observation => !!o);
    const model = models[0];
    const messages = messagesOf(model?.input) ?? [];
    const feedback = messages.filter(
      (m, i) =>
        contextGroup(m, i, messages) === "feedback" && roleOf(m) === "tool",
    );
    const semanticEntry = semantic.get(loop.index);
    return {
      loop,
      records,
      models,
      model,
      messages,
      feedback,
      actions: (loop.phaseRecords[4] ?? [])
        .map((id) => byId.get(id))
        .filter((o): o is Observation => !!o),
      errors: records.filter((o) => o.level === "ERROR"),
      // 规则1：子运行跳转线索（派发步骤/反向嵌套步骤）
      childSegments: semanticEntry?.children ?? [],
      semanticStep: semanticEntry?.step ?? null,
    };
  });
}
export function associatedModels(trace: RealTrace, inv: Investigation) {
  const scoped=scopedLocation(trace,inv);
  if(scoped){trace=scoped.trace;inv=scoped.inv;}
  if(inv.location)return [];
  const steps = stepsFor(trace, inv),
    step = steps.find((s) => s.loop.index === inv.loop);
  if (!step) return [];
  // 本步动作产生的 tool_call_id 集合（动作输出 + LangChain ToolMessage 输入两种形态都收）。
  const calls = new Set<string>();
  const collectCallId = (m: Record<string, unknown>) => {
    const id =
      m.tool_call_id ??
      (m.kwargs as Record<string, unknown> | undefined)?.tool_call_id;
    if (typeof id === "string" && id) calls.add(id);
  };
  for (const action of step.actions) {
    for (const m of messagesOf(action.output) ?? []) collectCallId(m);
    if (action.output && typeof action.output === "object")
      collectCallId(action.output as Record<string, unknown>);
    if (action.input && typeof action.input === "object")
      collectCallId(action.input as Record<string, unknown>);
  }
  const receivesFeedback = (model: Observation) =>
    (messagesOf(model.input) ?? []).some((m) =>
      calls.has(
        String(
          m.tool_call_id ??
            (m.kwargs as Record<string, unknown> | undefined)?.tool_call_id ??
            "",
        ),
      ),
    );
  // 规则1：语义树存在时，D1候选=本步决策调用 + 同段后续接收本步动作反馈的调用；
  // 子agent的决策不混入父步骤，通过跳转线索下钻。
  if (step.semanticStep) {
    const byId = new Map(trace.observations.map((o) => [o.id, o]));
    const own = step.semanticStep.modelIds
      .map((id) => byId.get(id))
      .filter((o): o is Observation => !!o)
      .map((model) => ({ model, step: inv.loop, own: true }));
    const ownIds = new Set(own.map((item) => item.model.id));
    const followers = steps
      .filter(
        (s) =>
          s.loop.index > inv.loop &&
          s.semanticStep &&
          s.loop.owner === step.loop.owner,
      )
      .flatMap((s) =>
        s.models
          .filter((model) => !ownIds.has(model.id) && receivesFeedback(model))
          .map((model) => ({ model, step: s.loop.index, own: false })),
      );
    return [...own, ...followers];
  }
  return steps
    .flatMap((s) =>
      s.models.map((model) => ({
        model,
        step: s.loop.index,
        own: s.loop.index === inv.loop,
      })),
    )
    .filter(
      (item) =>
        item.own || (item.step > inv.loop && receivesFeedback(item.model)),
    );
}
// —— C 跨trace关联线索 ——
// 同Session的其他运行按时间升序作为对照候选；已加入对照的不再推荐。
export function contrastCandidates(trace: RealTrace, inv: Investigation) {
  const chosen = new Set(inv.contrastIds ?? []);
  return (trace.related ?? [])
    .filter((r) => r.id !== trace.id && !chosen.has(r.id))
    .sort((a, b) => (a.startTime ?? "").localeCompare(b.startTime ?? ""));
}
// —— SOP 语义规则（A4）——
// 规则2：定位到的步骤没有决策模型（workflow 流程节点/空 model 容器）时，
// D1 三判据无对象可评，短路进入 H4（工具/流程执行检查）。
export type StepTarget =
  | { kind: "step"; step: ReturnType<typeof stepsFor>[number] }
  | { kind: "flow-step"; segment: SemanticSegment; step: SemanticFlowStep };
export function decisionRoute(
  trace: RealTrace,
  inv: Investigation,
  target?: StepTarget,
): { skipD1: boolean; entry: "D1" | "H4"; reason: string } {
  if(inv.location?.entry==='H4')return {skipD1:true,entry:'H4',reason:'当前定位位置无已选决策模型，检查本位置的执行与返回记录。'};
  if (target?.kind === "flow-step") {
    return {
      skipD1: true,
      entry: "H4",
      reason: `「${target.step.name}」是代码流程节点，无模型决策可评；直接检查工具/流程执行（H4）。`,
    };
  }
  const step =
    target?.kind === "step"
      ? target.step
      : stepsFor(trace, inv).find((s) => s.loop.index === inv.loop);
  if (step && !step.model) {
    return {
      skipD1: true,
      entry: "H4",
      reason: "当前步骤没有决策模型记录（流程执行或记录缺失）；D1 无对象，直接进入 H4。",
    };
  }
  return { skipD1: false, entry: "D1", reason: "当前步骤有决策模型，按 D1 三判据评估。" };
}
// 规则3：H4 工具证据严格限定当前步骤——只取本步骤动作记录（含其包装），
// 不倒全 trace 工具；workflow 流程步骤取该节点容器及其子记录。
export function stepToolEvidence(
  trace: RealTrace,
  inv: Investigation,
  target?: { segment: SemanticSegment; step: SemanticFlowStep },
): Observation[] {
  const located=locatedPosition(trace,inv);
  if(located){
    const ids=located.kind==='step'?located.executions.map(e=>e.recordId):located.ids;
    return [...new Set(ids)].map(id=>trace.observations.find(o=>o.id===id)).filter((o):o is Observation=>!!o);
  }
  const byId = new Map(trace.observations.map((o) => [o.id, o]));
  if (target) {
    const ids = [target.step.containerId, ...target.step.recordIds];
    return ids
      .map((id) => byId.get(id))
      .filter((o): o is Observation => !!o);
  }
  const semantic = semanticStepIndex(trace).get(inv.loop);
  if (semantic) {
    const ids = semantic.step.actions.map((a) => a.recordId);
    return ids
      .map((id) => byId.get(id))
      .filter((o): o is Observation => !!o);
  }
  // 回退：旧 mapping 当前 loop 的④环节记录（同样限本步，绝不全 trace）
  const step = stepsFor(trace, inv).find((s) => s.loop.index === inv.loop);
  return step?.actions ?? [];
}
// Preserve the previous decisions for review when their basis changes.
export function resetDecisions(
  inv: Investigation,
  reason: string,
): Partial<Investigation> {
  return {
    answers: {},
    decisionNotes: {},
    verdicts: { complete: "", precise: "", consistent: "" },
    notes: { complete: "", precise: "", consistent: "" },
    pending: "",
    noIssue: false,
    verificationResult: "",
    history: [
      ...inv.history,
      reason +
        "；原判断：" +
        JSON.stringify({
          loop: inv.loop,
          model: inv.modelObservationId,
          verdicts: inv.verdicts,
          notes: inv.notes,
          answers: inv.answers,
          decisionNotes: inv.decisionNotes,
          verificationResult: inv.verificationResult,
        }),
    ],
  };
}
export function keepAnswersBefore(inv: Investigation, node: string) {
  const path = deriveDecision(inv.verdicts, inv.answers, inv.location?.entry).path;
  const index = path.findIndex((p) => p.id === node);
  const before = index < 0 ? path : path.slice(0, index);
  const ids = new Set(before.map((p) => p.id));
  return {
    answers: Object.fromEntries(
      Object.entries(inv.answers).filter(([id]) => ids.has(id)),
    ),
    decisionNotes: Object.fromEntries(
      Object.entries(inv.decisionNotes).filter(([id]) => ids.has(id)),
    ),
  };
}
