import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Sparkles, StopCircle } from "lucide-react";
import {
  DEFAULT_ASSEMBLY_CRITERIA_TEXT,
  summarizeAssemblyMaterials,
} from "../../../../shared/assist-assembly.mjs";
import {
  DEFAULT_DECISION_CRITERIA_TEXT,
  summarizeDecisionMaterials,
} from "../../../../shared/assist-decision.mjs";
import {
  DEFAULT_EXECUTION_CRITERIA_TEXT,
  summarizeExecutionMaterials,
} from "../../../../shared/assist-execution.mjs";
import {
  DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
  summarizeEnvironmentMaterials,
} from "../../../../shared/assist-environment.mjs";
import {
  DEFAULT_GATE_CRITERIA_TEXT,
  summarizeGateMaterials,
} from "../../../../shared/assist-gate.mjs";
import {
  DEFAULT_HISTORY_CRITERIA_TEXT,
  summarizeHistoryMaterials,
} from "../../../../shared/assist-history.mjs";
import {
  DEFAULT_SELECTION_CRITERIA_TEXT,
  summarizeSelectionMaterials,
} from "../../../../shared/assist-selection.mjs";
import {
  decisionQuestionLabel,
  decisionQuestionShortLabel,
  issueBriefOf,
  objectById,
  type Answer,
  type Investigation,
  type Verdict,
} from "../../domain/data";
import {
  applyCascadeVerdict,
  cascadeActiveWork,
  cascadeMarkRunning,
  cascadePriorReasons,
  cascadeRunningNode,
  cascadeVisitedIds,
  createCascadeRun,
  formatCascadeContext,
  type CascadeRun,
  type CascadeStepDetail,
  type CascadeStepRecord,
} from "../../domain/cascade-run";
import {
  deskAssemblyStructure,
  deskDecisionBreakdown,
  deskExecutionBreakdown,
  deskHistoryBreakdown,
  deskInputBreakdown,
  deskSelectionBreakdown,
  deskSettleRecord,
  deskStepOutput,
} from "../../domain/decision-desk";
import { practiceState, stepToolEvidence } from "../../domain/practice";
import { contentText, recordText, type RealTrace } from "../../api/realData";
import {
  fetchAssistStatus,
  judgeAssemblyInput,
  judgeDecisionInput,
  judgeEnvironmentInput,
  judgeExecutionInput,
  judgeGateInput,
  judgeHistoryInput,
  judgeSelectionInput,
  type AssistStatus,
} from "../../api/assistLocate";
import { Button, Modal } from "../../components/ui";
import { DecisionDiagram } from "../learn/DecisionExplorer";
import { SettleRecordModal } from "./SettleRecordModal";

const decisionLabels: Record<string, string> = {
  yes: "是",
  no: "否",
  unknown: "不清楚",
  na: "不适用",
};

type NodeVerdict = {
  decision: Answer;
  reason: string;
  selectionFault?: "" | "skill" | "tool";
  detail: CascadeStepDetail;
};

/** 把上游 decision+reason 拼进 criteria，供下游 LLM 承接事实（不改各 Assist 服务端合同）。 */
function criteriaWithCascade(base: string, cascadeContext: string) {
  const prior = cascadeContext.trim();
  if (!prior) return base;
  return `${base}

## 上游级联结论（必读）
以下为已判定节点的 decision 与 reason，请承接其中的事实，勿与之矛盾；本步仍只评本节点职责。
${prior}`;
}

type Props = {
  trace: RealTrace;
  inv: Investigation;
  update: (patch: Partial<Investigation>) => void;
  notify: (message: string) => void;
};

async function stubNodeVerdict(
  nodeId: string,
  cascadeContext: string,
): Promise<NodeVerdict> {
  const reason = `「${decisionQuestionShortLabel(nodeId)}」暂无专用 LLM 辅助，级联按「是」继续。上下文：${cascadeContext.slice(0, 80) || "无"}`;
  const parsed = {
    source: "stub",
    nodeId,
    decision: "yes",
    reason,
    cascadeContext: cascadeContext.slice(0, 400),
  };
  return {
    decision: "yes",
    reason,
    detail: {
      source: "stub",
      parsed,
      raw: JSON.stringify(parsed, null, 2),
    },
  };
}

