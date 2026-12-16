// 决策桌面 · 聚合结案：证据聚合、面况与结案记录导出（依赖读取 / 输入侧 / 判断侧）。
import {
  decisionNodes,
  decisionQuestionShortLabel,
  deriveDecision,
  objectById,
  type Answer,
  type Criterion,
  type DeriveOptions,
  type Verdict,
} from "./data";
import {
  EMPTY_INPUT,
  EMPTY_ENVIRONMENT,
  type DeskSource,
  type DeskEvidenceItem,
  readMessages,
  records,
} from "./decision-desk-evidence";
import {
  deskHistoryBreakdown,
  type DeskInputBreakdown,
  deskInputBreakdown,
} from "./decision-desk-input";
import { deskDecisionBreakdown } from "./decision-desk-judge";

export function deskEvidence(nodeId: string, source: DeskSource): DeskEvidenceItem[] {
  const input = readMessages(source.input, source.inputPrefix ?? "input");
  const output = readMessages(source.output, source.outputPrefix ?? "output");
  const brief = (source.issueBrief ?? "").trim();
  if (nodeId === "D1") {
    return flattenBreakdown(deskInputBreakdown(source.input, source.inputPrefix ?? "input"));
  }
  if (nodeId === "H1") {
    const breakdown = deskHistoryBreakdown(source.input, source.inputPrefix ?? "input");
    return [...breakdown.history, ...breakdown.knowledge, ...breakdown.taskState];
  }
  if (nodeId === "H2") {
    // H2 左栏改走 deskInputBreakdown + deskAssemblyStructure；保留空列表兼容旧调用方。
    return [];
  }
  if (nodeId === "H3") {
    // H3 左栏改走选用 Tab；保留空列表兼容旧调用方。
    return [];
  }
  if (nodeId === "H4" || nodeId === "H1A" || nodeId === "H4E") {
    // H4 / H1A / H4E 左栏改走专用 breakdown；保留空列表兼容旧调用方。
    return [];
  }
  if (nodeId === "D2") {
    const breakdown = deskDecisionBreakdown({
      ...source,
      stepResults: source.tools,
    });
    const callItems = breakdown.calls.flatMap((call) => {
      const rows: DeskEvidenceItem[] = [
        {
          key: `${call.key}:decision`,
          label: "决策",
          text: `使用了工具 ${call.name}`,
          empty: false,
        },
        {
          key: `${call.key}:args`,
          label: "调用入参",
          text: call.argsText,
          empty: false,
          ...(call.args &&
          typeof call.args === "object" &&
          !Array.isArray(call.args) &&
          Object.keys(call.args as object).length
            ? { format: "json" as const, data: call.args }
            : {}),
        },
      ];
      if (call.catalog) {
        rows.splice(1, 0, {
          key: `${call.key}:catalog`,
          label: "工具说明",
          text: call.catalog.text || call.catalog.label,
          empty: !call.catalog.text,
          ...(call.catalog.parameters?.length ? { parameters: call.catalog.parameters } : {}),
        });
      }
      if (call.result) rows.push(call.result);
      return rows;
    });
    return [...breakdown.reply, ...callItems, ...breakdown.tools];
  }
  if (nodeId === "E1") return records(source.environment, "运行环境与安全监测", EMPTY_ENVIRONMENT);
  return [];
}

type DeskSettlement = {
  kind: "open" | "candidate" | "pending";
  candidateId: string | null;
  stoppedNodeId: string | null;
  issueBrief: string;
  missing: string;
  /** 待补结案不得展示对象名 */
  objectNameShown: boolean;
};

export function deskSettlement(input: {
  submitted: boolean;
  verdicts: Record<Criterion, Verdict>;
  answers: Record<string, Answer>;
  entry?: "D1" | "H4";
  gate?: Verdict;
  selectionFault?: DeriveOptions["selectionFault"];
  issueBrief?: string;
  pending?: string;
}): DeskSettlement {
  const brief = (input.issueBrief ?? "").trim();
  const missing = (input.pending ?? "").trim();
  if (!input.submitted) {
    return {
      kind: "open",
      candidateId: null,
      stoppedNodeId: null,
      issueBrief: brief,
      missing,
      objectNameShown: false,
    };
  }
  const surface = deskSurface({
    submitted: true,
    verdicts: input.verdicts,
    answers: input.answers,
    entry: input.entry,
    gate: input.gate,
    selectionFault: input.selectionFault,
  });
  if (surface.candidateId) {
    return {
      kind: "candidate",
      candidateId: surface.candidateId,
      stoppedNodeId: null,
      issueBrief: brief,
      missing: "",
      objectNameShown: true,
    };
  }
  if (surface.stopped) {
    return {
      kind: "pending",
      candidateId: null,
      stoppedNodeId: surface.nodeId,
      issueBrief: brief,
      missing,
      objectNameShown: false,
    };
  }
  return {
    kind: "open",
    candidateId: null,
    stoppedNodeId: null,
    issueBrief: brief,
    missing,
    objectNameShown: false,
  };
}

