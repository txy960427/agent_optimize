import {
  normalizeLocateIssue,
  resolveLocateFocus,
  type LocateResult,
} from "@agent-optimize/shared/assist-locate-trace.mjs";
import type { CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import { locateSessionTrace } from "../../api/assistLocate";
import type { TraceSummary } from "../../api/realData";
import {
  AssistLocatePanel,
  type AssistLocatePanelSpec,
} from "../../components/AssistLocatePanel";
import type { LocateEvidenceDetail } from "./LocateEvidenceModal";

type AssistRecommend = {
  citationContext?: CitationContext;
  acceptedBy?: "manual" | "automatic";
  traceId: string;
  reason: string;
  evidence?: LocateEvidenceDetail;
  switchCandidate?: (index: number) => Promise<void>;
};

type Props = {
  sessionId: string;
  traces: TraceSummary[];
  onRecommendTrace: (pick: AssistRecommend) => void;
  onIssueChange?: (issue: string) => void;
};

type SessionCandidate = LocateResult["candidates"][number];

/** 定位·会话面板：在会话里标出首条偏离的 Trace（薄包装，主体在 AssistLocatePanel） */
export function SessionAssistLocate({
  sessionId,
  traces,
  onRecommendTrace,
  onIssueChange,
}: Props) {
  const spec: AssistLocatePanelSpec<LocateResult, SessionCandidate> = {
    kind: "locate-trace",
    ownerId: sessionId,
    issueOwnerId: sessionId,
    issueReloadKey: sessionId,
    cssPrefix: "pt-assist",
    hasTargets: true,
    buttonLabel: "AI辅助定位Trace",
    buttonTitle:
      "用辅助AI在会话里标出首条偏离的 Trace；已填写问题与预期时直接开始",
    placeholder: "例如：后来查选中检查不对，应返回当前真实选中",
    previewContext: (issue) => ({
      issue: normalizeLocateIssue(issue),
      sessionId,
      traces,
    }),
    scopeValue: (issue) => [
      normalizeLocateIssue(issue),
      sessionId,
      traces.map((row) => [row.id, row.input, row.output]),
    ],
    callLocate: ({ signal, issue }) =>
      locateSessionTrace({ sessionId, signal, issue }),
    pickFocus: (result) => {
      const focus = resolveLocateFocus(result, traces);
      if (!focus?.traceId) return null;
      const matched =
        result.candidates.find((item) => item.traceId === focus.traceId) ??
        result.candidates[0];
      const index = result.candidates.indexOf(matched!);
      if (!matched || index < 0) return null;
      return { candidate: matched, index };
    },
    focusError: "AI没有给出可标出的 Trace。",
    archiveTarget: (candidate) => candidate.traceId,
    evidenceEntry: (item) => ({
      key: item.traceId,
      targetLabel: `Trace ${item.traceId.slice(0, 10)}${item.traceId.length > 10 ? "…" : ""}`,
      targetTitle: item.traceId,
    }),
    emitRecommend: ({
      candidate,
      selected,
      manual,
      evidence,
      switchCandidate,
    }) => {
      onRecommendTrace({
        traceId: candidate.traceId,
        reason: candidate.reason || "AI未给出单独理由。",
        citationContext: selected,
        acceptedBy: manual ? "manual" : "automatic",
        evidence,
        switchCandidate,
      });
    },
    onIssueChange,
  };
  return <AssistLocatePanel spec={spec} />;
}

export function focusSessionTrace(traceId: string) {
  const node = document.querySelector(
    `[data-trace-id="${CSS.escape(traceId)}"]`,
  ) as HTMLElement | null;
  if (!node) return;
  node.scrollIntoView({ block: "nearest", behavior: "smooth" });
  node.classList.remove("is-assist-focus");
  void node.offsetWidth;
  node.classList.add("is-assist-focus");
  window.setTimeout(() => node.classList.remove("is-assist-focus"), 1600);
}