export function LlmCascadeDesk({ trace, inv, update, notify }: Props) {
  const practice = practiceState(inv);
  const brief = issueBriefOf(inv);
  const entry = inv.location?.entry === "H4" ? "H4" : "D1";
  const stepLabel = inv.location?.label || `步骤 ${inv.loop}`;
  const [status, setStatus] = useState<AssistStatus | null>(null);
  const [run, setRun] = useState<CascadeRun>(() =>
    createCascadeRun({ entry, continueAfterFinding: false }),
  );
  const [objectsOpen, setObjectsOpen] = useState(false);
  const [settleOpen, setSettleOpen] = useState(false);
  const [error, setError] = useState("");
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);
  const [detailStep, setDetailStep] = useState<CascadeStepRecord | null>(null);
  const stopRef = useRef(false);
  const runAbortRef = useRef<AbortController | null>(null);

  const model =
    trace.observations.find((o) => o.id === inv.modelObservationId) ??
    trace.observations.find((o) => o.id === inv.observationId && o.type === "GENERATION");
  const relatedTools = stepToolEvidence(trace, inv);
  const evidenceSource = useMemo(
    () => ({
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
      issueBrief: brief,
    }),
    [model, relatedTools, brief],
  );

  const inputBreakdown = useMemo(
    () => deskInputBreakdown(evidenceSource.input, evidenceSource.inputPrefix),
    [evidenceSource],
  );
  const stepOutput = useMemo(
    () => deskStepOutput(evidenceSource.output),
    [evidenceSource],
  );
  const decisionBreakdown = useMemo(
    () =>
      deskDecisionBreakdown({
        ...evidenceSource,
        stepResults: evidenceSource.tools,
      }),
    [evidenceSource],
  );
  const selectionBreakdown = useMemo(
    () =>
      deskSelectionBreakdown({
        input: evidenceSource.input,
        output: evidenceSource.output,
        inputPrefix: evidenceSource.inputPrefix,
        outputPrefix: evidenceSource.outputPrefix,
      }),
    [evidenceSource],
  );
  const executionBreakdown = useMemo(
    () =>
      deskExecutionBreakdown({
        ...evidenceSource,
        stepResults: evidenceSource.tools,
      }),
    [evidenceSource],
  );
  const historyBreakdown = useMemo(
    () => deskHistoryBreakdown(evidenceSource.input, evidenceSource.inputPrefix),
    [evidenceSource],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchAssistStatus(controller.signal)
      .then(setStatus)
      .catch((reason) => {
        if (controller.signal.aborted) return;
        setStatus({ configured: false, mode: "off", model: null });
        setError(
          `无法读取 LLM 配置：${String((reason as Error)?.message ?? reason)}`,
        );
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (run.findings.length > 0) setObjectsOpen(true);
  }, [run.findings.length]);

  async function judgeNode(
    nodeId: string,
    cascadeContext: string,
    signal: AbortSignal,
  ): Promise<NodeVerdict> {
    const common = {
      issueBrief: brief,
      sessionId: trace.sessionId,
      traceId: trace.id,
      stepLabel,
      stepIndex: inv.loop,
      stepCount: trace.loopCount || trace.generationCount || "",
      observationName: model?.name || model?.model || "",
      signal,
    };

    if (nodeId === "D1") {
      const materials = summarizeGateMaterials(inputBreakdown, {
        stepOutput,
        stepResults: evidenceSource.tools,
      });
      const response = await judgeGateInput({
        ...common,
        criteriaText: criteriaWithCascade(DEFAULT_GATE_CRITERIA_TEXT, cascadeContext),
        materials,
      });
      if (!response.ok) throw new Error(response.error);
      const gate = response.result.gate as Answer;
      const decision =
        gate === "yes" || gate === "no" || gate === "unknown" ? gate : "unknown";
      return {
        decision,
        reason: response.result.reason || "",
        detail: {
          source: "api",
          parsed: response.result,
          raw: response.raw || JSON.stringify(response.result, null, 2),
        },
      };
    }

    if (nodeId === "H1") {
      const materials = summarizeHistoryMaterials(historyBreakdown);
      const response = await judgeHistoryInput({
        ...common,
        criteriaText: criteriaWithCascade(DEFAULT_HISTORY_CRITERIA_TEXT, cascadeContext),
        materials,
      });
      if (!response.ok) throw new Error(response.error);
      const decision = response.result.decision as Answer;
      return {
        decision:
          decision === "yes" || decision === "no" || decision === "unknown" || decision === "na"
            ? decision
            : "unknown",
        reason: response.result.reason || "",
        detail: {
          source: "api",
          parsed: response.result,
          raw: response.raw || JSON.stringify(response.result, null, 2),
        },
      };
    }

    if (nodeId === "H2") {
      const materials = summarizeAssemblyMaterials(inputBreakdown, {
        structure: deskAssemblyStructure(inputBreakdown),
      });
      const response = await judgeAssemblyInput({
        ...common,
        criteriaText: criteriaWithCascade(DEFAULT_ASSEMBLY_CRITERIA_TEXT, cascadeContext),
        materials,
      });
      if (!response.ok) throw new Error(response.error);
      const decision = response.result.assembly as Answer;
      return {
        decision:
          decision === "yes" || decision === "no" || decision === "unknown" || decision === "na"
            ? decision
            : "unknown",
        reason: response.result.reason || "",
        detail: {
          source: "api",
          parsed: response.result,
          raw: response.raw || JSON.stringify(response.result, null, 2),
        },
      };
    }

    if (nodeId === "H3") {
      const materials = summarizeSelectionMaterials(selectionBreakdown);
      const response = await judgeSelectionInput({
        ...common,
        criteriaText: criteriaWithCascade(DEFAULT_SELECTION_CRITERIA_TEXT, cascadeContext),
        materials,
      });
      if (!response.ok) throw new Error(response.error);
      const decision = response.result.decision as Answer;
      const fault = response.result.selectionFault;
      return {
        decision:
          decision === "yes" || decision === "no" || decision === "unknown" || decision === "na"
            ? decision
            : "unknown",
        reason: response.result.reason || "",
        selectionFault: fault === "tool" || fault === "skill" ? fault : "",
        detail: {
          source: "api",
          parsed: response.result,
          raw: response.raw || JSON.stringify(response.result, null, 2),
        },
      };
    }

    if (nodeId === "D2") {
      const materials = summarizeDecisionMaterials(decisionBreakdown);
      const response = await judgeDecisionInput({
        ...common,
        criteriaText: criteriaWithCascade(DEFAULT_DECISION_CRITERIA_TEXT, cascadeContext),
        materials,
      });
      if (!response.ok) throw new Error(response.error);
      const decision = response.result.decision as Answer;
      return {
        decision:
          decision === "yes" || decision === "no" || decision === "unknown" || decision === "na"
            ? decision
            : "unknown",
        reason: response.result.reason || "",
        detail: {
          source: "api",
          parsed: response.result,
          raw: response.raw || JSON.stringify(response.result, null, 2),
        },
      };
    }

    if (nodeId === "H4") {
      const materials = summarizeExecutionMaterials(executionBreakdown);
      const response = await judgeExecutionInput({
        ...common,
        criteriaText: criteriaWithCascade(DEFAULT_EXECUTION_CRITERIA_TEXT, cascadeContext),
        materials,
      });
      if (!response.ok) throw new Error(response.error);
      const decision = response.result.decision as Answer;
      return {
        decision:
          decision === "yes" || decision === "no" || decision === "unknown" || decision === "na"
            ? decision
            : "unknown",
        reason: response.result.reason || "",
        detail: {
          source: "api",
          parsed: response.result,
          raw: response.raw || JSON.stringify(response.result, null, 2),
        },
      };
    }

    if (nodeId === "E1") {
      const materials = summarizeEnvironmentMaterials(evidenceSource.environment);
      const response = await judgeEnvironmentInput({
        ...common,
        criteriaText: criteriaWithCascade(DEFAULT_ENVIRONMENT_CRITERIA_TEXT, cascadeContext),
        materials,
      });
      if (!response.ok) throw new Error(response.error);
      const decision = response.result.decision as Answer;
      return {
        decision:
          decision === "yes" || decision === "no" || decision === "unknown" || decision === "na"
            ? decision
            : "unknown",
        reason: response.result.reason || "",
        detail: {
          source: "api",
          parsed: response.result,
          raw: response.raw || JSON.stringify(response.result, null, 2),
        },
      };
    }

    return stubNodeVerdict(nodeId, cascadeContext);
  }

  async function runCascade(signal: AbortSignal) {
    stopRef.current = false;
    setError("");
    let current = createCascadeRun({ entry, continueAfterFinding: false });
    setRun(current);

    if (!brief.trim()) {
      setError("请先填写「问题与预期」。");
      setRun({ ...current, status: "paused" });
      return;
    }

    while (!stopRef.current) {
      const work = cascadeActiveWork(current);
      if (!work) {
        current = { ...current, status: current.findings.length ? "done" : "done" };
        setRun(current);
        break;
      }
      if (current.steps.filter((s) => s.status === "done").length >= current.maxSteps) {
        current = { ...current, status: "done" };
        setRun(current);
        break;
      }

      const thread = current.threads.find((item) => item.id === work.threadId);
      const prior = cascadePriorReasons(current, work.threadId);
      const cascadeContext = formatCascadeContext(prior, thread?.hypothesis || "");

      current = cascadeMarkRunning(current, work.threadId, work.nodeId);
      setRun(current);

      try {
        const verdict = await judgeNode(work.nodeId, cascadeContext, signal);
        if (stopRef.current || signal.aborted) break;
        current = applyCascadeVerdict(current, {
          threadId: work.threadId,
          nodeId: work.nodeId,
          decision: verdict.decision,
          reason: verdict.reason,
          selectionFault: verdict.selectionFault,
          detail: verdict.detail,
        });
        setRun(current);
      } catch (reason) {
        if (signal.aborted || stopRef.current) break;
        const message = String((reason as Error)?.message ?? reason);
        current = applyCascadeVerdict(current, {
          threadId: work.threadId,
          nodeId: work.nodeId,
          decision: "unknown",
          reason: "",
          error: message,
          detail: {
            source: "api",
            raw: message,
            parsed: { error: message },
          },
        });
        setRun(current);
        setError(message);
        break;
      }
    }

    if (stopRef.current) {
      setRun((prev) => ({ ...prev, status: "stopped" }));
    }
  }

  async function startCascade() {
    setError("");
    setExpandedStepId(null);
    setDetailStep(null);
    stopRef.current = false;
    runAbortRef.current?.abort();
    try {
      const next = await fetchAssistStatus();
      setStatus(next);
      if (!next.configured) {
        setError(
          "LLM 辅助尚未配置。仓库根 .env 需 ASSIST_LLM_MODE=live（或 mock）及 BASE_URL / API_KEY / MODEL，改完后重启 Vite。",
        );
        return;
      }
    } catch (reason) {
      setError(`无法读取 LLM 配置：${String((reason as Error)?.message ?? reason)}`);
      return;
    }
    const controller = new AbortController();
    runAbortRef.current = controller;
    void runCascade(controller.signal);
  }

  function switchToManual() {
    stopRef.current = true;
    runAbortRef.current?.abort();
    update({
      practice: {
        ...practice,
        reviewMode: "manual",
      },
    });
  }

  function applyFindingsToInvestigation() {
    const primary = run.findings.find((f) => f.primary) ?? run.findings[0];
    if (!primary) {
      notify("尚未发现待优化对象");
      return;
    }
    const gate = (run.answers.D1 || "") as Verdict;
    const answers = { ...run.answers } as Investigation["answers"];
    delete (answers as Record<string, Answer>).D1;
    const notes: Record<string, string> = {};
    for (const step of run.steps) {
      if (step.decision && step.reason) {
        notes[step.nodeId] = step.reason;
      }
    }
    update({
      stage: 3,
      gateAnswer: gate || undefined,
      verdicts:
        gate === "yes"
          ? { complete: "yes", precise: "yes", consistent: "yes" }
          : gate === "no"
            ? { complete: "no", precise: "yes", consistent: "yes" }
            : gate === "unknown"
              ? { complete: "unknown", precise: "unknown", consistent: "unknown" }
              : inv.verdicts,
      answers,
      selectionFault:
        run.selectionFault === "skill" || run.selectionFault === "tool"
          ? { H3: run.selectionFault }
          : {},
      decisionNotes: {
        ...inv.decisionNotes,
        ...notes,
        D1: notes.D1 || inv.decisionNotes.D1 || "",
      },
      practice: {
        ...practice,
        rootSubmitted: true,
        reviewMode: "llm",
        drafts: {},
        draftNotes: {},
        gateDraft: gate || undefined,
        gateNote: notes.D1 || "",
        selectionFaultDrafts:
          run.selectionFault === "skill" || run.selectionFault === "tool"
            ? { H3: run.selectionFault }
            : {},
      },
    });
    setSettleOpen(true);
    notify(`已写入主对象：${objectById(primary.objectId).name}`);
  }

  const settleRecord = deskSettleRecord({
    issueBrief: brief,
    sessionId: trace.sessionId,
    traceId: trace.id,
    locationLabel: stepLabel,
    modelLabel: model?.name || model?.model || "",
    submitted: true,
    verdicts: inv.verdicts,
    answers: Object.fromEntries(
      Object.entries(run.answers).filter(([id]) => id !== "D1"),
    ) as Investigation["answers"],
    entry,
    gate: (run.answers.D1 as Verdict) || undefined,
    selectionFault:
      run.selectionFault === "skill" || run.selectionFault === "tool"
        ? { H3: run.selectionFault }
        : {},
    decisionNotes: Object.fromEntries(
      run.steps
        .filter((s) => s.reason)
        .map((s) => [s.nodeId, s.reason || ""]),
    ),
    reviewMode: "llm",
    pending: "",
  });

  const running = cascadeRunningNode(run);
  const visited = cascadeVisitedIds(run);
  const configured = !!status?.configured;
  const busy = run.status === "running";

  return (
    <section className="pt-cascade" aria-label="LLM 级联辅助核对">
      <header className="pt-cascade-bar">
        <div className="pt-cascade-issue" title={brief}>
          <span>问题与预期</span>
          <strong>{brief || "（未填写）"}</strong>
        </div>
        <div className="pt-cascade-status">
          {busy ? (
            <span>
              排查中 · {running || "…"}
              {status?.mode === "mock" ? " · mock" : ""}
            </span>
          ) : (
            <span>
              {run.status === "idle"
                ? "待开始"
                : run.status === "done"
                  ? "排查完成"
                  : run.status === "stopped"
                    ? "已停止"
                    : run.status === "paused"
                      ? "已暂停"
                      : "准备中"}
              {run.findings.length ? ` · 对象 ${run.findings.length}` : ""}
            </span>
          )}
        </div>
        <div className="pt-cascade-actions">
          {busy ? (
            <Button
              variant="secondary"
              onClick={() => {
                stopRef.current = true;
                runAbortRef.current?.abort();
              }}
            >
              <StopCircle size={14} />
              停止
            </Button>
          ) : (
            <Button
              disabled={!brief.trim()}
              title={
                !brief.trim()
                  ? "请先填写问题与预期"
                  : !configured
                    ? "将重新检查 LLM 配置并开始"
                    : undefined
              }
              onClick={() => void startCascade()}
            >
              <Sparkles size={14} />
              {run.steps.length ? "重新排查" : "开始排查"}
            </Button>
          )}
          <Button variant="secondary" onClick={switchToManual}>
            <ArrowLeft size={14} />
            改人工核对
          </Button>
        </div>
      </header>

      {error ? <p className="pt-cascade-error" role="alert">{error}</p> : null}

      <div className="pt-cascade-body">
        <div className="pt-cascade-map" aria-label="完整决策路线图">
          <DecisionDiagram
            current={running}
            running={running}
            selected={visited}
            answers={run.answers}
            selectionFault={run.selectionFault}
            findings={run.findings.map((f) => f.objectId)}
            candidate={run.findings[0]?.objectId ?? null}
            animate={busy}
            compact
            align="start"
          />
        </div>

        <aside className="pt-cascade-side">
          <section className="pt-cascade-log" aria-label="LLM 决策">
            <header>
              <h2>LLM 决策</h2>
              <span>{run.steps.filter((s) => s.status !== "queued").length} 步</span>
            </header>
            {!run.steps.length ? (
              <p className="pt-cascade-log-empty">
                点击「开始排查」后，每步决策会出现在此列表。
              </p>
            ) : (
              <div className="pt-cascade-decision-list" role="list">
                {run.steps.map((step) => {
                  const open = expandedStepId === step.id;
                  const verdictText =
                    step.status === "running"
                      ? "判断中…"
                      : step.status === "error"
                        ? "失败"
                        : decisionLabels[step.decision || ""] || step.status;
                  const reasonPreview = (step.error || step.reason || "").trim();
                  return (
                    <div
                      key={step.id}
                      role="listitem"
                      className={
                        step.status === "running"
                          ? "pt-cascade-decision-row is-running"
                          : step.status === "error"
                            ? "pt-cascade-decision-row is-error"
                            : "pt-cascade-decision-row"
                      }
                    >
                      <button
                        type="button"
                        className="pt-cascade-decision-main"
                        onClick={() =>
                          setExpandedStepId((id) => (id === step.id ? null : step.id))
                        }
                      >
                        <span className="pt-cascade-decision-node" title={decisionQuestionLabel(step.nodeId)}>
                          <strong>{decisionQuestionShortLabel(step.nodeId)}</strong>
                          <em>{step.threadId === "main" ? "主" : "次"}</em>
                        </span>
                        <span className="pt-cascade-decision-verdict">{verdictText}</span>
                        <span className="pt-cascade-decision-reason" title={reasonPreview}>
                          {reasonPreview || (step.status === "running" ? "…" : "—")}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="pt-cascade-decision-more"
                        disabled={step.status === "running"}
                        onClick={(event) => {
                          event.stopPropagation();
                          setDetailStep(step);
                        }}
                      >
                        查看更多
                      </button>
                      {open && reasonPreview ? (
                        <p className="pt-cascade-decision-expand">{reasonPreview}</p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          <section className="pt-cascade-objects" aria-label="待优化对象">
            <button
              type="button"
              className="pt-cascade-objects-summary"
              onClick={() => setObjectsOpen((value) => !value)}
            >
              <span>
                待优化对象
                {run.findings.length ? ` · ${run.findings.length}` : " · 暂无"}
              </span>
              <strong>
                {run.findings.length
                  ? run.findings.map((f) => objectById(f.objectId).name).join(" · ")
                  : "排查发现后显示"}
              </strong>
              <em>{objectsOpen ? "收起" : "展开"}</em>
            </button>
            {objectsOpen && run.findings.length ? (
              <ul>
                {run.findings.map((finding) => (
                  <li key={finding.id}>
                    <strong>
                      {objectById(finding.objectId).name}
                      {finding.primary ? " · 主" : " · 次"}
                    </strong>
                    <span>
                      来自「{decisionQuestionShortLabel(finding.nodeId)}」
                      {finding.threadId === "main" ? " · 主路径" : " · 次要路径"}
                    </span>
                    <p>{finding.reason}</p>
                  </li>
                ))}
              </ul>
            ) : null}
            {run.findings.length ? (
              <div className="pt-cascade-objects-actions">
                <Button onClick={applyFindingsToInvestigation}>写入排查记录</Button>
              </div>
            ) : null}
          </section>
        </aside>
      </div>

      <Modal
        title={
          detailStep
            ? `「${decisionQuestionShortLabel(detailStep.nodeId)}」· LLM 输出解析`
            : "LLM 输出解析"
        }
        description={
          detailStep
            ? `${decisionQuestionLabel(detailStep.nodeId)} · ${
                detailStep.detail?.source === "stub" ? "本地续跑（无专用 Assist）" : "接口解析结果"
              }`
            : ""
        }
        open={!!detailStep}
        onOpenChange={(open) => {
          if (!open) setDetailStep(null);
        }}
      >
        {detailStep ? (
          <div className="dialog-body pt-cascade-detail">
            <dl className="pt-cascade-detail-meta">
              <div>
                <dt>决策</dt>
                <dd>
                  {detailStep.status === "error"
                    ? "失败"
                    : decisionLabels[detailStep.decision || ""] || "—"}
                  {detailStep.selectionFault
                    ? ` · ${detailStep.selectionFault === "tool" ? "工具" : "Skill"}`
                    : ""}
                </dd>
              </div>
              <div>
                <dt>理由</dt>
                <dd>{detailStep.error || detailStep.reason || "—"}</dd>
              </div>
            </dl>
            <h3>解析结果</h3>
            <pre>
              {detailStep.detail?.parsed
                ? JSON.stringify(detailStep.detail.parsed, null, 2)
                : "（无解析对象）"}
            </pre>
            <h3>原始输出</h3>
            <pre>{detailStep.detail?.raw || "（无原始输出）"}</pre>
          </div>
        ) : null}
      </Modal>

      <SettleRecordModal
        open={settleOpen}
        onOpenChange={setSettleOpen}
        record={settleRecord}
        onReview={() => {
          update({ stage: 4 });
          setSettleOpen(false);
          notify("排查记录已确认");
        }}
      />
    </section>
  );
}
