import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Quote, Sparkles } from "lucide-react";
import {
  decisionNodes,
  objectById,
  type Answer,
  type Criterion,
  type Investigation,
} from "../../domain/data";
import {
  deskContrast,
  deskEvidence,
  deskNodeTitle,
  deskSubmitError,
  deskSurface,
  inputMaterialParts,
  type DeskContrast,
  type DeskEvidenceItem,
  type DeskTrailItem,
} from "../../domain/decision-desk";
import { practiceState, keepAnswersBefore, stepToolEvidence } from "../../domain/practice";
import { contentText, recordText, type RealTrace } from "../../api/realData";
import { Button, Modal, Notice, VerdictOptions } from "../../components/ui";
import { DecisionDiagram } from "../learn/DecisionExplorer";
import { RecordReader, type Reference } from "./RecordReader";

export const criteria: { id: Criterion; name: string; question: string }[] = [
  {
    id: "complete",
    name: "齐全",
    question: "本次决策需要的任务、约束、历史、状态与反馈，是否进入实际输入？",
  },
  {
    id: "precise",
    name: "精准",
    question: "内容是否正确、相关并保留必要细节？有无失效或干扰信息？",
  },
  {
    id: "consistent",
    name: "一致",
    question: "关键事实、规则和状态是否衔接，是否使用当前有效信息？",
  },
];
const labels: Record<string, string> = {
  yes: "符合",
  no: "不符合",
  unknown: "资料不足",
  na: "不适用",
};
const decisionIds = new Set(["D1", ...decisionNodes.map((node) => node.id)]);

