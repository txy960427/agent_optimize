import {useAssistRuntime} from "../../api/assistSettings";
import { AssistSourceLocation } from "../../components/AssistSourceLocation";
import { locateCitationSource } from "../../domain/assist-source-location";
import { fixRouteForCandidate } from "../../domain/fix-route";
import type { SourceEntry } from "@agent-optimize/shared/assist-sources.mjs";
import { useCitationArchive } from "../../components/useCitationArchive";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Sparkles, StopCircle } from "lucide-react";
import {
  DEFAULT_HARNESS_SPACE_CRITERIA_TEXT,
  summarizeHarnessSpaceMaterials,
} from '@agent-optimize/shared/assist-harness-space.mjs';
import {
  summarizeStepBackground,
  withStepBackground,
} from "@agent-optimize/shared/assist-step-background.mjs";
import {
  buildSessionNeighborsJson,
  buildTraceStepsJson,
  formatCascadePriorJson,
} from '@agent-optimize/shared/assist-verdict.mjs';
import {
  decisionQuestionIndex,
  decisionQuestionLabel,
  decisionQuestionShortLabel,
  issueBriefOf,
  objectById,
  type Answer,
  type Investigation,
  type Verdict,
} from "../../domain/data";
import {
  applyCascadeSideJudgment,
  applyCascadeVerdict,
  cascadeActiveWork,
  cascadeFindingSource,
  cascadeMarkRunning,
  cascadePriorReasons,
  cascadeRecordDue,
  cascadeRunKey,
  cascadeRunningNode,
  cascadeVisitedIds,
  createCascadeRun,
  stopCascadeRun,
  type CascadeRun,
  type CascadeStepDetail,
  type CascadeStepRecord,
} from "../../domain/cascade-run";
import {
  readAssistStepBundle,
  readAssistStepBundleAsync,
  resolveAssistStepKey,
  writeAssistCascadeResultAsync,
} from "../../domain/assist-result-storage";
import type { CachePersistence } from "../../domain/local-cache-storage";
import {
  deskDecisionBreakdown,
  deskEnvironmentBreakdown,
  deskExecutionBreakdown,
  deskHistoryActionBreakdown,
  deskHistoryBreakdown,
  deskInputBreakdown,
  deskToolRuntimeBreakdown,
  deskSkillSelectionBreakdown,
  deskSettleRecord,
  deskStepOutput,
} from "../../domain/decision-desk";
import {
  asAnswer,
  buildCascadeJudgeNodes,
  buildCascadeNodeInputs,
  cascadeJudgeVerdict,
  stubNodeVerdict,
  type CascadeNodeVerdict as NodeVerdict,
} from "../../domain/cascade-judge-nodes";
import { practiceState, stepToolEvidence, stepsFor } from "../../domain/practice";
import { normalizeAssistPreviewText } from "@agent-optimize/shared/assist-preview-text.mjs";
import { contentText, recordText, type RealTrace } from "../../api/realData";
import {
  fetchAssistStatus,
  fetchCascadeRun,
  judgeHarnessSpaceInput,
  startCascadeRun,
  stopCascadeRunRequest,
  type AssistStatus,
} from "../../api/assistLocate";
import { Button, Modal } from "../../components/ui";
import { DecisionDiagram } from "../learn/DecisionExplorer";
import { SettleRecordModal } from "./SettleRecordModal";
import { decisionLabels, buildNodeMaterials } from "../../domain/cascade-materials";
import { CascadeStepDetailView } from "./CascadeStepDetailView";

type Props = {
  trace: RealTrace;
  inv: Investigation;
  update: (patch: Partial<Investigation>) => void;
  notify: (message: string) => void;
  /** 「去调试台修复」：新标签跳转聊天页调试环境（ucopilot-ui?debug） */
  onOpenDebug?: () => void;
};

