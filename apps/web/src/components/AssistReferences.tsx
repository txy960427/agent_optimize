import { useState } from "react";
import { FileText } from "lucide-react";
import type { CitationContext, SourceEntry } from "@agent-optimize/shared/assist-sources.mjs";
import type { AssistPromptPayload } from "../api/assistLocate";
import { CitationEvidenceItems } from "./CitationEvidenceItems";
import {
  JudgeEvidenceModal,
  type JudgeEvidenceDetail,
} from "./JudgeEvidenceModal";

const states: Record<string, string> = {
  ready: "来源已定位",
  needs_review: "依据待核实，尚未自动采纳",
  pending: "需要补充材料",
  legacy: "旧版结果，无结构化引用",
};

function AssistReferencesBody({
  context,
  candidateIndex,
  onLocate,
  canLocate,
  state,
}: {
  context: CitationContext;
  candidateIndex?: number;
  onLocate?: (source: SourceEntry) => void;
  canLocate?: (source: SourceEntry) => boolean;
  state: string;
}) {
  return (
    <section className="assist-references" aria-label="判断依据来源" data-state={state}>
      <p className="assist-references-status" role="status">
        <FileText size={15} aria-hidden="true" />
        {states[state] || "依据待核实"}
      </p>
      <CitationEvidenceItems
        context={context}
        candidateIndex={candidateIndex}
        emptyReady="未提供可定位的引用，可人工核对当前材料。"
        emptyPending="当前材料不足，未要求辅助AI编造引用。"
        onLocate={onLocate}
        canLocate={canLocate}
      />
    </section>
  );
}

export function AssistReferences({
  context,
  candidateIndex,
  onLocate,
  canLocate,
  compact = false,
  triggerLabel = "查看AI判断证据",
  evidence,
}: {
  context?: CitationContext | null;
  candidateIndex?: number;
  onLocate?: (source: SourceEntry) => void;
  canLocate?: (source: SourceEntry) => boolean;
  /** 收成链接，点开与定位同构的证据弹窗 */
  compact?: boolean;
  triggerLabel?: string;
  evidence?: Omit<JudgeEvidenceDetail, "citationContext"> & {
    prompt?: AssistPromptPayload;
    raw?: string;
  };
}) {
  const [open, setOpen] = useState(false);
  const hasCitation = !!context && context.mode !== "off";
  const hasEvidencePayload = !!(evidence?.prompt || evidence?.raw || evidence?.reason || evidence?.askUser || evidence?.decisionLabel);
  if (!compact && !hasCitation) return null;
  if (compact && !hasCitation && !hasEvidencePayload) return null;

  if (!compact && context) {
    const state =
      candidateIndex == null
        ? context.state
        : context.groups.find((group) => group.candidateIndex === candidateIndex)?.state ||
          context.state;
    return (
      <AssistReferencesBody
        context={context}
        candidateIndex={candidateIndex}
        onLocate={onLocate}
        canLocate={canLocate}
        state={state}
      />
    );
  }

  const detail: JudgeEvidenceDetail = {
    ...evidence,
    citationContext: context,
  };

  return (
    <>
      <button
        type="button"
        className="pt-assist-evidence-link"
        onClick={() => setOpen(true)}
      >
        {triggerLabel}
      </button>
      <JudgeEvidenceModal
        open={open}
        onOpenChange={setOpen}
        detail={detail}
        title={triggerLabel.replace(/^查看/, "") || "AI判断证据"}
        onLocate={onLocate}
        canLocate={canLocate}
      />
    </>
  );
}
