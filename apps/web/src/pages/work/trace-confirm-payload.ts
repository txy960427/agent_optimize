// 时间线页确认落库载荷：开始核对自动路径与确认卡确认两条路共用的构造纯函数。
// 自 TraceTimeline.tsx 两处重复载荷收敛（等级 4 · 阶段 3 步骤 3.2A）；
// 行为以 scripts/data/trace-confirm-payload-golden.json 金样钉死（三条路逐字段复放）。
// 位置项与选中模型只取载荷用到的字段（TraceConfirmItem / { id }），便于金样直接复放。
import type {
  Investigation,
  Observation,
  PracticeState,
  StepCheck,
  TimelineState,
} from "../../domain/data";
import { resetDecisions } from "../../domain/practice";
import { normalizeLocateIssue } from "@agent-optimize/shared/assist-locate-step.mjs";
import type { WorkspacePosition } from "@agent-optimize/shared/trace-workspace.mjs";

/** 构造入参里的位置项只取载荷用到的四个字段。 */
export type TraceConfirmItem = Pick<WorkspacePosition, "key" | "kind" | "ids"> & {
  index?: number;
};
export type TraceConfirmPayloadInput = {
  inv: Investigation;
  practice: PracticeState;
  timeline: TimelineState;
  item: TraceConfirmItem;
  /** 位置项的界面标签（定位标签与重置原因都用它）。 */
  itemLabel: string;
  /** 问题与预期（已规范化）。 */
  brief: string;
  /** 确认卡备注原文；为空时依次退到辅助定位理由、简述。 */
  note: string;
  /** 选中的模型调用；不选则按无模型入口落库。 */
  chosen?: Pick<Observation, "id">;
  /** 进决策台后的核对方式（人工 / 自动打开已有 LLM 辅助）。 */
  mode: "manual" | "llm";
  assistPickKey: string;
  assistPickReason: string;
  /** 来源版本与指纹（防串档）。 */
  sourceVersion: string;
  sourceFingerprint: string;
  /** 开始核对自动路径随载荷一并落库的确认卡；确认卡路径不传（此前已落库）。 */
  stepCheck?: StepCheck;
};

export function buildConfirmPayload({
  inv,
  practice,
  timeline,
  item,
  itemLabel,
  brief,
  note,
  chosen,
  mode,
  assistPickKey,
  assistPickReason,
  sourceVersion,
  sourceFingerprint,
  stepCheck,
}: TraceConfirmPayloadInput): Partial<Investigation> {
  const entry = chosen ? "D1" : "H4";
  const stepNote =
    normalizeLocateIssue(note) ||
    (assistPickKey === item.key ? normalizeLocateIssue(assistPickReason) : "") ||
    brief;
  return {
    ...resetDecisions(inv, "确认" + itemLabel),
    stage: entry === "H4" ? 3 : 2,
    loop: item.index || 1,
    phase: item.kind === "boundary" ? (item.key === "input" ? 1 : 6) : 3,
    location: { key: item.key, label: itemLabel, entry },
    modelObservationId: chosen?.id,
    observationId: chosen?.id ?? item.ids[0],
    expected: brief,
    symptom: stepNote,
    issueBrief: brief,
    mappingConfirmed: true,
    reviewRequired: false,
    sourceVersion,
    sourceFingerprint,
    gateAnswer: undefined,
    selectionFault: {},
    practice: {
      ...practice,
      reviewMode: mode,
      ...(stepCheck
        ? { stepChecks: { ...practice.stepChecks, [item.key]: stepCheck } }
        : {}),
      timeline: {
        ...timeline,
        selected: item.key,
        checking: undefined,
        checkingScope: undefined,
      },
      rootSubmitted: entry === "H4",
      drafts: {},
      draftNotes: {},
      criteriaDraft: undefined,
      criteriaNotes: undefined,
      gateDraft: undefined,
      gateNote: "",
      selectionFaultDrafts: {},
    },
  };
}
