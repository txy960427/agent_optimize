import { AssistSourceLocation } from "../../components/AssistSourceLocation";
import { locateCitationSource } from "../../domain/assist-source-location";
import type { SourceEntry } from "@agent-optimize/shared/assist-sources.mjs";
import { useCitationArchive } from "../../components/useCitationArchive";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Quote } from "lucide-react";
import { AssistJudgePanel } from "./AssistJudgePanel";
import { assistJudgeSpecs, type AssistJudgeDeps } from "./assist-judge-specs";
import { LlmCascadeDesk } from "./LlmCascadeDesk";
import { SettleRecordModal } from "./SettleRecordModal";
import { fixRouteForCandidate } from "../../domain/fix-route";
import { loadDebugHealth } from "../../api/debugConsole";
import {
  decisionNodes,
  deriveDecision,
  issueBriefOf,
  objectById,
  type Answer,
  type Investigation,
  type Verdict,
} from "../../domain/data";
import {
  deskAssemblyStructure,
  deskContrast,
  deskDecisionBreakdown,
  deskEnvironmentBreakdown,
  deskEvidence,
  deskExecutionBreakdown,
  deskHistoryActionBreakdown,
  deskHistoryBreakdown,
  deskInputBreakdown,
  deskToolRuntimeBreakdown,
  deskSkillSelectionBreakdown,
  deskSettlement,
  deskSettleRecord,
  deskStepOutput,
  deskSubmitError,
  deskSurface,
  type DeskEvidenceItem,
  type DeskTrailItem,
} from "../../domain/decision-desk";
import { practiceState, keepAnswersBefore, stepToolEvidence, stepsFor } from "../../domain/practice";
import { normalizeAssistPreviewText } from "@agent-optimize/shared/assist-preview-text.mjs";
import {
  buildSessionNeighborsJson,
  buildTraceStepsJson,
} from '@agent-optimize/shared/assist-verdict.mjs';
import { contentText, recordText, type RealTrace } from "../../api/realData";
import { Button, Modal, Notice } from "../../components/ui";
import { DecisionDiagram } from "../learn/DecisionExplorer";
import { type Reference } from "./RecordReader";
import { ContrastStrip, DecisionMaterials, EnvironmentMaterials, ExecutionMaterials, SelectionMaterials } from "./practice-materials-judge";
import { HistoryActionMaterials, HistoryMaterials, HistoryRetrievalAside, InputMaterials, ToolRuntimeMaterials } from "./practice-materials-input";

const labels: Record<string, string> = {
  yes: "是",
  no: "否",
  unknown: "证据不足",
  na: "不适用",
};
const gateLabels: Record<string, string> = {
  yes: "是",
  no: "否",
  unknown: "证据不足",
};

function verdictsFromGate(gate: Verdict): Investigation["verdicts"] {
  if (gate === "yes") return { complete: "yes", precise: "yes", consistent: "yes" };
  if (gate === "no") return { complete: "no", precise: "yes", consistent: "yes" };
  if (gate === "unknown") return { complete: "unknown", precise: "unknown", consistent: "unknown" };
  return { complete: "", precise: "", consistent: "" };
}
const decisionIds = new Set(["D1", ...decisionNodes.map((node) => node.id)]);
/** 实操台辅助判断接线行：slot 区分渲染位（根题/节点题），visible 决定是否渲染；落库通道按规格三选一。 */
type AssistJudgeRow = {
  slot: "root" | "node";
  nodeId: keyof typeof assistJudgeSpecs;
  visible: boolean;
  onApplyGate?: (next: { gateDraft: string; gateNote: string }) => void;
  onApplyDraft?: (next: { draft: string; note: string }) => void;
  onApplySecondary?: (next: {
    secondary: { object: string; note: string } | null;
  }) => void;
};

function trailMark(item: DeskTrailItem): string {
  if (item.state === "current") return "当前";
  if (item.state === "stopped") return "已停";
  if (item.id === "D1" && item.answer) {
    return gateLabels[item.answer] ?? labels[item.answer];
  }
  return item.answer ? labels[item.answer] : "已答";
}