const criteria: Criterion[] = ["complete", "precise", "consistent"];

type DeskTrailState = "answered" | "current" | "stopped";

export type DeskTrailItem = {
  id: string;
  title: string;
  state: DeskTrailState;
  answer?: Answer;
};

type DeskSurface = {
  panel: "criteria" | "node" | "candidate";
  nodeId: string | null;
  candidateId: string | null;
  stopped: boolean;
  trail: DeskTrailItem[];
  graphOnWorkingSurface: false;
};

function flattenBreakdown(breakdown: DeskInputBreakdown): DeskEvidenceItem[] {
  const items: DeskEvidenceItem[] = [];
  if (breakdown.task) items.push(breakdown.task);
  else {
    items.push({
      key: "taskFeedback:empty",
      part: "taskFeedback",
      label: "本轮任务",
      text: EMPTY_INPUT,
      empty: true,
    });
  }
  for (const step of breakdown.priorSteps) items.push(...step.entries);
  items.push(...breakdown.rules);
  if (breakdown.earlierTurns.length) {
    for (const turn of breakdown.earlierTurns) items.push(...turn.entries);
  } else {
    items.push({
      key: "historyRelated:empty",
      part: "historyRelated",
      label: "历史相关",
      text: EMPTY_INPUT,
      empty: true,
    });
  }
  items.push(...breakdown.tools);
  return items;
}

function deskNodeTitle(id: string): string {
  if (id === "D1") return "本步模型输入是否齐全、精准、一致？";
  return decisionNodes.find((node) => node.id === id)?.title ?? id;
}

function trailItem(
  id: string,
  state: DeskTrailState,
  answer?: Answer,
): DeskTrailItem {
  return { id, title: deskNodeTitle(id), state, ...(answer ? { answer } : {}) };
}

export function deskSurface(input: {
  submitted: boolean;
  verdicts: Record<Criterion, Verdict>;
  answers: Record<string, Answer>;
  entry?: "D1" | "H4";
  gate?: Verdict;
  selectionFault?: DeriveOptions["selectionFault"];
}): DeskSurface {
  const entry = input.entry ?? "D1";
  const deriveOptions: DeriveOptions = {
    ...(input.gate !== undefined ? { gate: input.gate } : {}),
    ...(input.selectionFault ? { selectionFault: input.selectionFault } : {}),
  };
  const base = {
    candidateId: null,
    stopped: false,
    graphOnWorkingSurface: false as const,
  };
  if (entry === "D1" && !input.submitted) {
    return { ...base, panel: "criteria", nodeId: "D1", trail: [trailItem("D1", "current")] };
  }
  const result = deriveDecision(input.verdicts, input.answers, entry, deriveOptions);
  if (result.candidate) {
    return {
      ...base,
      panel: "candidate",
      nodeId: null,
      candidateId: result.candidate,
      trail: result.path.map((item) => trailItem(item.id, "answered", item.answer)),
    };
  }
  if (result.pending) {
    const stoppedId = result.path.at(-1)?.id ?? (entry === "H4" ? "H4" : "D1");
    return {
      ...base,
      panel: stoppedId === "D1" ? "criteria" : "node",
      nodeId: stoppedId,
      stopped: true,
      trail: result.path.map((item, index) =>
        trailItem(
          item.id,
          index === result.path.length - 1 ? "stopped" : "answered",
          item.answer,
        ),
      ),
    };
  }
  const nodeId = result.current ?? (entry === "H4" ? "H4" : "D1");
  const walked = new Set(result.path.map((item) => item.id));
  return {
    ...base,
    panel: nodeId === "D1" ? "criteria" : "node",
    nodeId,
    trail: [
      ...result.path.map((item) => trailItem(item.id, "answered", item.answer)),
      ...(walked.has(nodeId) ? [] : [trailItem(nodeId, "current")]),
    ],
  };
}

export function deskSubmitError(input: {
  kind: "criteria" | "gate" | "node";
  verdicts?: Partial<Record<Criterion, Verdict>>;
  notes?: Partial<Record<Criterion, string>>;
  gate?: Verdict | "";
  answer?: Answer | "";
  note?: string;
  selectionFault?: "skill" | "tool" | "";
  nodeId?: string;
}): string | null {
  if (input.kind === "gate") {
    if (!input.gate) return "先回答：本步模型输入是否齐全、精准、一致？";
    return null;
  }
  if (input.kind === "criteria") {
    // 兼容旧三标准提交；新路径走 gate。
    const verdicts = input.verdicts ?? {};
    if (criteria.some((id) => !verdicts[id])) return "请先完成三个标准的判断。";
    return null;
  }
  if (!input.answer) return "先选择判断结果。";
  return null;
}

