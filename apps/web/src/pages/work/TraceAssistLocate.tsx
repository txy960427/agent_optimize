import { useMemo } from "react";
import {
  locateIssueOwnerId,
  resolveLocateStepFocus,
  summarizeStepsForAssist,
  type AssistStepSummary,
  type LocateStepResult,
} from "@agent-optimize/shared/assist-locate-step.mjs";
import type { CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import { locateTraceStep } from "../../api/assistLocate";
import {
  AssistLocatePanel,
  type AssistLocatePanelSpec,
} from "../../components/AssistLocatePanel";
import type { LocateEvidenceDetail } from "../../components/LocateEvidenceModal";

type StepAssistRecommend = {
  citationContext?: CitationContext;
  acceptedBy?: "manual" | "automatic";
  positionKey: string;
  reason: string;
  entryUsed: string;
  evidence?: LocateEvidenceDetail;
  switchCandidate?: (index: number) => Promise<void>;
};

type Props = {
  traceId: string;
  sessionId?: string;
  steps: AssistStepSummary[];
  requestPreview?: string;
  outputPreview?: string;
  onRecommendStep: (pick: StepAssistRecommend) => void;
  onIssueChange?: (issue: string) => void;
};

type StepCandidate = LocateStepResult["candidates"][number];

/** 定位·步骤面板：在步骤里标出关键异常起点（薄包装，主体在 AssistLocatePanel） */
export function TraceAssistLocate({
  traceId,
  sessionId = "",
  steps,
  requestPreview = "",
  outputPreview = "",
  onRecommendStep,
  onIssueChange,
}: Props) {
  const summary = useMemo(() => summarizeStepsForAssist(steps), [steps]);
  const spec: AssistLocatePanelSpec<LocateStepResult, StepCandidate> = {
    kind: "locate-step",
    ownerId: traceId,
    issueOwnerId: locateIssueOwnerId(sessionId, traceId),
    issueReloadKey: `${sessionId}::${traceId}`,
    cssPrefix: "tw-assist",
    hasTargets: summary.length > 0,
    buttonLabel: "AI辅助定位步骤",
    buttonTitle:
      summary.length === 0
        ? "当前运行段没有可定位步骤"
        : "用辅助AI在步骤里标出关键异常起点；已填写问题与预期时直接开始",
    placeholder: "例如：希望直接前台打开，不要只后台加载",
    previewContext: (issue) => ({
      issue,
      traceId,
      steps: summary,
      requestPreview,
      outputPreview,
    }),
    scopeValue: (issue) => [issue, traceId, summary, requestPreview, outputPreview],
    callLocate: ({ signal, issue }) =>
      locateTraceStep({
        traceId,
        signal,
        issue,
        steps: summary,
        requestPreview,
        outputPreview,
      }),
    pickFocus: (result) => {
      const focus = resolveLocateStepFocus(result, summary);
      if (!focus?.positionKey) return null;
      const matched =
        result.candidates.find(
          (item) => item.positionKey === focus.positionKey,
        ) ?? result.candidates[0];
      const index = result.candidates.indexOf(matched!);
      if (!matched || index < 0) return null;
      return { candidate: matched, index };
    },
    focusError: "AI没有给出可标出的步骤。",
    archiveTarget: () => traceId,
    evidenceEntry: (item) => ({
      key: item.positionKey,
      targetLabel: `步骤 ${item.stepIndex}`,
      targetTitle: item.positionKey,
    }),
    emitRecommend: ({
      candidate,
      result,
      selected,
      manual,
      evidence,
      switchCandidate,
    }) => {
      onRecommendStep({
        positionKey: candidate.positionKey,
        reason: candidate.reason || "AI未给出单独理由。",
        citationContext: selected,
        acceptedBy: manual ? "manual" : "automatic",
        entryUsed: result.entryUsed || "compare",
        evidence,
        switchCandidate,
      });
    },
    onIssueChange,
  };
  return <AssistLocatePanel spec={spec} />;
}
