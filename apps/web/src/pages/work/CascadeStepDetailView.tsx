// 级联台步骤详情视图：核对依据 / 原始输入 / 原始输出三页签（材料块构造见 domain/cascade-materials）。
import type { SourceEntry } from "@agent-optimize/shared/assist-sources.mjs";
import { AssistReferences } from "../../components/AssistReferences";
import { useState } from "react";
import { ChevronDown } from "lucide-react";
import {
  decisionQuestionShortLabel,
} from "../../domain/data";
import {
  type CascadeStepRecord,
} from "../../domain/cascade-run";
import { decisionLabels, partLabels, type DetailMaterialBlock, asEvidenceList, asCheckList } from "../../domain/cascade-materials";

type CascadeDetailTab = "evidence" | "input" | "output";

export function CascadeStepDetailView({
  step,
  materials,
  onLocateSource,
  canLocateSource,
}: {
  onLocateSource?: (source: SourceEntry) => void;
  canLocateSource?: (source: SourceEntry) => boolean;
  step: CascadeStepRecord;
  materials: DetailMaterialBlock[];
}) {
  const evidence = asEvidenceList(step.detail?.parsed);
  const checks = asCheckList(step.nodeId, step.detail?.parsed);
  const citation = step.detail?.citationContext;
  const refsCount =
    citation && citation.mode !== "off"
      ? citation.resolutions.length
      : evidence.length;
  const [tab, setTab] = useState<CascadeDetailTab>("evidence");
  const [openBlocks, setOpenBlocks] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const block of materials) {
      initial[block.id] = block.id === "issueBrief";
    }
    if (!Object.values(initial).some(Boolean) && materials[0]) {
      initial[materials[0].id] = true;
    }
    return initial;
  });
  const verdictText =
    step.status === "error"
      ? "失败"
      : decisionLabels[step.decision || ""] || "—";
  const prompt = step.detail?.prompt;

  return (
    <div className="dialog-body pt-locate-evidence pt-cascade-detail">
      <header className="pt-locate-evidence-summary">
        <div className="pt-locate-evidence-summary-meta">
          <span className="pt-locate-evidence-pill">
            {verdictText}
            {step.selectionFault
              ? ` · ${step.selectionFault === "tool" ? "工具" : "Skill"}`
              : ""}
          </span>
          {step.detail?.source === "stub" ? (
            <span className="pt-locate-evidence-confidence">本地续跑</span>
          ) : (
            <span className="pt-locate-evidence-confidence">AI辅助核对</span>
          )}
          <span className="pt-locate-evidence-trace">
            {decisionQuestionShortLabel(step.nodeId)}
          </span>
        </div>
        <p>{step.error || step.reason || "辅助AI未给出单独理由。"}</p>
      </header>

      <div className="pt-locate-evidence-tabs" role="tablist" aria-label="AI核对证据分区">
        {(
          [
            ["evidence", refsCount > 0 ? `核对依据 (${refsCount})` : "核对依据"],
            ["input", "AI核对原始输入"],
            ["output", "AI核对原始输出"],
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
            {checks.length ? (
              <section className="pt-cascade-detail-checks" aria-label="分项核对">
                <h3>分项核对</h3>
                <ul>
                  {checks.map((check) => (
                    <li
                      key={check.key}
                      data-ok={check.ok == null ? "na" : check.ok ? "yes" : "no"}
                    >
                      <strong>{check.label}</strong>
                      <em>{check.ok == null ? "未判" : check.ok ? "是" : "否"}</em>
                      <span>{check.note || "—"}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {citation ? (
              <AssistReferences
                context={citation}
                onLocate={onLocateSource}
                canLocate={canLocateSource}
              />
            ) : evidence.length ? (
              <section className="pt-cascade-detail-evidence" aria-label="辅助AI点出的依据">
                <ul>
                  {evidence.map((item, index) => (
                    <li key={`${item.part}:${item.ref}:${index}`}>
                      <header>
                        <strong>{partLabels[item.part] || item.part || "未标注材料"}</strong>
                        {item.ref ? <code>{item.ref}</code> : null}
                      </header>
                      <p>{item.point}</p>
                    </li>
                  ))}
                </ul>
              </section>
            ) : (
              <p className="pt-assist-note">未提供可定位的引用。</p>
            )}
          </>
        )}

        {tab === "input" &&
          (prompt ? (
            <div className="pt-locate-evidence-prompt">
              <p className="pt-locate-evidence-model-note">
                以下是发给<strong>AI辅助核对</strong>的内容，不是业务模型跑这条 Trace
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
            <div className="pt-cascade-detail-materials">
              <p className="pt-locate-evidence-model-note">
                本次响应未带回组装后的提示词。以下是发给 AI辅助核对 前的本步材料摘要，不是业务模型输入。
              </p>
              <div className="pt-cascade-detail-blocks">
                {materials.map((block) => {
                  const open = !!openBlocks[block.id];
                  const filled = block.items.some(
                    (item) => !item.empty && item.text.trim(),
                  );
                  return (
                    <div key={block.id} className="pt-cascade-detail-block">
                      <button
                        type="button"
                        className="pt-cascade-detail-block-head"
                        aria-expanded={open}
                        onClick={() =>
                          setOpenBlocks((prev) => ({
                            ...prev,
                            [block.id]: !prev[block.id],
                          }))
                        }
                      >
                        <span>{block.label}</span>
                        <strong>
                          {filled
                            ? `${block.items.filter((item) => !item.empty).length} 条`
                            : "无"}
                        </strong>
                        <ChevronDown size={14} data-open={open ? "yes" : "no"} />
                      </button>
                      {open ? (
                        <div className="pt-cascade-detail-block-body">
                          {block.items.map((item) => (
                            <article
                              key={item.key}
                              className={item.empty ? "is-empty" : undefined}
                            >
                              <header>
                                <strong>{item.label}</strong>
                                {item.meta ? <em>{item.meta}</em> : null}
                              </header>
                              <pre>{item.text || "（空）"}</pre>
                            </article>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

        {tab === "output" && (
          <>
            <p className="pt-locate-evidence-model-note">
              以下是<strong>AI辅助核对</strong>的原始返回，不是业务模型在 Trace 里的回复。
            </p>
            <pre className="pt-assist-raw" tabIndex={0}>
              {step.detail?.raw || "（无）"}
            </pre>
          </>
        )}
      </div>
    </div>
  );
}