export function PracticeDecision({
  trace,
  inv,
  update,
  notify,
  autoSettleOpen = false,
}: {
  trace: RealTrace;
  inv: Investigation;
  update: (p: Partial<Investigation>) => void;
  notify: (s: string) => void;
  /** 从 /findings 进入时自动打开排查记录弹窗 */
  autoSettleOpen?: boolean;
}) {
  const [locatedSource, setLocatedSource] = useState<SourceEntry | null>(null);
  const practice = practiceState(inv),
    submitted = practice.rootSubmitted ?? inv.stage >= 3;
  const gateDraft: Verdict =
    practice.gateDraft ??
    inv.gateAnswer ??
    (inv.verdicts.complete || inv.verdicts.precise || inv.verdicts.consistent
      ? inv.verdicts.complete === "no" || inv.verdicts.precise === "no" || inv.verdicts.consistent === "no"
        ? "no"
        : inv.verdicts.complete === "yes" && inv.verdicts.precise === "yes" && inv.verdicts.consistent === "yes"
          ? "yes"
          : inv.verdicts.complete === "unknown" ||
              inv.verdicts.precise === "unknown" ||
              inv.verdicts.consistent === "unknown"
            ? "unknown"
            : ""
      : "");
  const gateNote = practice.gateNote ?? inv.decisionNotes.D1 ?? "";
  const surface = deskSurface({
    submitted,
    verdicts: inv.verdicts,
    answers: inv.answers,
    entry: inv.location?.entry,
    gate: submitted ? inv.gateAnswer || undefined : undefined,
    selectionFault: inv.selectionFault,
  });
  const brief = issueBriefOf(inv);
  const settlement = deskSettlement({
    submitted,
    verdicts: inv.verdicts,
    answers: inv.answers,
    entry: inv.location?.entry,
    gate: submitted ? inv.gateAnswer || undefined : undefined,
    selectionFault: inv.selectionFault,
    issueBrief: brief,
    pending: inv.pending,
  });
  const focus =
    surface.panel === "candidate"
      ? (surface.trail.at(-1)?.id ?? surface.candidateId ?? "D1")
      : (surface.nodeId ?? "D1");
  const [inspected, setInspected] = useState(focus),
    [routeOpen, setRouteOpen] = useState(false),
    [settleOpen, setSettleOpen] = useState(false),
    [debugChatUrl, setDebugChatUrl] = useState(""),
    [error, setError] = useState("");
  // 调试跳转：预取聊天页地址（ucopilot-ui?debug），点击时同步 window.open，避免被弹窗拦截。
  useEffect(() => {
    if (settlement.kind !== "candidate") return;
    let cancelled = false;
    loadDebugHealth()
      .then((health) => {
        if (!cancelled && health.chatUrl) setDebugChatUrl(health.chatUrl);
      })
      .catch(() => {
        /* 连不上时留空，点按钮再兜底重试 */
      });
    return () => {
      cancelled = true;
    };
  }, [settlement.kind]);
  const openDebugConsole = () => {
    const target = debugChatUrl;
    const win = window.open(target || "about:blank", "_blank");
    if (win && !target) {
      loadDebugHealth()
        .then((health) => {
          if (health.chatUrl) win.location.href = health.chatUrl;
        })
        .catch(() => {
          win.close();
        });
    }
  };
  const clearedAssistOnReload = useRef(false);
  const autoOpenedSettle = useRef(false);
  useEffect(() => {
    setInspected(focus);
    setError("");
  }, [focus]);
  useEffect(() => {
    if (autoOpenedSettle.current) return;
    // 只保留 /findings 深链自动开记录弹窗；页内生成记录不再自动弹窗，改按钮打开
    if (!autoSettleOpen) return;
    if (settlement.kind !== "candidate" && settlement.kind !== "pending") return;
    autoOpenedSettle.current = true;
    setSettleOpen(true);
  }, [autoSettleOpen, settlement.kind]);
  useEffect(() => {
    if (clearedAssistOnReload.current) return;
    clearedAssistOnReload.current = true;
    const nav = performance.getEntriesByType("navigation")[0] as
      | PerformanceNavigationTiming
      | undefined;
    if (nav?.type !== "reload") return;
    const clearGate =
      !(practice.rootSubmitted ?? inv.stage >= 3) &&
      !inv.gateAnswer &&
      !!(practice.gateDraft || practice.gateNote || practice.gateHint);
    const clearE1 = !inv.answers.E1 && !!(practice.drafts?.E1 || practice.draftNotes?.E1);
    const clearD2 = !inv.answers.D2 && !!(practice.drafts?.D2 || practice.draftNotes?.D2);
    if (!clearGate && !clearE1 && !clearD2) return;
    const nextDrafts = { ...(practice.drafts ?? {}) };
    const nextNotes = { ...(practice.draftNotes ?? {}) };
    if (clearE1) {
      delete nextDrafts.E1;
      delete nextNotes.E1;
    }
    if (clearD2) {
      delete nextDrafts.D2;
      delete nextNotes.D2;
    }
    update({
      practice: {
        ...practice,
        ...(clearGate
          ? { gateDraft: undefined, gateNote: "", gateHint: "" }
          : {}),
        drafts: nextDrafts,
        draftNotes: nextNotes,
      },
    });
  }, [inv.id]);
  const node = decisionNodes.find((item) => item.id === inspected),
    isRoot = inspected === "D1",
    outcome = !decisionIds.has(inspected);
  const editable = inspected === surface.nodeId || surface.trail.some((item) => item.id === inspected);
  const model =
    trace.observations.find((o) => o.id === inv.modelObservationId) ??
    trace.observations.find((o) => o.id === inv.observationId && o.type === "GENERATION");
  const draft = practice.drafts?.[inspected] ?? inv.answers[inspected];
  const note = practice.draftNotes?.[inspected] ?? inv.decisionNotes[inspected] ?? "";
  const evidenceNode = decisionIds.has(inspected) ? inspected : null;
  const relatedTools = stepToolEvidence(trace, inv);
  const stepEnvObservations = [
    ...(model ? [model] : []),
    ...relatedTools,
  ];
  const environmentBreakdown = deskEnvironmentBreakdown({
    stepObservations: stepEnvObservations,
    traceObservations: trace.observations,
  });
  const evidenceSource = {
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
  const evidence = evidenceNode ? deskEvidence(evidenceNode, evidenceSource) : [];
  const contrast = evidenceNode ? deskContrast(evidenceNode, evidenceSource) : null;
  const inputBreakdown = deskInputBreakdown(
    evidenceSource.input,
    evidenceSource.inputPrefix,
  );
  const assemblyStructure = deskAssemblyStructure(inputBreakdown);
  const historyBreakdown = deskHistoryBreakdown(
    evidenceSource.input,
    evidenceSource.inputPrefix,
  );
  const decisionBreakdown = deskDecisionBreakdown({
    ...evidenceSource,
    stepResults: evidenceSource.tools,
  });
  const executionBreakdown = deskExecutionBreakdown({
    ...evidenceSource,
    stepResults: evidenceSource.tools,
  });
  const historyActionBreakdown = deskHistoryActionBreakdown({
    ...evidenceSource,
    stepResults: evidenceSource.tools,
  });
  const h4PriorReason =
    practice.draftNotes?.H4 ??
    inv.decisionNotes?.H4 ??
    "";
  const toolRuntimeBreakdown = deskToolRuntimeBreakdown(
    {
      ...evidenceSource,
      stepResults: evidenceSource.tools,
      stepObservations: stepEnvObservations,
      traceObservations: trace.observations,
    },
    h4PriorReason,
  );
  const selectionSource = {
    input: evidenceSource.input,
    output: evidenceSource.output,
    inputPrefix: evidenceSource.inputPrefix,
    outputPrefix: evidenceSource.outputPrefix,
  };
  const skillSelectionBreakdown = deskSkillSelectionBreakdown(selectionSource);
  const stepOutput = deskStepOutput(evidenceSource.output);
  // 10 个辅助面板共用的一次性材料入参（各面板规格按需取用）
  const assistJudgeDeps: AssistJudgeDeps = {
    inputBreakdown,
    stepOutput,
    stepResults: evidenceSource.tools,
    historyBreakdown,
    historyActionBreakdown,
    skillSelectionBreakdown,
    decisionBreakdown,
    executionBreakdown,
    toolRuntimeBreakdown,
    environmentRecords: evidenceSource.environment,
    assemblyStructure,
  };
  const showPendingSettlement =
    settlement.kind === "pending" &&
    (inspected === settlement.stoppedNodeId || !decisionIds.has(inspected));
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
    const field =
      evidenceNode === "D2" || evidenceNode === "H3"
        ? "output"
        : "input";
    refer({ observationId: model?.id ?? trace.id, field, path: item.sourcePath });
  }
  function submit() {
    if (!editable) return;
    if (isRoot) {
      const savedNote = gateNote.trim();
      const message = deskSubmitError({ kind: "gate", gate: gateDraft, note: savedNote });
      if (message) {
        setError(message);
        return;
      }
      const nextVerdicts = verdictsFromGate(gateDraft);
      const settled = deriveDecision(nextVerdicts, {}, inv.location?.entry, {
        gate: gateDraft,
      });
      const done = !!settled.candidate || settled.pending;
      update({
        stage: done ? 4 : 3,
        gateAnswer: gateDraft,
        verdicts: nextVerdicts,
        answers: {},
        selectionFault: {},
        decisionNotes: savedNote ? { D1: savedNote } : {},
        pending: gateDraft === "unknown" ? savedNote : "",
        history: [
          ...inv.history,
          ...(submitted
            ? [
                "重新提交总问，清除后续判断；原路径：" +
                  JSON.stringify(surface.trail.map((item) => item.id)),
              ]
            : []),
        ],
        practice: {
          ...practice,
          rootSubmitted: true,
          drafts: {},
          draftNotes: {},
          gateDraft,
          gateNote,
          gateHint: "",
          selectionFaultDrafts: {},
        },
      });
      if (done) setSettleOpen(true);
    } else {
      const message = deskSubmitError({
        kind: "node",
        answer: draft ?? "",
        note,
        nodeId: inspected,
      });
      if (message) {
        setError(message);
        return;
      }
      const keep = keepAnswersBefore(inv, inspected);
      const nextAnswers = { ...keep.answers, [inspected]: draft as Answer };
      const settled = deriveDecision(inv.verdicts, nextAnswers, inv.location?.entry, {
        gate: inv.gateAnswer || undefined,
        selectionFault: keep.selectionFault,
      });
      const done = !!settled.candidate || settled.pending;
      update({
        ...keep,
        stage: done ? 4 : 3,
        answers: nextAnswers,
        selectionFault: keep.selectionFault ?? {},
        decisionNotes: { ...keep.decisionNotes, [inspected]: note },
        pending: draft === "unknown" ? note : inv.gateAnswer === "unknown" ? inv.pending : "",
        // 模型判断保存为非「否」时，旁挂次优化记录不再成立，一并清空
        ...(inspected === "D2" && draft !== "no" ? { secondary: undefined } : {}),
        history: [
          ...inv.history,
          ...(inv.answers[inspected]
            ? ["修改" + inspected + "，原路径：" + JSON.stringify(surface.trail.map((item) => item.id))]
            : []),
        ],
        practice: {
          ...practice,
          drafts: {},
          draftNotes: {},
        },
      });
      if (done) setSettleOpen(true);
    }
    setError("");
  }
  const activeAnswers = Object.fromEntries(
    surface.trail.flatMap((item) => (item.answer ? [[item.id, item.answer]] : [])),
  );
  const stepLabel = inv.location?.label ?? `步骤 ${inv.loop}`;
  const assistStepKey = inv.location?.key || `step:${inv.loop}`;
  const modelLabel = model?.name || model?.model || "未记录";
  const citationArchive = useCitationArchive(inv, update);
  const assistContext = {
    onCitationAccepted: citationArchive.accept,
    onLocateSource: setLocatedSource,
    canLocateSource: (source: SourceEntry) =>
      locateCitationSource(source, trace) !== null,
    sourceContext: {
      sourceFingerprint: trace.source.fingerprint,
      sourceVersion: trace.source.version,
      positionKey: inv.location?.key,
      modelObservationId: model?.id,
    },
    traceStepsJson: buildTraceStepsJson(stepsFor(trace, inv), inv.loop),
    sessionNeighborsJson: buildSessionNeighborsJson(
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
    ),
    cascadePriorJson: surface.trail.filter(item=>item.answer&&item.id!==surface.nodeId).map(item=>({nodeId:item.id,label:item.title,decision:item.answer,reason:item.id==="D1"?(inv.practice?.gateNote??""):(inv.decisionNotes[item.id]??"")})),
  };
  /** 草稿型落库通道工厂：8 个节点只差 drafts/draftNotes 的字段键。 */
  const applyDraftTo =
    (id: "H1" | "H1A" | "H2" | "H3" | "H4" | "H4E" | "E1" | "D2") =>
    ({ draft: nextDraft, note: nextNote }: { draft: string; note: string }) => {
      update({
        practice: {
          ...practice,
          drafts: { ...practice.drafts, [id]: nextDraft as Answer },
          draftNotes: { ...practice.draftNotes, [id]: nextNote },
        },
      });
      setError("");
    };
  /** 辅助判断接线表：10 个在用节点的可见条件与落库通道收在这一处，渲染只走 renderAssistJudgeRow。 */
  const assistJudgeRows: AssistJudgeRow[] = [
    {
      slot: "root",
      nodeId: "D1",
      visible: isRoot,
      onApplyGate: ({ gateDraft: nextGate, gateNote: nextNote }) => {
        update({
          practice: {
            ...practice,
            gateDraft: (nextGate === "na" ? "unknown" : nextGate) as Verdict,
            gateHint: "",
            gateNote: nextNote,
          },
        });
        setError("");
      },
    },
    { slot: "node", nodeId: "H3", visible: inspected === "H3", onApplyDraft: applyDraftTo("H3") },
    { slot: "node", nodeId: "D2", visible: inspected === "D2", onApplyDraft: applyDraftTo("D2") },
    {
      slot: "node",
      nodeId: "D2S",
      visible: inspected === "D2" && draft === "no",
      onApplySecondary: ({ secondary }) => {
        update({
          secondary: secondary
            ? {
                object: secondary.object as NonNullable<Investigation["secondary"]>["object"],
                note: secondary.note,
              }
            : undefined,
        });
      },
    },
    { slot: "node", nodeId: "H2", visible: inspected === "H2", onApplyDraft: applyDraftTo("H2") },
    { slot: "node", nodeId: "H4", visible: inspected === "H4", onApplyDraft: applyDraftTo("H4") },
    { slot: "node", nodeId: "H1", visible: inspected === "H1", onApplyDraft: applyDraftTo("H1") },
    { slot: "node", nodeId: "H1A", visible: inspected === "H1A", onApplyDraft: applyDraftTo("H1A") },
    { slot: "node", nodeId: "H4E", visible: inspected === "H4E", onApplyDraft: applyDraftTo("H4E") },
    { slot: "node", nodeId: "E1", visible: inspected === "E1", onApplyDraft: applyDraftTo("E1") },
  ];
  function renderAssistJudgeRow(row: AssistJudgeRow) {
    return (
      <AssistJudgePanel
        key={row.nodeId}
        spec={assistJudgeSpecs[row.nodeId]}
        enabled={editable}
        issueBrief={brief}
        sessionId={trace.sessionId}
        traceId={trace.id}
        stepLabel={stepLabel}
        stepKey={assistStepKey}
        stepIndex={inv.loop}
        stepCount={trace.loopCount || trace.generationCount || ""}
        observationName={modelLabel}
        {...assistContext}
        deps={assistJudgeDeps}
        onApplyGate={row.onApplyGate}
        onApplyDraft={row.onApplyDraft}
        onApplySecondary={row.onApplySecondary}
      />
    );
  }
  const titleText = isRoot
    ? "本步模型输入是否齐全、精准、一致？"
    : outcome
      ? objectById(inspected).name
      : (node?.title ?? "优化方向排查");
  const canReplaySettle =
    settlement.kind === "candidate" || settlement.kind === "pending";
  const settleRecord = canReplaySettle
    ? deskSettleRecord({
        submitted,
        verdicts: inv.verdicts,
        answers: inv.answers,
        entry: inv.location?.entry,
        gate: submitted ? inv.gateAnswer || undefined : undefined,
        selectionFault: inv.selectionFault,
        issueBrief: brief,
        pending: inv.pending,
        decisionNotes: inv.decisionNotes,
        secondary: inv.secondary,
        reviewMode: practice.reviewMode === "manual" ? "manual" : "llm",
        locationLabel: stepLabel,
        modelLabel,
        sessionId: trace.sessionId,
        sessionTraceCount: trace.related?.length
          ? trace.related.length + 1
          : undefined,
        traceId: trace.id,
        traceStartTime: trace.startTime,
        platform: trace.source?.platform,
        inputSummary: trace.input || contentText(model?.input).trim(),
        outputSummary: trace.output || contentText(model?.output).trim(),
        stepCount: trace.loopCount || trace.loops?.length || 0,
        toolOrder: relatedTools
          .map((item) => item.name)
          .filter((name, index, list) => name && list.indexOf(name) === index),
      })
    : null;
  function reopenLastForReview() {
    const last = surface.trail.filter((item) => item.answer).at(-1);
    if (!last) {
      setSettleOpen(false);
      return;
    }
    if (last.id === "D1") {
      update({
        stage: 3,
        gateAnswer: "",
        answers: {},
        selectionFault: {},
        practice: {
          ...practice,
          rootSubmitted: false,
          gateDraft: inv.gateAnswer || undefined,
          gateNote: inv.decisionNotes.D1 || "",
          drafts: {},
          draftNotes: {},
        },
      });
    } else {
      const keep = keepAnswersBefore(inv, last.id);
      update({
        ...keep,
        stage: 3,
        practice: {
          ...practice,
          drafts: { ...(practice.drafts ?? {}), [last.id]: last.answer! },
          draftNotes: {
            ...(practice.draftNotes ?? {}),
            [last.id]: inv.decisionNotes[last.id] || "",
          },
        },
      });
    }
    setSettleOpen(false);
  }
  // LLM 辅助：未落结案答案前走级联诊断台；树走完自动生成记录后仍留在级联台（reviewMode "llm"），
  // 普通决策台只经「改人工核对」进入。
  const cascadeAnswers = Object.keys(inv.answers ?? {}).length;
  if (
    practice.reviewMode === "llm" ||
    (practice.reviewMode !== "manual" && !inv.gateAnswer && cascadeAnswers === 0)
  ) {
    // 级联台提前返回；「开始进行 debug」不再弹抽屉，直接新标签跳聊天页调试环境。
    return (
      <LlmCascadeDesk
        trace={trace}
        inv={inv}
        update={update}
        notify={notify}
        onOpenDebug={openDebugConsole}
      />
    );
  }
  return (
    <section className="pt-decision">
      {outcome ? (
        <header className="pt-work-title">
          <div>
            <h1>
              <span className="pt-node-kicker">结案</span>
              {titleText}
            </h1>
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
      ) : (
        <>
          <h1 className="sr-only">{titleText}</h1>
          <div className="pt-desk-chrome">
            <div className="pt-desk-chrome-main">
              <nav className="pt-desk-trail" aria-label="已走路径">
                {surface.trail.map((item, index) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={inspected === item.id ? "step" : undefined}
                    aria-label={`节点 ${index + 1}：${item.title}（${trailMark(item)}）`}
                    title={item.title}
                    onClick={() => pick(item.id)}
                  >
                    <span className="pt-trail-index">
                      节点 {index + 1}
                      <em>{trailMark(item)}</em>
                    </span>
                    <strong>{item.title}</strong>
                  </button>
                ))}
              </nav>
              <div className="pt-desk-chrome-actions">
                {canReplaySettle ? (
                  <Button variant="secondary" onClick={() => setSettleOpen(true)}>
                    查看排查记录
                  </Button>
                ) : null}
                {settlement.kind === "candidate" &&
                fixRouteForCandidate(settlement.candidateId)?.fixable ? (
                  <Button variant="secondary" onClick={openDebugConsole}>
                    开始进行 debug
                  </Button>
                ) : null}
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
            </div>
            <p className="pt-desk-locate" aria-label="当前定位">
              <span title={trace.sessionId || undefined}>
                Session {trace.sessionId || "未记录"}
              </span>
              <span title={trace.id}>Trace {trace.id.slice(0, 12)}…</span>
              <span>{stepLabel}</span>
              <span title={modelLabel}>本步模型 {modelLabel}</span>
            </p>
          </div>
        </>
      )}
      <div className="pt-desk">
        <section className="pt-desk-evidence" aria-label="这一节点的原文">
          <header className="pt-desk-pane-head">
            <h2>
              {isRoot ? (
                <>
                  {stepLabel} · 模型收到的输入
                  <span className="pt-pane-hint">本轮任务 · 本步决策 · 前序步骤</span>
                </>
              ) : inspected === "H1" ? (
                <>
                  {stepLabel} · 历史相关取回
                  <span className="pt-pane-hint">会话历史 · 记忆知识 · 任务状态</span>
                </>
              ) : inspected === "H1A" ? (
                <>
                  {stepLabel} · 历史取回发起
                  <span className="pt-pane-hint">取回类调用 · 历史旁证</span>
                </>
              ) : inspected === "H2" ? (
                <>
                  {stepLabel} · Prompt 装配
                  <span className="pt-pane-hint">装没装 · 装成什么样 · 顺序对不对</span>
                </>
              ) : inspected === "H3" ? (
                <>
                  {stepLabel} · Skill 选用
                  <span className="pt-pane-hint">Skill 选用 · 技能目录 · 点名工具</span>
                </>
              ) : inspected === "D2" ? (
                <>
                  {stepLabel} · 本步模型决策
                  <span className="pt-pane-hint">发言 · 决策 · 工具说明 · 入参 · 结果</span>
                </>
              ) : inspected === "H4" ? (
                <>
                  {stepLabel} · 工具侧
                  <span className="pt-pane-hint">直连选用 · 执行配对 · 返回</span>
                </>
              ) : inspected === "H4E" ? (
                <>
                  {stepLabel} · 工具运行条件
                  <span className="pt-pane-hint">失败配对 · 运行线索 · 上游理由</span>
                </>
              ) : inspected === "E1" ? (
                <>
                  {stepLabel} · 环境与安全
                  <span className="pt-pane-hint">异常状态 · 失败线索 · 运行标签</span>
                </>
              ) : evidenceNode ? (
                <>
                  {stepLabel} · 本节点证据
                </>
              ) : (
                "材料"
              )}
            </h2>
          </header>
          {contrast ? <ContrastStrip contrast={contrast} /> : null}
          {isRoot ? (
            <InputMaterials
              key="D1"
              breakdown={inputBreakdown}
              stepOutput={stepOutput}
              stepResults={evidenceSource.tools}
            />
          ) : inspected === "H1" ? (
            <>
              <HistoryRetrievalAside breakdown={historyActionBreakdown} onCite={cite} />
              <HistoryMaterials breakdown={historyBreakdown} onCite={cite} />
            </>
          ) : inspected === "H1A" ? (
            <HistoryActionMaterials breakdown={historyActionBreakdown} onCite={cite} />
          ) : inspected === "H2" ? (
            <InputMaterials
              key="H2"
              variant="assembly"
              breakdown={inputBreakdown}
              stepOutput={stepOutput}
              stepResults={evidenceSource.tools}
            />
          ) : inspected === "H3" ? (
            <SelectionMaterials breakdown={skillSelectionBreakdown} />
          ) : inspected === "D2" ? (
            <DecisionMaterials breakdown={decisionBreakdown} />
          ) : inspected === "H4" ? (
            <ExecutionMaterials breakdown={executionBreakdown} onCite={cite} />
          ) : inspected === "H4E" ? (
            <ToolRuntimeMaterials breakdown={toolRuntimeBreakdown} onCite={cite} />
          ) : inspected === "E1" ? (
            <EnvironmentMaterials breakdown={environmentBreakdown} onCite={cite} />
          ) : evidenceNode ? (
            <>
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
        </section>
        <div className="pt-desk-side">
        <section className="pt-issue-panel" aria-label="当前问题描述与预期">
          <header className="pt-desk-pane-head">
            <h2>当前问题描述与预期</h2>
          </header>
          <p className="pt-issue-body">
            {brief || "尚未填写"}
            <button
              type="button"
              className="pt-text-button"
              onClick={() => update({ stage: 1, practice: { ...practice, pane: "confirm" } })}
            >
              修改
            </button>
          </p>
        </section>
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
                    {assistJudgeRows
                      .filter((row) => row.slot === "root" && row.visible)
                      .map(renderAssistJudgeRow)}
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
                    {assistJudgeRows
                      .filter((row) => row.slot === "node" && row.visible)
                      .map(renderAssistJudgeRow)}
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
        </div>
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
      <AssistSourceLocation
        source={locatedSource}
        trace={trace}
        onClose={() => setLocatedSource(null)}
      />
      <SettleRecordModal
        citations={inv.assistCitations}
        onImportCitations={citationArchive.merge}
        open={settleOpen}
        record={settleRecord}
        candidateId={
          settlement.kind === "candidate" ? settlement.candidateId : null
        }
        onOpenChange={setSettleOpen}
        onReview={reopenLastForReview}
      />
    </section>
  );
}
