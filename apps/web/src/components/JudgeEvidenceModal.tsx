import { useEffect, useState } from "react";
import type { CitationContext, SourceEntry } from "@agent-optimize/shared/assist-sources.mjs";
import type { AssistPromptPayload } from "../api/assistLocate";
import { CitationEvidenceItems } from "./CitationEvidenceItems";
import { Modal } from "./ui";

export type JudgeEvidenceDetail = {
  decisionLabel?: string;
  reason?: string;
  askUser?: string | null;
  selectionFaultLabel?: string;
  nodeLabel?: string;
  citationContext?: CitationContext | null;
  prompt?: AssistPromptPayload;
  raw?: string;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  detail: JudgeEvidenceDetail | null;
  title?: string;
  onLocate?: (source: SourceEntry) => void;
  canLocate?: (source: SourceEntry) => boolean;
};

type MainTab = "evidence" | "input" | "output";

function evidenceCount(context: CitationContext | null | undefined) {
  if (!context || context.mode === "off") return 0;
  return context.resolutions.length;
}

export function JudgeEvidenceModal({
  open,
  onOpenChange,
  detail,
  title = "AI判断证据",
  onLocate,
  canLocate,
}: Props) {
  const [tab, setTab] = useState<MainTab>("evidence");

  useEffect(() => {
    if (open) setTab("evidence");
  }, [open, detail?.raw, detail?.prompt?.user]);

  if (!detail) {
    return (
      <Modal
        title={title}
        description="核对辅助AI的判断依据与提示词，区别于业务模型跑出的 Trace"
        open={open}
        onOpenChange={onOpenChange}
      >
        <div className="pt-locate-evidence dialog-body">
          <p className="pt-assist-note">暂无判断结果。</p>
        </div>
      </Modal>
    );
  }

  const {
    decisionLabel,
    reason,
    askUser,
    selectionFaultLabel,
    nodeLabel,
    citationContext,
    prompt,
    raw,
  } = detail;
  const refsCount = evidenceCount(citationContext);
  const summaryReason =
    askUser?.trim() ||
    reason?.trim() ||
    (citationContext?.mode === "off" ? "" : "") ||
    "辅助AI未给出单独理由。";

  return (
    <Modal
      title={title}
      description="核对辅助AI的判断依据与提示词，区别于业务模型跑出的 Trace"
      open={open}
      onOpenChange={onOpenChange}
    >
      <div className="pt-locate-evidence dialog-body">
        <header className="pt-locate-evidence-summary">
          <div className="pt-locate-evidence-summary-meta">
            <span className="pt-locate-evidence-pill">
              {decisionLabel || (askUser ? "待补充" : "—")}
              {selectionFaultLabel ? ` · ${selectionFaultLabel}` : ""}
            </span>
            <span className="pt-locate-evidence-confidence">辅助判断AI</span>
            {nodeLabel ? (
              <span className="pt-locate-evidence-trace">{nodeLabel}</span>
            ) : null}
          </div>
          <p>{summaryReason}</p>
        </header>

        <div className="pt-locate-evidence-tabs" role="tablist" aria-label="AI判断证据分区">
          {(
            [
              ["evidence", refsCount > 0 ? `判断依据 (${refsCount})` : "判断依据"],
              ["input", "AI判断原始输入"],
              ["output", "AI判断原始输出"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="pt-locate-evidence-frame" role="tabpanel">
          {tab === "evidence" &&
            (citationContext && citationContext.mode !== "off" ? (
              <CitationEvidenceItems
                context={citationContext}
                showIndex
                emptyReady="未提供可定位的引用，可人工核对当前材料。"
                emptyPending="当前材料不足，未要求辅助AI编造引用。"
                onLocate={onLocate}
                canLocate={canLocate}
              />
            ) : (
              <p className="pt-assist-note">本次未启用来源引用。</p>
            ))}

          {tab === "input" &&
            (prompt ? (
              <div className="pt-locate-evidence-prompt">
                <p className="pt-locate-evidence-model-note">
                  以下是发给<strong>辅助判断AI</strong>的内容，不是业务模型跑这条 Trace
                  时的输入。
                </p>
                <label>
                  System
                  <pre tabIndex={0}>{prompt.system}</pre>
                </label>
                <label>
                  User
                  <pre tabIndex={0}>{prompt.user}</pre>
                </label>
              </div>
            ) : (
              <p className="pt-assist-note">本次响应未带回组装后的提示词。</p>
            ))}

          {tab === "output" && (
            <>
              <p className="pt-locate-evidence-model-note">
                以下是<strong>辅助判断AI</strong>的原始返回，不是业务模型在 Trace
                里的回复。
              </p>
              <pre className="pt-assist-raw" tabIndex={0}>
                {raw || "（无）"}
              </pre>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