const settleAnswerLabels: Record<string, string> = {
  yes: "是",
  no: "否",
  unknown: "证据不足",
  na: "不适用",
};

type DeskSettlePathItem = {
  id: string;
  title: string;
  /** 时间线紧凑短标题（模型输入/工具侧/工具运行条件…）；完整问题放 title 悬浮 */
  shortTitle: string;
  answerLabel: string;
  note: string;
  llmAssisted: boolean;
  /** 线索步：判否或落对象，时间线中完整展示理由 */
  clue?: boolean;
  /** 源头步：首个判否步（★源头） */
  source?: boolean;
  /** 落对象步：判定收敛到候选对象的那一步（⇒ 待优化对象） */
  landing?: boolean;
};

export type DeskSettleRecord = {
  badge: string;
  session: { id: string; traceCount?: number };
  trace: {
    id: string;
    startTime: string;
    platform: string;
    inputSummary: string;
    outputSummary: string;
    stepCount: number;
    toolOrder: string[];
  };
  locate: { stepLabel: string; modelLabel: string };
  issueBrief: string;
  reviewMode: "manual" | "llm";
  path: DeskSettlePathItem[];
  outcome: {
    kind: "candidate" | "pending" | "none";
    name: string;
    purpose: string;
    summary: string;
    missing: string;
  };
  /** 旁挂判定：模型判断答否后 harness是否有优化空间判是时记的次优化对象；主因归属不变 */
  secondary?: {
    object: "prompt" | "skill" | "tool" | "memory";
    name: string;
    note: string;
  };
};

type DeskSettleRecordInput = {
  submitted: boolean;
  verdicts: Record<Criterion, Verdict>;
  answers: Record<string, Answer>;
  entry?: "D1" | "H4";
  gate?: Verdict;
  selectionFault?: DeriveOptions["selectionFault"];
  issueBrief?: string;
  pending?: string;
  decisionNotes?: Record<string, string>;
  reviewMode?: "manual" | "llm";
  locationLabel?: string;
  modelLabel?: string;
  sessionId?: string;
  sessionTraceCount?: number;
  traceId: string;
  traceStartTime?: string;
  platform?: string;
  inputSummary?: string;
  outputSummary?: string;
  stepCount?: number;
  toolOrder?: string[];
  /** 落对象步（级联 findings 的 nodeId）；不传则结案为候选时按末步推导 */
  landingNodeIds?: string[];
  secondary?: { object: "prompt" | "skill" | "tool" | "memory"; note: string };
};

