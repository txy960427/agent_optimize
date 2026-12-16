// 实操决策页右栏判断作答区：判断标准口径、总问/节点作答单选与依据、待补结案分支、提交按钮。
// 自 PracticeDecision.tsx 下沉（等级 4 · 阶段 3 步骤 3.3C），正文逐行原文搬移；
// 辅助面板行由主件算好以 ReactNode 插槽传入（rootAssist / nodeAssist）。
import type { ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import {
  decisionNodes,
  objectById,
  type Answer,
  type Investigation,
  type PracticeState,
  type Verdict,
} from "../../domain/data";
import { Button, Notice } from "../../components/ui";

type PracticeJudgePaneProps = {
  showPendingSettlement: boolean;
  outcome: boolean;
  isRoot: boolean;
  node: (typeof decisionNodes)[number] | undefined;
  titleText: string;
  setSettleOpen: (open: boolean) => void;
  inspected: string;
  editable: boolean;
  rootAssist: ReactNode;
  nodeAssist: ReactNode;
  gateDraft: Verdict;
  gateNote: string;
  gateLabels: Record<string, string>;
  practice: PracticeState;
  update: (p: Partial<Investigation>) => void;
  setError: (error: string) => void;
  draft: Answer | undefined;
  note: string;
  labels: Record<string, string>;
  error: string;
  submit: () => void;
};

export function PracticeJudgePane({
  showPendingSettlement,
  outcome,
  isRoot,
  node,
  titleText,
  setSettleOpen,
  inspected,
  editable,
  rootAssist,
  nodeAssist,
  gateDraft,
  gateNote,
  gateLabels,
  practice,
  update,
  setError,
  draft,
  note,
  labels,
  error,
  submit,
}: PracticeJudgePaneProps) {
  return (
        <section className="pt-desk-judge" aria-label="当前节点判断标准">
          {!showPendingSettlement && !outcome ? (
            <header className="pt-desk-pane-head">
              <h2>
                当前节点判断标准
                <span className="pt-desk-pane-question">
                  {isRoot
                    ? "本步模型输入是否齐全、精准、一致？"
                    : (node?.title ?? titleText)}
                </span>
              </h2>
            </header>
          ) : null}
          {showPendingSettlement ? (
            <>
              <h2 className="pt-judge-title">待补材料</h2>
              <p className="pt-desk-note">
                证据不足，本期不生成优化对象。可查看排查记录或改判后继续。
              </p>
              <Button onClick={() => setSettleOpen(true)}>查看排查记录</Button>
            </>
          ) : outcome ? (
            <>
              <h2 className="pt-judge-title">{objectById(inspected).name}</h2>
              <Notice>先完成当前节点，再确认能否进入这个对象。</Notice>
            </>
          ) : (
            <>
              {node?.description && !isRoot && inspected !== "D2" ? (
                <p className="pt-desk-note">{node.description}</p>
              ) : null}
              {!editable && <Notice>此节点尚未到达。预览不会改变当前路线。</Notice>}
              {isRoot ? (
                <fieldset className="pt-node-question" disabled={!editable}>
                  <legend className="sr-only">本步模型输入是否齐全、精准、一致</legend>
                  <div className="pt-gate-hint is-open">
                    <ol className="pt-gate-steps">
                      <li>
                        <strong>齐全</strong>
                        ：该有的任务、规则、历史相关、Skill/工具说明、反馈，是否已进入本步输入。
                      </li>
                      <li>
                        <strong>精准</strong>
                        ：已出现内容是否正确、相关，有无失效、冗余或干扰。
                      </li>
                      <li>
                        <strong>一致</strong>
                        ：各块之间、以及与问题与预期是否衔接，是否使用当前有效信息。工具/Skill
                        说明若明显误导预期，应选「否」。
                      </li>
                    </ol>
                  </div>
                  <div className="pt-judge-choice-row">
                    {rootAssist}
                    <div role="radiogroup" aria-label="总问" className="pt-gate-choices">
                      {(["yes", "no", "unknown"] as Verdict[]).map((value) => (
                        <label key={value} className={gateDraft === value ? "chosen" : ""}>
                          <input
                            type="radio"
                            name="decision-gate"
                            checked={gateDraft === value}
                            onChange={() => {
                              update({
                                practice: {
                                  ...practice,
                                  gateDraft: value,
                                  gateNote,
                                  gateHint: "",
                                },
                              });
                              setError("");
                            }}
                          />
                          {gateLabels[value]}
                        </label>
                      ))}
                    </div>
                  </div>
                  <label className="pt-field">
                    判断依据 / 待补信息
                    <textarea
                      aria-label="总问依据"
                      placeholder="否或证据不足时请写清：缺了哪块，或哪段不准/不一致"
                      value={gateNote}
                      onChange={(event) =>
                        update({
                          practice: {
                            ...practice,
                            gateDraft,
                            gateHint: "",
                            gateNote: event.target.value,
                          },
                        })
                      }
                    />
                  </label>
                </fieldset>
              ) : (
                <fieldset className="pt-node-question" disabled={!editable}>
                  <legend className="sr-only">{node?.title}</legend>
                  {inspected === "D2" ? (
                    <div className="pt-gate-hint is-open">
                      <ol className="pt-gate-steps">
                        <li>
                          <strong>决策</strong>
                          ：对照右上角预期，本步发言与调用是否选对、说对。
                        </li>
                        <li>
                          <strong>选型</strong>
                          ：对照工具目录，该不该调、调哪个是否合理。
                        </li>
                        <li>
                          <strong>边界</strong>
                          ：输入默认已够用；工具执行失败留给环境节点，不在此判否。选「是」且涉及工具调用时，下一步回核工具执行。
                        </li>
                      </ol>
                    </div>
                  ) : null}
                  <div className="pt-judge-choice-row">
                    {nodeAssist}
                    <div role="radiogroup" aria-label="节点判断">
                      {(["yes", "no", ...(node?.na ? ["na"] : []), "unknown"] as Answer[]).map((answer) => (
                        <label key={answer} className={draft === answer ? "chosen" : ""}>
                          <input
                            type="radio"
                            name={"decision-" + inspected}
                            checked={draft === answer}
                            onChange={() => {
                              update({
                                practice: {
                                  ...practice,
                                  drafts: { ...practice.drafts, [inspected]: answer },
                                },
                              });
                              setError("");
                            }}
                          />
                          {labels[answer]}
                        </label>
                      ))}
                    </div>
                  </div>
                  <label className="pt-field">
                    判断依据 / 待补信息
                    <textarea
                      aria-label="判断依据 / 待补信息"
                      value={note}
                      onChange={(event) =>
                        update({
                          practice: {
                            ...practice,
                            draftNotes: { ...practice.draftNotes, [inspected]: event.target.value },
                          },
                        })
                      }
                    />
                  </label>
                </fieldset>
              )}
              {error && (
                <p className="pt-inline-error" role="alert">
                  {error}
                </p>
              )}
              {editable && (
                <Button onClick={submit}>
                  提交这一节点
                  <ArrowRight size={14} />
                </Button>
              )}
            </>
          )}
        </section>
  );
}
