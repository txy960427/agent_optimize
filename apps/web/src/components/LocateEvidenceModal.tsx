import { useEffect, useState } from "react";
import type { CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import type { AssistPromptPayload } from "../api/assistLocate";
import { CitationEvidenceItems } from "./CitationEvidenceItems";
import { Button, Modal } from "./ui";

export const LOCATE_ROLE_LABEL: Record<string, string> = {
  first_fault: "关键步骤",
  first_unexpected: "优先核查",
  related: "相关位置",
  cascade: "后续影响",
  later_cascade: "后续影响",
};

export type LocateEvidenceCandidate = {
  key: string;
  role: string;
  confidence?: string;
  reason: string;
  targetLabel: string;
  targetTitle?: string;
};

export type LocateEvidenceDetail = {
  candidates: LocateEvidenceCandidate[];
  candidateIndex: number;
  citationContext?: CitationContext;
  prompt?: AssistPromptPayload;
  raw: string;
  askUser?: string | null;
};

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  detail: LocateEvidenceDetail | null;
  /** 当前排查的问题与预期，展示在证据摘要上方 */
  issueBrief?: string;
  switching?: boolean;
  onSwitchCandidate?: (index: number) => void;
};

type MainTab = "evidence" | "input" | "output";

function evidenceCount(context: CitationContext | undefined, candidateIndex: number) {
  if (!context || context.mode === "off") return 0;
  return context.resolutions.filter((ref) => ref.candidateIndex === candidateIndex)
    .length;
}

function IssueBriefBanner({ issueBrief }: { issueBrief?: string }) {
  const text = issueBrief?.trim() || "";
  return (
    <section className="pt-locate-evidence-issue" aria-label="问题与预期">
      <strong>问题与预期</strong>
      <p className={text ? undefined : "is-empty"}>
        {text || "尚未填写问题与预期。"}
      </p>
    </section>
  );
}

function EvidenceList({
  context,
  candidateIndex,
}: {
  context?: CitationContext;
  candidateIndex: number;
}) {
  if (!context || context.mode === "off") {
    return <p className="pt-assist-note">本次未启用来源引用。</p>;
  }
  return (
    <CitationEvidenceItems
      context={context}
      candidateIndex={candidateIndex}
      showIndex
      emptyReady="未提供可定位的引用。"
      emptyPending="当前材料不足，未要求辅助AI编造引用。"
    />
  );
}

export function LocateEvidenceModal({
  open,
  onOpenChange,
  detail,
  issueBrief = "",
  switching = false,
  onSwitchCandidate,
}: Props) {
  const [tab, setTab] = useState<MainTab>("evidence");

  useEffect(() => {
    if (open) setTab("evidence");
  }, [open, detail?.candidateIndex]);

  if (!detail) {
    return (
      <Modal
        title="AI定位证据"
        description="核对辅助AI的定位依据与提示词，区别于业务模型跑出的 Trace"
        open={open}
        onOpenChange={onOpenChange}
      >
        <div className="pt-locate-evidence dialog-body">
          <IssueBriefBanner issueBrief={issueBrief} />
          <p className="pt-assist-note">暂无定位结果。</p>
        </div>
      </Modal>
    );
  }

  const { candidates, citationContext, prompt, raw, candidateIndex, askUser } =
    detail;
  const current = candidates[candidateIndex] ?? candidates[0];
  const currentIndex =
    current && candidates.includes(current)
      ? candidates.indexOf(current)
      : candidateIndex;
  const refsCount = evidenceCount(citationContext, currentIndex);

  return (
    <Modal
      title="AI定位证据"
      description="核对辅助AI的定位依据与提示词，区别于业务模型跑出的 Trace"
      open={open}
      onOpenChange={onOpenChange}
    >
      <div className="pt-locate-evidence dialog-body">
        <IssueBriefBanner issueBrief={issueBrief} />
        {current && (
          <header className="pt-locate-evidence-summary">
            <div className="pt-locate-evidence-summary-meta">
              <span className="pt-locate-evidence-pill">
                {LOCATE_ROLE_LABEL[current.role] || "建议核查"}
              </span>
              {current.confidence && (
                <span className="pt-locate-evidence-confidence">
                  置信 {current.confidence}
                </span>
              )}
              <span
                className="pt-locate-evidence-trace"
                title={current.targetTitle || current.targetLabel}
              >
                {current.targetLabel}
              </span>
            </div>
            <p>{current.reason || "AI未给出单独理由。"}</p>
          </header>
        )}

        <div className="pt-locate-evidence-tabs" role="tablist" aria-label="AI定位证据分区">
          {(
            [
              ["evidence", refsCount > 0 ? `定位依据 (${refsCount})` : "定位依据"],
              ["input", "AI定位原始输入"],
              ["output", "AI定位原始输出"],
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
          {tab === "evidence" && (
            <>
              <EvidenceList
                context={citationContext}
                candidateIndex={currentIndex}
              />
              {candidates.length > 1 && (
                <div className="pt-locate-evidence-alt">
                  <h4>其他候选</h4>
                  <ul className="pt-locate-evidence-others">
                    {candidates.map((candidate, index) => {
                      if (index === currentIndex) return null;
                      return (
                        <li key={`${candidate.key}-${index}`}>
                          <div>
                            <strong>
                              候选 {index + 1} ·{" "}
                              {LOCATE_ROLE_LABEL[candidate.role] || "建议核查"}
                            </strong>
                            <p>{candidate.reason || "AI未给出单独理由。"}</p>
                          </div>
                          {onSwitchCandidate && !askUser && (
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={switching}
                              onClick={() => onSwitchCandidate(index)}
                            >
                              改定位到此候选
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </>
          )}

          {tab === "input" &&
            (prompt ? (
              <div className="pt-locate-evidence-prompt">
                <p className="pt-locate-evidence-model-note">
                  以下是发给<strong>辅助定位AI</strong>的内容，不是业务模型跑这条 Trace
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
                以下是<strong>辅助定位AI</strong>的原始返回，不是业务模型在 Trace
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