export function LlmCascadeDesk({ trace, inv, update, notify, onOpenDebug }: Props) {
  const [locatedSource,setLocatedSource]=useState<SourceEntry|null>(null);
  const citationArchive = useCitationArchive(inv, update);
  const practice = practiceState(inv);
  const brief = issueBriefOf(inv);
  const entry = inv.location?.entry === "H4" ? "H4" : "D1";
  const stepLabel = inv.location?.label || `步骤 ${inv.loop}`;
  const assistStepKey = resolveAssistStepKey({
    locationKey: inv.location?.key,
    stepIndex: inv.loop,
  });
  const runtime=useAssistRuntime();
  const [status, setStatus] = useState<AssistStatus | null>(null);
  const [run, setRun] = useState<CascadeRun>(() => {
    const saved = readAssistStepBundle(trace.id, assistStepKey);
    if (saved?.cascade && saved.cascade.entry === entry) return saved.cascade;
    return createCascadeRun({ entry, continueAfterFinding: false });
  });
  const [objectsOpen, setObjectsOpen] = useState(false);
  const [settleOpen, setSettleOpen] = useState(false);
  const [error, setError] = useState("");
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);
  const [detailStep, setDetailStep] = useState<CascadeStepRecord | null>(null);
  const stopRef = useRef(false);
  const runAbortRef = useRef<AbortController | null>(null);
  const activeRunIdRef = useRef<string | null>(null);
  const cascadeHydratedKey = useRef(`${trace.id}::${assistStepKey}::${entry}`);

  async function persistCascade(next: CascadeRun): Promise<CachePersistence> {
    const { persistence } = await writeAssistCascadeResultAsync({
      traceId: trace.id,
      stepKey: assistStepKey,
      cascade: next,
      syncNodes: true,
    });
    if (persistence === "failed") {
      setError("排查进度未能写入本地缓存（浏览器存储不可用），刷新后可能丢失。");
    }
    return persistence;
  }

  function commitRun(next: CascadeRun) {
    setRun(next);
    if (next.status !== "idle") void persistCascade(next);
  }

  useEffect(() => {
    const hydrateKey = `${trace.id}::${assistStepKey}::${entry}`;
    const changed = cascadeHydratedKey.current !== hydrateKey;
    if (changed) cascadeHydratedKey.current = hydrateKey;
    let cancelled = false;
    void readAssistStepBundleAsync(trace.id, assistStepKey).then((saved) => {
      if (cancelled || runAbortRef.current) return;
      if (saved?.cascade && saved.cascade.entry === entry) {
        // 刷新会在缓存里留下假 running 状态（页面里已没有在跑的任务），恢复时复位成已停止
        const resumed = stopCascadeRun(saved.cascade);
        if (resumed !== saved.cascade) void persistCascade(resumed);
        setRun(resumed);
        return;
      }
      if (changed) setRun(createCascadeRun({ entry, continueAfterFinding: false }));
    });
    return () => {
      cancelled = true;
    };
  }, [trace.id, assistStepKey, entry]);

  // 决策树走完（终态且已定位到待优化对象）即自动生成排查记录；
  // 同一次结论已生成过（指纹相同）或已改人工核对时不重复生成。
  useEffect(() => {
    if (!cascadeRecordDue(run, inv)) return;
    applyFindingsToInvestigation();
  }, [run, inv]);

  const model =
    trace.observations.find((o) => o.id === inv.modelObservationId) ??
    trace.observations.find((o) => o.id === inv.observationId && o.type === "GENERATION");
  const relatedTools = stepToolEvidence(trace, inv);
  const evidenceSource = useMemo(() => {
    const stepObservations = [...(model ? [model] : []), ...relatedTools];
    const environmentBreakdown = deskEnvironmentBreakdown({
      stepObservations,
      traceObservations: trace.observations,
    });
    return {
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
  }, [model, relatedTools, brief, trace.observations]);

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
  const skillSelectionBreakdown = useMemo(
    () =>
      deskSkillSelectionBreakdown({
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
  const historyActionBreakdown = useMemo(
    () =>
      deskHistoryActionBreakdown({
        ...evidenceSource,
        stepResults: evidenceSource.tools,
      }),
    [evidenceSource],
  );
  const h4PriorReason = useMemo(() => {
    const fromStep = [...run.steps]
      .reverse()
      .find((step) => step.nodeId === "H4" && step.status === "done" && step.reason)?.reason;
    return fromStep || inv.decisionNotes?.H4 || "";
  }, [run.steps, inv.decisionNotes]);
  const toolRuntimeBreakdown = useMemo(
    () =>
      deskToolRuntimeBreakdown(
        {
          ...evidenceSource,
          stepResults: evidenceSource.tools,
          stepObservations: [...(model ? [model] : []), ...relatedTools],
          traceObservations: trace.observations,
        },
        h4PriorReason,
      ),
    [evidenceSource, model, relatedTools, trace.observations, h4PriorReason],
  );
  const judgeDeps = useMemo(
    () => ({
      inputBreakdown,
      stepOutput,
      historyBreakdown,
      historyActionBreakdown,
      skillSelectionBreakdown,
      decisionBreakdown,
      executionBreakdown,
      toolRuntimeBreakdown,
      stepResults: evidenceSource.tools,
      environment: evidenceSource.environment,
    }),
    [
      inputBreakdown,
      stepOutput,
      historyBreakdown,
      historyActionBreakdown,
      skillSelectionBreakdown,
      decisionBreakdown,
      executionBreakdown,
      toolRuntimeBreakdown,
      evidenceSource,
    ],
  );

  useEffect(() => {
    const controller = new AbortController();
    fetchAssistStatus(controller.signal)
      .then(setStatus)
      .catch((reason) => {
        if (controller.signal.aborted) return;
        setStatus({ configured: false, mode: "off", model: null });
        setError(
          `无法读取 AI辅助核对配置：${String((reason as Error)?.message ?? reason)}`,
        );
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (run.findings.length > 0) setObjectsOpen(true);
  }, [run.findings.length]);

  const citationScope = JSON.stringify([brief, trace.id, trace.source.fingerprint, inv.location?.key, inv.loop]);
  useEffect(() => () => { stopRef.current = true; runAbortRef.current?.abort(); }, [citationScope]);

  function buildJudgeCommon(
    cascadePriorJson: unknown[],
    signal: AbortSignal,
    configRevision?: string,
  ) {
    const traceStepsJson = buildTraceStepsJson(
      stepsFor(trace, inv),
      inv.loop,
    );
    const sessionNeighborsJson = buildSessionNeighborsJson(
      [
        {
          id: trace.id,
          time: trace.startTime || "",
          stepCount: trace.loopCount || trace.generationCount || 0,
        },
        ...(trace.related || []).map((item) => ({
          id: item.id,
          time: item.startTime || "",
          stepCount: item.loopCount || item.generationCount || 0,
        })),
      ].sort((a, b) => String(a.time).localeCompare(String(b.time))),
      trace.id,
    );
    return {
      configRevision,
      issueBrief: brief,
      sourceContext: {sourceFingerprint:trace.source.fingerprint,sourceVersion:trace.source.version,positionKey:inv.location?.key,modelObservationId:model?.id},
      sessionId: trace.sessionId,
      traceId: trace.id,
      stepLabel,
      stepIndex: inv.loop,
      stepCount: trace.loopCount || trace.generationCount || "",
      observationName: model?.name || model?.model || "",
      traceStepsJson,
      sessionNeighborsJson,
      cascadePriorJson,
      signal,
    };
  }

  async function judgeNode(
    nodeId: string,
    cascadePriorJson: unknown[],
    signal: AbortSignal,
    configRevision?:string,
  ): Promise<NodeVerdict> {
    const common = buildJudgeCommon(cascadePriorJson, signal, configRevision);
    // 每节点分发（材料构造 + 客户端调用 + 决策读取）收在 domain/cascade-judge-nodes 的
    // 一张表里；此处按调用时闭包现建，保证与原 9 个 if 块读同一份材料。
    const node = buildCascadeJudgeNodes(judgeDeps)[nodeId];
    if (!node) return stubNodeVerdict(nodeId);
    return cascadeJudgeVerdict(await node.run(common), node.readDecision);
  }

  /** 旁挂判定：模型判断判否后多跑一次的 harness是否有优化空间判断；材料复用决策摘要 + 输入预览。 */
  async function judgeSideJudgment(
    cascadePriorJson: unknown[],
    signal: AbortSignal,
    configRevision?: string,
  ): Promise<{
    decision: "yes" | "no" | "unknown";
    secondary: "prompt" | "skill" | "tool" | "memory" | null;
    reason: string;
    askUser: string | null;
    detail: CascadeStepDetail;
  }> {
    const materials = withStepBackground(
      summarizeHarnessSpaceMaterials({ decisionBreakdown, inputBreakdown }),
      summarizeStepBackground({ inputBreakdown, stepOutput }),
    );
    const response = await judgeHarnessSpaceInput({
      ...buildJudgeCommon(cascadePriorJson, signal, configRevision),
      criteriaText: DEFAULT_HARNESS_SPACE_CRITERIA_TEXT,
      materials,
    });
    if (!response.ok) throw new Error(response.error);
    const decision = asAnswer(response.result.decision);
    return {
      decision: decision === "yes" || decision === "no" ? decision : "unknown",
      secondary: response.result.secondary ?? null,
      reason: response.result.reason || "",
      askUser: response.result.askUser,
      detail: {
        source: "api",
        parsed: response.result,
        citationContext: response.citationContext,
        prompt: response.prompt,
        raw: response.raw || JSON.stringify(response.result, null, 2),
      },
    };
  }

  async function runCascadeLocal(signal: AbortSignal) {
    stopRef.current = false;
    setError("");
    let current = createCascadeRun({ entry, continueAfterFinding: false });
    commitRun(current);

    if (!brief.trim()) {
      setError("请先填写「问题与预期」。");
      commitRun({ ...current, status: "paused" });
      return;
    }

    while (!stopRef.current) {
      const work = cascadeActiveWork(current);
      if (!work) {
        // 走完即「排查完成」：零结论（证据不足/需要补充中途暂停）也按完成显示，
        // 是否缺材料由状态行按步骤记录推导提示，不靠状态字段区分。
        current = { ...current, status: "done" };
        commitRun(current);
        break;
      }
      if (current.steps.filter((s) => s.status === "done").length >= current.maxSteps) {
        current = { ...current, status: "done" };
        commitRun(current);
        break;
      }

      const prior = formatCascadePriorJson(cascadePriorReasons(current, work.threadId));

      current = cascadeMarkRunning(current, work.threadId, work.nodeId);
      commitRun(current);

      try {
        const verdict = await judgeNode(work.nodeId, prior, signal, runtime.revision ?? undefined);
        if (stopRef.current || signal.aborted) break;
        current = applyCascadeVerdict(current, {
          threadId: work.threadId,
          nodeId: work.nodeId,
          decision: verdict.decision,
          reason: verdict.reason,
          askUser: verdict.askUser,
          selectionFault: verdict.selectionFault,
          detail: verdict.detail,
        });
        commitRun(current);
        // 旁挂判定：模型判断判否（主因落模型）后自动多跑一次；不占 maxSteps、单次不级联；失败不阻断主路
        if (
          work.nodeId === "D2" &&
          verdict.decision === "no" &&
          !verdict.askUser &&
          !current.sideJudgment
        ) {
          try {
            const side = await judgeSideJudgment(
              formatCascadePriorJson(cascadePriorReasons(current, work.threadId)),
              signal,
              runtime.revision ?? undefined,
            );
            if (stopRef.current || signal.aborted) break;
            current = applyCascadeSideJudgment(current, side);
            commitRun(current);
          } catch {
            // 旁挂失败不记次优化，主路结论不受影响
          }
        }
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
        commitRun(current);
        setError(message);
        break;
      }
    }

    if (stopRef.current) {
      setRun((prev) => {
        const next = stopCascadeRun(prev);
        void persistCascade(next);
        return next;
      });
    }
  }

  // 服务端编排（默认路径）：启动 → 轮询快照 → 停止/错误收尾；旧服务不可用时回退本地循环。
  async function runCascade(signal: AbortSignal) {
    stopRef.current = false;
    setError("");
    let current = createCascadeRun({ entry, continueAfterFinding: false });
    commitRun(current);
    if (!brief.trim()) {
      setError("请先填写「问题与预期」。");
      commitRun({ ...current, status: "paused" });
      return;
    }
    const context: Record<string, unknown> = {
      ...buildJudgeCommon([], signal, runtime.revision ?? undefined),
    };
    delete context.signal;
    delete context.cascadePriorJson;
    let started;
    try {
      started = await startCascadeRun({
        entry,
        continueAfterFinding: false,
        configRevision: runtime.revision ?? undefined,
        context,
        nodeInputs: buildCascadeNodeInputs(judgeDeps),
        signal,
      });
    } catch (reason) {
      if (signal.aborted || stopRef.current) return;
      return runCascadeLocal(signal);
    }
    if (!started.ok) {
      if (signal.aborted || stopRef.current) return;
      if (started.code === "config_changed") {
        setError(started.error);
        return;
      }
      return runCascadeLocal(signal);
    }
    activeRunIdRef.current = started.runId;
    try {
      let lastStatus = "running";
      let lastError = "";
      for (;;) {
        const snap = await fetchCascadeRun(started.runId, signal);
        if (!snap.ok) throw new Error(snap.error);
        current = snap.run;
        commitRun(current);
        lastStatus = snap.status;
        lastError = snap.error ?? "";
        if (snap.status !== "running" && snap.status !== "idle") break;
        if (stopRef.current || signal.aborted) break;
        await new Promise((resolve) => setTimeout(resolve, 400));
        if (stopRef.current || signal.aborted) break;
      }
      if (stopRef.current || signal.aborted) {
        await stopCascadeRunRequest(started.runId);
        const snap = await fetchCascadeRun(started.runId);
        if (snap.ok) {
          current = snap.run;
          commitRun(current);
        } else {
          current = stopCascadeRun(current);
          commitRun(current);
        }
      } else if (lastStatus === "paused" && lastError) {
        setError(lastError);
      }
    } catch (reason) {
      if (signal.aborted || stopRef.current) {
        void stopCascadeRunRequest(started.runId);
        setRun((prev) => {
          const next = stopCascadeRun(prev);
          if (next !== prev) void persistCascade(next);
          return next;
        });
        return;
      }
      setError(String((reason as Error)?.message ?? reason));
    } finally {
      activeRunIdRef.current = null;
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
          "LLM 辅助尚未配置。请在“统一 AI 配置”中设置模型，保存并重新加载。",
        );
        return;
      }
    } catch (reason) {
      setError(`无法读取 AI辅助核对配置：${String((reason as Error)?.message ?? reason)}`);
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
    for (const step of run.steps) {
      if (step.detail?.citationContext && step.decision && step.threadId === "main") citationArchive.accept(step.nodeId, step.detail.citationContext);
    }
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
    // 旁挂判定判是才落次优化对象；判否/证据不足/未跑都不落（清掉旧值）
    const sideSecondary =
      run.sideJudgment?.decision === "yes" && run.sideJudgment.secondary
        ? { object: run.sideJudgment.secondary, note: run.sideJudgment.reason }
        : undefined;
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
      selectionFault: {},
      decisionNotes: {
        ...inv.decisionNotes,
        ...notes,
        D1: notes.D1 || inv.decisionNotes.D1 || "",
      },
      ...(sideSecondary ? { secondary: sideSecondary } : { secondary: undefined }),
      practice: {
        ...practice,
        rootSubmitted: true,
        reviewMode: "llm",
        cascadeAppliedKey: cascadeRunKey(run),
        drafts: {},
        draftNotes: {},
        gateDraft: gate || undefined,
        gateNote: notes.D1 || "",
        selectionFaultDrafts: {},
      },
    });
    notify(`决策树走完，已生成排查记录：主对象 ${objectById(primary.objectId).name}`);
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
    selectionFault: {},
    decisionNotes: Object.fromEntries(
      run.steps
        .filter((s) => s.reason)
        .map((s) => [s.nodeId, s.reason || ""]),
    ),
    reviewMode: "llm",
    pending: "",
    landingNodeIds: run.findings.map((finding) => finding.nodeId),
    secondary:
      run.sideJudgment?.decision === "yes" && run.sideJudgment.secondary
        ? { object: run.sideJudgment.secondary, note: run.sideJudgment.reason }
        : undefined,
  });

  const running = cascadeRunningNode(run);
  const visited = cascadeVisitedIds(run);
  const configured = runtime.loaded?runtime.configured:!!status?.configured;
  const busy = run.status === "running";
  // 决策树走完（终态且有对象）才出现「查看排查记录 / 开始 debug」；排查中途不显示
  const recordReady =
    run.findings.length > 0 && (run.status === "done" || run.status === "stopped");
  // 主对象可在调试台修复（prompt/skill/tool）才给「去调试台修复」；模型/记忆/环境/架构不给死入口
  const primaryFinding =
    run.findings.find((finding) => finding.primary) ?? run.findings[0];
  const debugFixable =
    recordReady && !!fixRouteForCandidate(primaryFinding?.objectId)?.fixable;

  return (
    <section className="pt-cascade" aria-label="AI辅助核对">
      <header className="pt-cascade-bar">
        <div
          className={brief.trim() ? "pt-cascade-issue" : "pt-cascade-issue is-empty"}
          title={brief || "请先填写问题与预期，再开始排查"}
        >
          <span className="pt-cascade-issue-mark" aria-hidden="true">
            “
          </span>
          <p>
            <span>问题与预期</span>
            <strong>{brief.trim() || "（未填写，排查前请先写清哪里不对、期望怎样）"}</strong>
          </p>
        </div>
        <div className="pt-cascade-status">
          {busy ? (
            <span>
              排查中
              {running ? ` · ${decisionQuestionShortLabel(running)}` : ""}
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
              {run.status === "done" &&
              !run.findings.length &&
              run.steps.some((s) => s.decision === "unknown")
                ? " · 需要补充材料"
                : ""}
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
                // 自愈：刷新后恢复的假「排查中」没有在跑的任务，abort 掐不到任何请求，直接收尾成已停止
                setRun((prev) => {
                  const next = stopCascadeRun(prev);
                  if (next !== prev) void persistCascade(next);
                  return next;
                });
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
        <div className="pt-cascade-map" aria-label="排查路线图">
          <DecisionDiagram
            current={running}
            running={running}
            selected={visited}
            answers={run.answers}
            findings={run.findings.map((f) => f.objectId)}
            candidate={run.findings[0]?.objectId ?? null}
            animate={busy}
            compact
            align="start"
          />
        </div>

        <aside className="pt-cascade-side">
          <section className="pt-cascade-log" aria-label="AI辅助核对">
            <header>
              <h2>AI辅助核对</h2>
              <span>{run.steps.filter((s) => s.status !== "queued").length} 步</span>
            </header>
            {!run.steps.length ? (
              <p className="pt-cascade-log-empty">
                点击「开始排查」后，每步核对会出现在此列表。
              </p>
            ) : (
              <div className="pt-cascade-decision-list" role="list">
                {run.steps.map((step) => {
                  const open = expandedStepId === step.id;
                  const stepIndex = decisionQuestionIndex(step.nodeId);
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
                          <strong>
                            {stepIndex ? `${stepIndex}. ` : ""}
                            {decisionQuestionShortLabel(step.nodeId)}
                          </strong>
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
                        查看AI核对证据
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
              {!objectsOpen ? (
                <strong>
                  {run.findings.length
                    ? run.findings.map((f) => objectById(f.objectId).name).join(" · ")
                    : "排查发现后显示"}
                </strong>
              ) : null}
              <em>{objectsOpen ? "收起" : "展开"}</em>
            </button>
            {objectsOpen && run.findings.length ? (
              <ul>
                {run.findings.map((finding) => {
                  const source = cascadeFindingSource(run, finding);
                  const parts = [
                    objectById(finding.objectId).name,
                    source.nodeId === finding.nodeId
                      ? `来自「${decisionQuestionShortLabel(source.nodeId)}」`
                      : `问题出自「${decisionQuestionShortLabel(source.nodeId)}」· 经「${decisionQuestionShortLabel(finding.nodeId)}」归因`,
                  ];
                  if (finding.threadId !== "main") parts.push("次要路径");
                  else if (run.findings.length > 1 && finding.primary)
                    parts.push("主对象");
                  return (
                    <li key={finding.id}>
                      <strong>{parts.join(" · ")}</strong>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {run.sideJudgment ? (
              <div className="pt-cascade-side-judgment">
                <p className="pt-cascade-side-title">
                  旁挂判定 · harness是否有优化空间
                  <strong>
                    {run.sideJudgment.decision === "yes"
                      ? `是 · 次优化 ${objectById(run.sideJudgment.secondary ?? "prompt").name}`
                      : run.sideJudgment.decision === "no"
                        ? "否 · 无次优化，先改模型"
                        : "证据不足 · 不记次优化"}
                  </strong>
                </p>
                <p>{run.sideJudgment.reason}</p>
              </div>
            ) : null}
            {recordReady ? (
              <div className="pt-cascade-objects-actions">
                <span
                  className="pt-cascade-record-hint"
                  title="同 Trace 覆盖，只保留最新一次"
                >
                  已生成排查记录
                </span>
                <Button variant="secondary" onClick={() => setSettleOpen(true)}>
                  查看排查记录
                </Button>
                {debugFixable && onOpenDebug ? (
                  <Button onClick={onOpenDebug}>去调试台修复</Button>
                ) : null}
              </div>
            ) : null}
          </section>
        </aside>
      </div>

      <Modal
        title={
          detailStep
            ? `AI核对证据 · ${decisionQuestionShortLabel(detailStep.nodeId)}`
            : "AI核对证据"
        }
        description="核对 AI辅助核对 的判断依据与提示词，区别于业务模型跑出的 Trace"
        open={!!detailStep}
        onOpenChange={(open) => {
          if (!open) setDetailStep(null);
        }}
      >
        {detailStep ? (
          <CascadeStepDetailView
            key={detailStep.id}
            onLocateSource={source=>{setDetailStep(null);setLocatedSource(source);}}
            canLocateSource={source=>locateCitationSource(source,trace)!==null}
            step={detailStep}
            materials={buildNodeMaterials({
              nodeId: detailStep.nodeId,
              brief,
              inputBreakdown,
              historyBreakdown,
              historyActionBreakdown,
              selectionBreakdown: skillSelectionBreakdown,
              decisionBreakdown,
              executionBreakdown,
              toolRuntimeBreakdown,
              stepOutput,
              environment: evidenceSource.environment,
            })}
          />
        ) : null}
      </Modal>

      <AssistSourceLocation source={locatedSource} trace={trace} onClose={()=>setLocatedSource(null)}/>
      <SettleRecordModal
        citations={inv.assistCitations}
        onImportCitations={citationArchive.merge}
        open={settleOpen}
        onOpenChange={setSettleOpen}
        record={settleRecord}
        onShowEvidence={(nodeId) => {
          // 记录弹窗里点「依据」：关记录、开该步的核对证据（主线程优先）
          const step =
            run.steps.find((s) => s.nodeId === nodeId && s.threadId === "main") ??
            run.steps.find((s) => s.nodeId === nodeId);
          if (!step) return;
          setSettleOpen(false);
          setDetailStep(step);
        }}
        onReview={() => {
          update({ stage: 4 });
          setSettleOpen(false);
          notify("排查记录已确认");
        }}
      />
    </section>
  );
}
