// 实操决策页材料管线：从一条 Trace 一次性装配各材料面板共用的拆解与总装配
// （工具证据、环境、输入/历史/判断/执行/工具运行条件/Skill 选用各侧 + 辅助面板材料）。
// 自 PracticeDecision.tsx 下沉（等级 4 · 阶段 3 步骤 3.3A），管线逐行原文搬移。
import { normalizeAssistPreviewText } from "@agent-optimize/shared/assist-preview-text.mjs";
import { contentText, recordText, type RealTrace } from "../api/realData";
import type { AssistJudgeDeps } from "../pages/work/assist-judge-specs";
import type { Investigation, Observation, PracticeState } from "./data";
import {
  deskAssemblyStructure,
  deskContrast,
  deskDecisionBreakdown,
  deskEnvironmentBreakdown,
  deskEvidence,
  deskExecutionBreakdown,
  deskHistoryActionBreakdown,
  deskHistoryBreakdown,
  deskInputBreakdown,
  deskToolRuntimeBreakdown,
  deskSkillSelectionBreakdown,
  deskStepOutput,
} from "./decision-desk";
import { stepToolEvidence } from "./practice";

export type PracticeJudgeDepsInput = {
  trace: RealTrace;
  inv: Investigation;
  practice: PracticeState;
  model: Observation | undefined;
  brief: string;
  evidenceNode: string | null;
};

export function buildPracticeJudgeDeps({
  trace,
  inv,
  practice,
  model,
  brief,
  evidenceNode,
}: PracticeJudgeDepsInput) {
  const relatedTools = stepToolEvidence(trace, inv);
  const stepEnvObservations = [
    ...(model ? [model] : []),
    ...relatedTools,
  ];
  const environmentBreakdown = deskEnvironmentBreakdown({
    stepObservations: stepEnvObservations,
    traceObservations: trace.observations,
  });
  const evidenceSource = {
    input: model?.input,
    output: model?.output,
    tools: relatedTools.map((record) => ({
      id: record.id,
      name: record.name,
      text: normalizeAssistPreviewText(
        contentText(record.output).trim() || recordText(record.output),
      ),
    })),
    environment: environmentBreakdown.records,
    inputPrefix: model ? `observation:${model.id}.input` : "input",
    outputPrefix: model ? `observation:${model.id}.output` : "output",
    issueBrief: brief,
  };
  const evidence = evidenceNode ? deskEvidence(evidenceNode, evidenceSource) : [];
  const contrast = evidenceNode ? deskContrast(evidenceNode, evidenceSource) : null;
  const inputBreakdown = deskInputBreakdown(
    evidenceSource.input,
    evidenceSource.inputPrefix,
  );
  const assemblyStructure = deskAssemblyStructure(inputBreakdown);
  const historyBreakdown = deskHistoryBreakdown(
    evidenceSource.input,
    evidenceSource.inputPrefix,
  );
  const decisionBreakdown = deskDecisionBreakdown({
    ...evidenceSource,
    stepResults: evidenceSource.tools,
  });
  const executionBreakdown = deskExecutionBreakdown({
    ...evidenceSource,
    stepResults: evidenceSource.tools,
  });
  const historyActionBreakdown = deskHistoryActionBreakdown({
    ...evidenceSource,
    stepResults: evidenceSource.tools,
  });
  const h4PriorReason =
    practice.draftNotes?.H4 ??
    inv.decisionNotes?.H4 ??
    "";
  const toolRuntimeBreakdown = deskToolRuntimeBreakdown(
    {
      ...evidenceSource,
      stepResults: evidenceSource.tools,
      stepObservations: stepEnvObservations,
      traceObservations: trace.observations,
    },
    h4PriorReason,
  );
  const selectionSource = {
    input: evidenceSource.input,
    output: evidenceSource.output,
    inputPrefix: evidenceSource.inputPrefix,
    outputPrefix: evidenceSource.outputPrefix,
  };
  const skillSelectionBreakdown = deskSkillSelectionBreakdown(selectionSource);
  const stepOutput = deskStepOutput(evidenceSource.output);
  // 10 个辅助面板共用的一次性材料入参（各面板规格按需取用）
  const assistJudgeDeps: AssistJudgeDeps = {
    inputBreakdown,
    stepOutput,
    stepResults: evidenceSource.tools,
    historyBreakdown,
    historyActionBreakdown,
    skillSelectionBreakdown,
    decisionBreakdown,
    executionBreakdown,
    toolRuntimeBreakdown,
    environmentRecords: evidenceSource.environment,
    assemblyStructure,
  };
  return {
    relatedTools,
    environmentBreakdown,
    evidenceSource,
    evidence,
    contrast,
    inputBreakdown,
    historyBreakdown,
    decisionBreakdown,
    executionBreakdown,
    historyActionBreakdown,
    toolRuntimeBreakdown,
    skillSelectionBreakdown,
    stepOutput,
    assistJudgeDeps,
  };
}