export function deskSettleRecord(input: DeskSettleRecordInput): DeskSettleRecord {
  const settlement = deskSettlement({
    submitted: input.submitted,
    verdicts: input.verdicts,
    answers: input.answers,
    entry: input.entry,
    gate: input.gate,
    selectionFault: input.selectionFault,
    issueBrief: input.issueBrief,
    pending: input.pending,
  });
  const surface = deskSurface({
    submitted: input.submitted,
    verdicts: input.verdicts,
    answers: input.answers,
    entry: input.entry,
    gate: input.gate,
    selectionFault: input.selectionFault,
  });
  const reviewMode = input.reviewMode === "manual" ? "manual" : "llm";
  const notes = input.decisionNotes ?? {};
  const path: DeskSettlePathItem[] = surface.trail
    .filter((item) => item.state === "answered" || item.state === "stopped")
    .map((item) => {
      const note = (notes[item.id] ?? "").trim();
      return {
        id: item.id,
        title: item.title,
        shortTitle: decisionQuestionShortLabel(item.id),
        answerLabel: item.answer
          ? settleAnswerLabels[item.answer] ?? item.answer
          : item.state === "stopped"
            ? "已停"
            : "",
        note,
        llmAssisted: reviewMode === "llm",
      };
    });

  let badge = "排查未结案";
  let outcome: DeskSettleRecord["outcome"] = {
    kind: "none",
    name: "",
    purpose: "",
    summary: "",
    missing: settlement.missing,
  };
  if (settlement.kind === "candidate" && settlement.candidateId) {
    const object = objectById(settlement.candidateId);
    const last = path.at(-1);
    badge = `形成候选 · ${object.name}`;
    outcome = {
      kind: "candidate",
      name: object.name,
      purpose: object.purpose,
      summary: last
        ? `${last.title} → ${last.answerLabel} → ${object.name}`
        : object.name,
      missing: "",
    };
  } else if (settlement.kind === "pending") {
    badge = "待补材料";
    outcome = {
      kind: "pending",
      name: "",
      purpose: "",
      summary: "证据不足，本期不生成优化对象",
      missing: settlement.missing,
    };
  }

  // 线索链标记：判否步与落对象步为线索（时间线完整展示），首个判否步为源头，落对象步带 ⇒。
  // 落对象步优先取调用方传入（级联 findings），未传则在结案为候选时按末步推导（人工记录同样分层）。
  const landingIds = new Set(
    outcome.kind === "candidate" && path.length
      ? input.landingNodeIds && input.landingNodeIds.length
        ? input.landingNodeIds
        : [path[path.length - 1].id]
      : [],
  );
  const sourceIndex = path.findIndex((item) => item.answerLabel === "否");
  const markedPath = path.map((item, index) => ({
    ...item,
    ...(item.answerLabel === "否" || landingIds.has(item.id)
      ? { clue: true }
      : {}),
    ...(index === sourceIndex ? { source: true } : {}),
    ...(landingIds.has(item.id) ? { landing: true } : {}),
  }));

  // 旁挂次优化只在模型判断答否时成立；对象名取自对象表，保持单一来源
  const secondary =
    input.answers.D2 === "no" &&
    input.secondary &&
    ["prompt", "skill", "tool", "memory"].includes(input.secondary.object)
      ? {
          object: input.secondary.object as "prompt" | "skill" | "tool" | "memory",
          name: objectById(input.secondary.object).name,
          note: (input.secondary.note ?? "").trim(),
        }
      : undefined;

  return {
    badge,
    session: {
      id: (input.sessionId ?? "").trim() || "未记录",
      ...(typeof input.sessionTraceCount === "number"
        ? { traceCount: input.sessionTraceCount }
        : {}),
    },
    trace: {
      id: input.traceId,
      startTime: input.traceStartTime ?? "",
      platform: input.platform ?? "",
      inputSummary: (input.inputSummary ?? "").trim(),
      outputSummary: (input.outputSummary ?? "").trim(),
      stepCount: input.stepCount ?? 0,
      toolOrder: input.toolOrder ?? [],
    },
    locate: {
      stepLabel: input.locationLabel ?? "未定位步骤",
      modelLabel: input.modelLabel ?? "未记录",
    },
    issueBrief: settlement.issueBrief,
    reviewMode,
    path: markedPath,
    outcome,
    ...(secondary ? { secondary } : {}),
  };
}

export function formatSettleExport(record: DeskSettleRecord): string {
  const lines = [
    "# 排查记录",
    record.badge,
    "",
    "## 关键信息",
    `问题与预期：${record.issueBrief || "未填写"}`,
    `核对方式：${record.reviewMode === "llm" ? "LLM 辅助" : "人工"}`,
    record.outcome.kind === "candidate"
      ? `结案：${record.outcome.name}${record.outcome.purpose ? ` · ${record.outcome.purpose}` : ""}`
      : record.outcome.kind === "pending"
        ? `结案：待补材料${record.outcome.missing ? ` · ${record.outcome.missing}` : ""}`
        : "结案：未结案",
    record.secondary
      ? `次优化：${record.secondary.name} —— ${record.secondary.note || "未留依据"}（主因仍是模型，此为动手改模型前可先试的低成本改动）`
      : "",
    "",
    "## 定位",
    `Session ${record.session.id}${
      record.session.traceCount != null
        ? ` · ${record.session.traceCount} 条 Trace`
        : ""
    }`,
    `Trace ${record.trace.id}`,
    record.trace.startTime ? `开始：${record.trace.startTime}` : "",
    record.trace.platform ? `来源：${record.trace.platform}` : "",
    `步骤：共 ${record.trace.stepCount} 步 · 从 ${record.locate.stepLabel} 起查 · 模型 ${record.locate.modelLabel}`,
    record.trace.toolOrder.length
      ? `工具顺序：${record.trace.toolOrder.join(" → ")}`
      : "工具顺序：无",
    record.trace.inputSummary ? `输入：${record.trace.inputSummary}` : "",
    record.trace.outputSummary ? `输出：${record.trace.outputSummary}` : "",
    "",
    "## 决策路径",
    ...record.path.map((item, index) => {
      const assist =
        item.llmAssisted && !item.note
          ? " · LLM 辅助（未留理由）"
          : item.llmAssisted
            ? " · LLM 辅助"
            : "";
      const note = item.note ? ` · 依据：${item.note}` : "";
      const marks = [
        ...(item.source ? ["★源头"] : []),
        ...(item.landing ? ["⇒ 待优化对象"] : []),
      ].join(" ");
      const mark = marks ? ` ${marks}` : "";
      return `${index + 1}. ${item.title} → ${item.answerLabel}${mark}${assist}${note}`;
    }),
    record.outcome.summary ? `收敛：${record.outcome.summary}` : "",
  ];
  return lines.filter((line, index, all) => !(line === "" && all[index - 1] === "")).join("\n");
}