function ContrastStrip({ contrast }: { contrast: DeskContrast }) {
  return (
    <details className={contrast.empty ? "pt-contrast is-empty" : "pt-contrast"}>
      <summary>
        <strong>{contrast.title}</strong>
        <span>{contrast.summary}</span>
      </summary>
      {contrast.lines.length ? (
        <ul>
          {contrast.lines.map((line) => (
            <li key={line.label + line.text}>
              <em>{line.label}</em>
              <p>{line.text}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </details>
  );
}

function InputMaterials({ items }: { items: DeskEvidenceItem[] }) {
  const [part, setPart] = useState(inputMaterialParts[0][0]);
  const [openKey, setOpenKey] = useState("");
  const active = inputMaterialParts.find(([id]) => id === part) ?? inputMaterialParts[0];
  const rows = items.filter((item) => item.part === active[0]);
  const absent = rows.length === 0 || rows.every((item) => item.empty);
  const tools = rows.filter((item) => !item.empty && item.kind === "tool");
  const skills = rows.filter((item) => !item.empty && item.kind === "skill");
  return (
    <>
      <div className="pt-input-tabs" role="tablist" aria-label="本次输入">
        {inputMaterialParts.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={id === active[0]}
            onClick={() => setPart(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="pt-input-panel" role="tabpanel">
        {active[0] === "tools" && !absent ? (
          <>
            <p className="pt-catalog-count">
              {tools.length} 个工具，{skills.length} 个技能
            </p>
            <ul className="pt-catalog">
              {[...tools, ...skills].map((item) => {
                const open = openKey === item.key;
                const names = (item.parameters ?? []).map((parameter) => parameter.name);
                return (
                  <li key={item.key}>
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setOpenKey(open ? "" : item.key)}
                    >
                      <span className="pt-kind">{item.kind === "skill" ? "技能" : "工具"}</span>
                      <strong>{item.label}</strong>
                      {item.text ? <span className="pt-desc">{item.text}</span> : null}
                      {names.length ? <span className="pt-extra">{names.join("、")}</span> : null}
                    </button>
                    {open ? (
                      <div className="pt-catalog-detail">
                        {item.text ? <p>{item.text}</p> : null}
                        {item.parameters?.length ? (
                          <ul>
                            {item.parameters.map((parameter) => (
                              <li key={parameter.name}>
                                <b>{parameter.name}</b>
                                {parameter.detail ? <span>{parameter.detail}</span> : null}
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </>
        ) : absent ? (
          <p className="is-absent">{rows[0]?.text || "这次输入里没有。"}</p>
        ) : (
          rows.map((item) => (
            <article key={item.key} className="pt-input-entry">
              {item.label !== active[1] ? <em>{item.label}</em> : null}
              {item.blocks?.length ? (
                <div className="pt-input-doc">
                  {item.blocks.map((block) => (
                    <section key={block.heading + block.text}>
                      {block.heading !== "上文" ? <h3>{block.heading}</h3> : null}
                      {block.text ? <p>{block.text}</p> : null}
                    </section>
                  ))}
                </div>
              ) : item.text ? (
                <p>{item.text}</p>
              ) : null}
            </article>
          ))
        )}
      </div>
    </>
  );
}

function trailMark(item: DeskTrailItem): string {
  if (item.state === "current") return "当前";
  if (item.state === "stopped") return "已停";
  if (item.id === "D1" && item.answer) {
    return item.answer === "yes" ? "满足" : item.answer === "no" ? "不满足" : "证据不足";
  }
  return item.answer ? labels[item.answer] : "已答";
}

export function PracticeDecision({
  trace,
  inv,
  update,
  go,
  notify,
}: {
  trace: RealTrace;
  inv: Investigation;
  update: (p: Partial<Investigation>) => void;
  go: (p: string) => void;
  notify: (s: string) => void;
}) {
  const practice = practiceState(inv),
    submitted = practice.rootSubmitted ?? inv.stage >= 3;
  const surface = deskSurface({
    submitted,
    verdicts: inv.verdicts,
    answers: inv.answers,
    entry: inv.location?.entry,
  });
  const focus =
    surface.panel === "candidate" ? (surface.candidateId ?? "D1") : (surface.nodeId ?? "D1");
  const [inspected, setInspected] = useState(focus),
    [routeOpen, setRouteOpen] = useState(false),
    [error, setError] = useState("");
  useEffect(() => {
    setInspected(focus);
    setError("");
  }, [focus]);
  const node = decisionNodes.find((item) => item.id === inspected),
    isRoot = inspected === "D1",
    outcome = !decisionIds.has(inspected);
  const editable = inspected === surface.nodeId || surface.trail.some((item) => item.id === inspected);
  const model =
    trace.observations.find((o) => o.id === inv.modelObservationId) ??
    trace.observations.find((o) => o.id === inv.observationId && o.type === "GENERATION");
  const rootDraft = practice.criteriaDraft ?? inv.verdicts,
    rootNotes = practice.criteriaNotes ?? inv.notes;
  const draft = practice.drafts?.[inspected] ?? inv.answers[inspected];
  const note = practice.draftNotes?.[inspected] ?? inv.decisionNotes[inspected] ?? "";
  const evidenceNode = decisionIds.has(inspected) ? inspected : null;
  const relatedTools = stepToolEvidence(trace, inv);
  const evidenceSource = {
    input: model?.input,
    output: model?.output,
    tools: relatedTools.map((record) => ({
      id: record.id,
      name: record.name,
      text: contentText(record.output).trim() || recordText(record.output),
    })),
    environment: [] as { id: string; name: string; text: string }[],
    inputPrefix: model ? `observation:${model.id}.input` : "input",
    outputPrefix: model ? `observation:${model.id}.output` : "output",
  };
  const evidence = evidenceNode ? deskEvidence(evidenceNode, evidenceSource) : [];
  const contrast = evidenceNode ? deskContrast(evidenceNode, evidenceSource) : null;
  function pick(id: string) {
    setInspected(id);
    setError("");
  }
  function refer(ref: Reference) {
    const references = inv.references ?? [];
    if (!references.some((item) => item.path === ref.path))
      update({ references: [...references, ref] });
    notify("已添加原文引用");
  }
  function cite(item: DeskEvidenceItem) {
    if (!item.sourcePath || item.empty) return;
    if (
      item.sourcePath.startsWith("observation:") &&
      !item.sourcePath.includes(".input") &&
      !item.sourcePath.includes(".output")
    ) {
      const observationId = item.sourcePath.slice("observation:".length);
      refer({ observationId, field: "output", path: `${item.sourcePath}.output` });
      return;
    }
    const field = evidenceNode === "D2" || evidenceNode === "H3" ? "output" : "input";
    refer({ observationId: model?.id ?? trace.id, field, path: item.sourcePath });
  }
  function submit() {
    if (!editable) return;
    if (isRoot) {
      const message = deskSubmitError({ kind: "criteria", verdicts: rootDraft, notes: rootNotes });
      if (message) {
        setError(message);
        return;
      }
      const pending = criteria
        .filter((item) => rootDraft[item.id] === "unknown")
        .map((item) => item.name + "：" + (rootNotes[item.id] ?? ""))
        .join("\n");
      update({
        stage: 3,
        verdicts: rootDraft,
        notes: rootNotes,
        answers: {},
        decisionNotes: {},
        pending,
        verificationResult: "",
        history: [
          ...inv.history,
          ...(submitted
            ? [
                "重新提交D1，清除后续判断；原路径：" +
                  JSON.stringify(surface.trail.map((item) => item.id)),
              ]
            : []),
        ],
        practice: { ...practice, rootSubmitted: true, drafts: {}, draftNotes: {} },
      });
    } else {
      const message = deskSubmitError({ kind: "node", answer: draft ?? "", note });
      if (message) {
        setError(message);
        return;
      }
      const keep = keepAnswersBefore(inv, inspected);
      update({
        ...keep,
        stage: 3,
        answers: { ...keep.answers, [inspected]: draft },
        decisionNotes: { ...keep.decisionNotes, [inspected]: note },
        pending: [
          ...criteria
            .filter((item) => inv.verdicts[item.id] === "unknown")
            .map((item) => item.name + "：" + inv.notes[item.id]),
          ...(draft === "unknown" ? [note] : []),
        ].join("\n"),
        verificationResult: "",
        history: [
          ...inv.history,
          ...(inv.answers[inspected]
            ? ["修改" + inspected + "，原路径：" + JSON.stringify(surface.trail.map((item) => item.id))]
            : []),
        ],
        practice: { ...practice, drafts: {}, draftNotes: {} },
      });
    }
    setError("");
  }
  const activeAnswers = Object.fromEntries(
    surface.trail.flatMap((item) => (item.answer ? [[item.id, item.answer]] : [])),
  );
  return (
    <section className="pt-decision">
      <header className="pt-work-title">
        <div>
          <h1>
            {isRoot
              ? "判断节点 1：当前步骤的模型输入是否齐全、精准、一致"
              : outcome
                ? objectById(inspected).name
                : (node?.title ?? "优化方向排查")}
          </h1>
          <p>已定位{inv.location?.label ?? `步骤 ${inv.loop}`}</p>
        </div>
        <div>
          <Button variant="secondary" onClick={() => setRouteOpen(true)}>
            查看完整路线
          </Button>
          <Button
            variant="secondary"
            onClick={() => update({ stage: 1, practice: { ...practice, pane: "confirm" } })}
          >
            <ArrowLeft size={14} />
            回看定位步骤
          </Button>
        </div>
      </header>
      {surface.trail.length > 1 && (
      <nav className="pt-desk-trail" aria-label="已走路径">
        {surface.trail.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-current={inspected === item.id ? "step" : undefined}
            title={item.title}
            onClick={() => pick(item.id)}
          >
            <strong>{item.title}</strong>
            <small>{trailMark(item)}</small>
          </button>
        ))}
      </nav>
      )}
      <div className="pt-desk">
        <section className="pt-desk-evidence" aria-label="这一节点的原文">
          {contrast ? <ContrastStrip contrast={contrast} /> : null}
          {isRoot ? (
            <InputMaterials items={evidence} />
          ) : evidenceNode ? (
            <>
              <h2>{deskNodeTitle(evidenceNode)}</h2>
              {evidence.map((item) => (
              <article key={item.key} className={item.empty ? "pt-desk-card is-empty" : "pt-desk-card"}>
                <em>{item.label}</em>
                <pre>{item.text}</pre>
                {!item.empty && item.sourcePath && (
                  <button type="button" onClick={() => cite(item)}>
                    <Quote size={12} />
                    引用
                  </button>
                )}
              </article>
              ))}
            </>
          ) : (
            <p className="pt-desk-note">候选对象不另附原文。点上面已答的节点，可以回看当时的材料。</p>
          )}
          {model && evidenceNode && evidenceNode !== "H4" && evidenceNode !== "E1" && (
            <details className="pt-desk-raw">
              <summary>查看这条调用的原始记录</summary>
              <RecordReader
                key={model.id + evidenceNode}
                record={model}
                traceId={trace.id}
                onReference={refer}
                notify={notify}
              />
            </details>
          )}
        </section>
        <section className="pt-desk-judge" aria-label="这一节点的判断">
          {outcome ? (
            <>
              <h2>{objectById(inspected).name}</h2>
              <p>{objectById(inspected).definition}</p>
              {surface.candidateId === inspected ? (
                <>
                  <Notice>这是基于当前人工判断形成的候选，需要验证后才能确认。</Notice>
                  <label className="pt-field">
                    验证计划
                    <textarea
                      aria-label="验证计划"
                      value={inv.verification}
                      onChange={(event) => update({ verification: event.target.value })}
                    />
                  </label>
                  <Button
                    onClick={() => {
                      update({ stage: 4 });
                      go("/findings/" + inv.id);
                    }}
                  >
                    保存记录，安排验证
                    <ArrowRight size={14} />
                  </Button>
                </>
              ) : (
                <Notice>先完成当前节点，再确认能否进入这个对象。</Notice>
              )}
            </>
          ) : (
            <>
              <h2>{isRoot ? "三个标准" : node?.title}</h2>
              {node?.description && !isRoot ? <p className="pt-desk-note">{node.description}</p> : null}
              {!editable && <Notice>此节点尚未到达。预览不会改变当前路线。</Notice>}
              {isRoot ? (
                criteria.map((item) => (
                  <fieldset className="pt-criterion" key={item.id} disabled={!editable}>
                    <legend>{item.name}</legend>
                    <p>{item.question}</p>
                    <VerdictOptions
                      value={rootDraft[item.id]}
                      label={item.name + "判断"}
                      onChange={(value) => {
                        update({
                          practice: {
                            ...practice,
                            criteriaDraft: { ...rootDraft, [item.id]: value },
                            criteriaNotes: rootNotes,
                          },
                        });
                        setError("");
                      }}
                    />
                    <textarea
                      aria-label={item.name + "依据"}
                      placeholder="判断依据，或还需要补充什么"
                      value={rootNotes[item.id] ?? ""}
                      onChange={(event) =>
                        update({
                          practice: {
                            ...practice,
                            criteriaDraft: rootDraft,
                            criteriaNotes: { ...rootNotes, [item.id]: event.target.value },
                          },
                        })
                      }
                    />
                  </fieldset>
                ))
              ) : (
                <fieldset className="pt-node-question" disabled={!editable}>
                  <legend className="sr-only">{node?.title}</legend>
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
              <p className="pt-llm">
                <Sparkles size={13} />
                LLM 辅助未接入，请根据原文判断。
              </p>
            </>
          )}
        </section>
      </div>
      <Modal
        open={routeOpen}
        onOpenChange={setRouteOpen}
        title="完整决策路径"
        description="只读查看。提交判断仍在当前页面。"
      >
        <div className="pt-route-map">
          <DecisionDiagram
            current={surface.nodeId ?? undefined}
            selected={surface.trail.map((item) => item.id)}
            answers={activeAnswers}
            candidate={surface.candidateId}
            inspected={inspected}
            compact
          />
        </div>
      </Modal>
    </section>
  );
}
