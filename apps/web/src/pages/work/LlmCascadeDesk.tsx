import {useAssistRuntime} from "../../api/assistSettings";
import { AssistSourceLocation } from "../../components/AssistSourceLocation";
import { locateCitationSource } from "../../domain/assist-source-location";
import { fixRouteForCandidate } from "../../domain/fix-route";
import type { SourceEntry } from "@agent-optimize/shared/assist-sources.mjs";
import { AssistReferences } from "../../components/AssistReferences";
import { useCitationArchive } from "../../components/useCitationArchive";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronDown, Sparkles, StopCircle } from "lucide-react";
import {
  DEFAULT_ASSEMBLY_CRITERIA_TEXT,
  summarizeAssemblyMaterials,
} from '@agent-optimize/shared/assist-assembly.mjs';
import {
  DEFAULT_DECISION_CRITERIA_TEXT,
  summarizeDecisionMaterials,
} from '@agent-optimize/shared/assist-decision.mjs';
import {
  DEFAULT_HARNESS_SPACE_CRITERIA_TEXT,
  summarizeHarnessSpaceMaterials,
} from '@agent-optimize/shared/assist-harness-space.mjs';
import {
  DEFAULT_EXECUTION_CRITERIA_TEXT,
  summarizeExecutionMaterials,
} from '@agent-optimize/shared/assist-execution.mjs';
import {
  DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
  summarizeEnvironmentMaterials,
} from '@agent-optimize/shared/assist-environment.mjs';
import {
  DEFAULT_GATE_CRITERIA_TEXT,
  summarizeGateMaterials,
} from '@agent-optimize/shared/assist-gate.mjs';
import {
  DEFAULT_HISTORY_CRITERIA_TEXT,
  summarizeHistoryMaterials,
  summarizeRetrievalSide,
} from '@agent-optimize/shared/assist-history.mjs';
import {
  DEFAULT_HISTORY_ACTION_CRITERIA_TEXT,
  summarizeHistoryActionMaterials,
} from "@agent-optimize/shared/assist-history-action.mjs";
import {
  DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT,
  summarizeToolRuntimeMaterials,
} from "@agent-optimize/shared/assist-tool-runtime.mjs";
import {
  DEFAULT_SELECTION_CRITERIA_TEXT,
  summarizeSelectionMaterials,
} from '@agent-optimize/shared/assist-selection.mjs';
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
  type CascadeRun,
  type CascadeStepDetail,
  type CascadeStepRecord,
} from "../../domain/cascade-run";
import {
  readAssistStepBundle,
  resolveAssistStepKey,
  writeAssistCascadeResult,
} from "../../domain/assist-result-storage";
import {
  deskAssemblyStructure,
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
  type DeskEvidenceItem,
  type DeskExecutionBreakdown,
  type DeskHistoryBreakdown,
  type DeskHistoryActionBreakdown,
  type DeskToolRuntimeBreakdown,
  type DeskInputBreakdown,
  type DeskSelectionBreakdown,
  type DeskDecisionBreakdown,
  type DeskStepOutput,
} from "../../domain/decision-desk";
import { practiceState, stepToolEvidence, stepsFor } from "../../domain/practice";
import { normalizeAssistPreviewText } from "@agent-optimize/shared/assist-preview-text.mjs";
import { contentText, recordText, type RealTrace } from "../../api/realData";
import {
  fetchAssistStatus,
  judgeAssemblyInput,
  judgeDecisionInput,
  judgeEnvironmentInput,
  judgeExecutionInput,
  judgeGateInput,
  judgeHarnessSpaceInput,
  judgeHistoryActionInput,
  judgeHistoryInput,
  judgeSelectionInput,
  judgeToolRuntimeInput,
  type AssistStatus,
} from "../../api/assistLocate";
import { Button, Modal } from "../../components/ui";
import { DecisionDiagram } from "../learn/DecisionExplorer";
import { SettleRecordModal } from "./SettleRecordModal";

const decisionLabels: Record<string, string> = {
  yes: "是",
  no: "否",
  unknown: "证据不足",
  na: "不适用",
};

const checkLabelsByNode: Record<string, Record<string, string>> = {
  D1: { complete: "齐全", precise: "精准", consistent: "一致" },
  H1: { relevance: "相关", retrieval: "取回", boundary: "边界" },
  H1A: { initiation: "发起", evidence: "旁证", boundary: "边界" },
  H2: { complete: "齐全", accurate: "准确", structure: "结构" },
  H3: { intent: "意图", catalog: "目录", boundary: "边界" },
  H4: { contract: "约定", execution: "执行", usability: "可用" },
  H4E: { runtime: "运行", failure: "失败", boundary: "边界" },
  D2: { decision: "判断", selection: "选用", boundary: "边界" },
  E1: { condition: "条件", observation: "观测", boundary: "边界" },
};

const partLabels: Record<string, string> = {
  taskFeedback: "任务与反馈",
  rules: "系统提示词",
  historyRelated: "历史相关",
  tools: "Skill 与工具说明",
  issueBrief: "问题与预期",
  history: "会话历史",
  knowledge: "记忆与外部知识",
  taskState: "任务状态",
  selection: "本步选用",
  decision: "本步决策",
  execution: "工具执行",
  catalog: "工具说明",
  environment: "环境",
  spec: "装配规范",
  structure: "装配结构",
};

type DetailEvidence = { part: string; ref: string; point: string };
type DetailCheck = { key: string; label: string; ok: boolean | null; note: string };
type DetailMaterialItem = {
  key: string;
  label: string;
  text: string;
  empty?: boolean;
  meta?: string;
};
type DetailMaterialBlock = {
  id: string;
  label: string;
  items: DetailMaterialItem[];
};

function asEvidenceList(parsed: unknown): DetailEvidence[] {
  if (!parsed || typeof parsed !== "object") return [];
  const list = (parsed as { evidence?: unknown }).evidence;
  if (!Array.isArray(list)) return [];
  return list
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const row = item as { part?: unknown; ref?: unknown; point?: unknown };
      const point = String(row.point ?? "").trim();
      if (!point) return null;
      return {
        part: String(row.part ?? "").trim(),
        ref: String(row.ref ?? "").trim(),
        point,
      };
    })
    .filter((item): item is DetailEvidence => !!item);
}

function asCheckList(nodeId: string, parsed: unknown): DetailCheck[] {
  if (!parsed || typeof parsed !== "object") return [];
  const checks = (parsed as { checks?: unknown }).checks;
  if (!checks || typeof checks !== "object") return [];
  const labels = checkLabelsByNode[nodeId] || {};
  return Object.entries(checks as Record<string, { ok?: unknown; note?: unknown }>).map(
    ([key, value]) => ({
      key,
      label: labels[key] || key,
      ok: value?.ok === true ? true : value?.ok === false ? false : null,
      note: String(value?.note ?? "").trim(),
    }),
  );
}

function evidenceItemToMaterial(item: DeskEvidenceItem, fallbackLabel: string): DetailMaterialItem {
  return {
    key: item.key,
    label: item.label || fallbackLabel,
    text: item.text || "",
    empty: !!item.empty,
    meta: item.kind === "skill" ? "Skill" : item.kind === "tool" ? "工具" : undefined,
  };
}

function stepBackgroundBlock(
  inputBreakdown: DeskInputBreakdown,
  stepOutput: DeskStepOutput,
): DetailMaterialBlock {
  const background = summarizeStepBackground({ inputBreakdown, stepOutput });
  const items: DetailMaterialItem[] = [];
  if (background.task?.text) {
    items.push({
      key: "stepBackground:task",
      label: "本轮任务",
      text: background.task.text,
    });
  } else {
    items.push({
      key: "stepBackground:task",
      label: "本轮任务",
      text: "（无）",
      empty: true,
    });
  }
  if (!background.stepOutput.empty) {
    if (background.stepOutput.text) {
      items.push({
        key: "stepBackground:reply",
        label: "本步发言",
        text: background.stepOutput.text,
      });
    }
    for (const [index, decision] of background.stepOutput.decisions.entries()) {
      items.push({
        key: `stepBackground:call:${index}`,
        label: `本步调用 · ${decision.name}`,
        text: decision.argsText || "（无入参）",
      });
    }
  } else {
    items.push({
      key: "stepBackground:output",
      label: "本步输出",
      text: "（无）",
      empty: true,
    });
  }
  return { id: "stepBackground", label: "本步背景", items };
}

function buildNodeMaterials(input: {
  nodeId: string;
  brief: string;
  inputBreakdown: DeskInputBreakdown;
  historyBreakdown: DeskHistoryBreakdown;
  historyActionBreakdown: DeskHistoryActionBreakdown;
  selectionBreakdown: DeskSelectionBreakdown;
  decisionBreakdown: DeskDecisionBreakdown;
  executionBreakdown: DeskExecutionBreakdown;
  toolRuntimeBreakdown: DeskToolRuntimeBreakdown;
  stepOutput: DeskStepOutput;
  environment: { id: string; name: string; text: string }[];
}): DetailMaterialBlock[] {
  const issue: DetailMaterialBlock = {
    id: "issueBrief",
    label: "问题与预期",
    items: [
      {
        key: "issueBrief",
        label: "问题与预期",
        text: input.brief.trim() || "（未填写）",
        empty: !input.brief.trim(),
      },
    ],
  };

  if (input.nodeId === "D1" || input.nodeId === "H2") {
    const structure =
      input.nodeId === "H2" ? deskAssemblyStructure(input.inputBreakdown) : null;
    const taskItems: DetailMaterialItem[] = [];
    if (input.inputBreakdown.task) {
      taskItems.push(evidenceItemToMaterial(input.inputBreakdown.task, "本轮任务"));
    } else {
      taskItems.push({ key: "task:empty", label: "本轮任务", text: "（无）", empty: true });
    }
    if (!input.stepOutput.empty) {
      taskItems.push({
        key: "current:reply",
        label: "本步发言",
        text: input.stepOutput.text || "（无发言）",
        empty: !input.stepOutput.text,
      });
      for (const [index, decision] of input.stepOutput.decisions.entries()) {
        taskItems.push({
          key: `current:call:${index}`,
          label: `本步调用 · ${decision.name || "未命名"}`,
          text: decision.argsText || "（无入参）",
        });
      }
    }
    for (const step of input.inputBreakdown.priorSteps) {
      for (const entry of step.entries) {
        taskItems.push({
          ...evidenceItemToMaterial(entry, step.title),
          label: `${step.title} · ${entry.label}`,
        });
      }
    }
    const blocks: DetailMaterialBlock[] = [issue];
    if (structure) {
      blocks.push({
        id: "structure",
        label: "装配结构",
        items: [
          {
            key: "assembly:summary",
            label: structure.summary,
            text: structure.slots
              .map((slot) => `${slot.short}（${slot.filled ? "有" : "无"}）`)
              .join(" → "),
          },
        ],
      });
    }
    blocks.push(
      { id: "taskFeedback", label: "任务与反馈", items: taskItems },
      {
        id: "rules",
        label: "系统提示词",
        items: input.inputBreakdown.rules.map((item) =>
          evidenceItemToMaterial(item, "系统提示词"),
        ),
      },
      {
        id: "historyRelated",
        label: "历史相关",
        items: input.inputBreakdown.earlierTurns.length
          ? input.inputBreakdown.earlierTurns.flatMap((turn) =>
              turn.entries.map((entry) => ({
                ...evidenceItemToMaterial(entry, turn.title),
                label: `${turn.title} · ${entry.label}`,
              })),
            )
          : [{ key: "historyRelated:empty", label: "历史相关", text: "（无）", empty: true }],
      },
      {
        id: "tools",
        label: "Skill 与工具说明",
        items: input.inputBreakdown.tools.map((item) =>
          evidenceItemToMaterial(item, "Skill 与工具说明"),
        ),
      },
    );
    return blocks;
  }

  if (input.nodeId === "H1") {
    return [
      issue,
      stepBackgroundBlock(input.inputBreakdown, input.stepOutput),
      {
        id: "history",
        label: "会话历史",
        items: input.historyBreakdown.history.map((item) =>
          evidenceItemToMaterial(item, "会话历史"),
        ),
      },
      {
        id: "knowledge",
        label: "记忆与外部知识",
        items: input.historyBreakdown.knowledge.map((item) =>
          evidenceItemToMaterial(item, "记忆与外部知识"),
        ),
      },
      {
        id: "taskState",
        label: "任务状态",
        items: input.historyBreakdown.taskState.map((item) =>
          evidenceItemToMaterial(item, "任务状态"),
        ),
      },
    ];
  }

  if (input.nodeId === "H1A") {
    const callItems: DetailMaterialItem[] = [
      {
        key: "historyAction:summary",
        label: "取回动作概览",
        text: input.historyActionBreakdown.summary,
      },
      {
        key: "historyAction:empty",
        label: "历史三块仍空",
        text: input.historyActionBreakdown.historyEmpty ? "是（旁证）" : "否",
      },
    ];
    for (const [index, call] of input.historyActionBreakdown.calls.entries()) {
      callItems.push({
        key: `${call.key}:call`,
        label: `调用 ${index + 1} · ${call.name}`,
        text: call.argsText || "（无入参）",
        meta: call.retrievalLike ? "像取回" : undefined,
      });
      if (call.result) {
        callItems.push({
          key: `${call.key}:result`,
          label: `返回 · ${call.name}`,
          text: call.result.text || "（空）",
          empty: call.result.empty,
        });
      }
    }
    return [
      issue,
      stepBackgroundBlock(input.inputBreakdown, input.stepOutput),
      { id: "historyAction", label: "取回动作", items: callItems },
    ];
  }

  if (input.nodeId === "H3") {
    const selectionItems: DetailMaterialItem[] = [
      {
        key: "selection:scene",
        label: "选用场景",
        text: input.selectionBreakdown.scene || "（无）",
      },
    ];
    for (const [index, call] of input.selectionBreakdown.calls.entries()) {
      selectionItems.push({
        key: call.key || `call:${index}`,
        label: `调用 ${index + 1} · ${call.name || "未命名"}`,
        text: call.argsText || "（无入参）",
      });
    }
    const catalogLabel = "技能目录与点名工具";
    return [
      issue,
      stepBackgroundBlock(input.inputBreakdown, input.stepOutput),
      {
        id: "selection",
        label: "Skill 选用",
        items: selectionItems,
      },
      {
        id: "tools",
        label: catalogLabel,
        items: input.selectionBreakdown.tools.map((item) =>
          evidenceItemToMaterial(item, catalogLabel),
        ),
      },
    ];
  }

  if (input.nodeId === "D2") {
    const decisionItems: DetailMaterialItem[] = input.decisionBreakdown.reply.map((item) =>
      evidenceItemToMaterial(item, "发言"),
    );
    for (const [index, call] of input.decisionBreakdown.calls.entries()) {
      decisionItems.push({
        key: `${call.key}:args`,
        label: `调用 ${index + 1} · ${call.name}`,
        text: call.argsText || "（无入参）",
      });
      if (call.catalog) {
        decisionItems.push({
          ...evidenceItemToMaterial(call.catalog, "工具说明"),
          key: `${call.key}:catalog`,
          label: `说明 · ${call.name}`,
        });
      }
      if (call.result) {
        decisionItems.push({
          ...evidenceItemToMaterial(call.result, "返回"),
          key: `${call.key}:result`,
          label: `返回 · ${call.name}`,
        });
      }
    }
    return [
      issue,
      stepBackgroundBlock(input.inputBreakdown, input.stepOutput),
      { id: "decision", label: "本步决策", items: decisionItems },
      {
        id: "tools",
        label: "工具目录",
        items: input.decisionBreakdown.tools.map((item) =>
          evidenceItemToMaterial(item, "工具目录"),
        ),
      },
    ];
  }

  if (input.nodeId === "H4E") {
    const items: DetailMaterialItem[] = [
      {
        key: "toolRuntime:prior",
        label: "工具侧判定理由",
        text: input.toolRuntimeBreakdown.priorReason || "（无）",
        empty: !input.toolRuntimeBreakdown.priorReason,
      },
      {
        key: "toolRuntime:summary",
        label: "失败线索概览",
        text: input.toolRuntimeBreakdown.summary,
      },
    ];
    for (const [index, call] of input.toolRuntimeBreakdown.calls.entries()) {
      items.push({
        key: `${call.key}:failure`,
        label: `配对失败 ${index + 1} · ${call.name}`,
        text: call.result?.text || "（未见返回）",
        empty: !call.result || call.result.empty,
      });
    }
    for (const [index, clue] of input.toolRuntimeBreakdown.environmentClues.entries()) {
      items.push({
        key: clue.id || `clue:${index}`,
        label: clue.name,
        text: clue.text,
      });
    }
    return [
      issue,
      stepBackgroundBlock(input.inputBreakdown, input.stepOutput),
      { id: "toolRuntime", label: "本次失败线索", items },
    ];
  }

  if (input.nodeId === "H4") {
    const items: DetailMaterialItem[] = [
      {
        key: "execution:summary",
        label: "执行概览",
        text: input.executionBreakdown.summary || "（无）",
      },
    ];
    for (const [index, call] of input.executionBreakdown.calls.entries()) {
      items.push({
        key: `${call.key}:args`,
        label: `调用 ${index + 1} · ${call.name} · 入参`,
        text: call.argsText || "（无入参）",
      });
      if (call.catalog) {
        items.push({
          ...evidenceItemToMaterial(call.catalog, "工具说明"),
          key: `${call.key}:catalog`,
          label: `调用 ${index + 1} · 说明`,
        });
      }
      items.push({
        key: `${call.key}:result`,
        label: `调用 ${index + 1} · 返回`,
        text: call.result?.text || "（未见返回）",
        empty: !call.result || call.result.empty,
        meta: call.status === "returned" ? "有返回" : call.status === "empty" ? "返回空" : "未见返回",
      });
    }
    for (const [index, item] of input.executionBreakdown.orphanResults.entries()) {
      items.push({
        ...evidenceItemToMaterial(item, "未配对返回"),
        key: item.key || `orphan:${index}`,
        label: `未配对返回 · ${item.label || index + 1}`,
      });
    }
    return [
      issue,
      stepBackgroundBlock(input.inputBreakdown, input.stepOutput),
      { id: "execution", label: "工具执行", items },
    ];
  }

  if (input.nodeId === "E1") {
    return [
      issue,
      stepBackgroundBlock(input.inputBreakdown, input.stepOutput),
      {
        id: "environment",
        label: "间接运行线索",
        items: input.environment.length
          ? input.environment.map((item, index) => ({
              key: item.id || `env:${index}`,
              label: item.name || `线索 ${index + 1}`,
              text: item.text || "（无）",
              empty: !item.text,
            }))
          : [
              {
                key: "environment:empty",
                label: "间接运行线索",
                text: "无专用环境监测，本步也未见间接线索；不得默认环境正常。",
                empty: true,
              },
            ],
      },
    ];
  }

  return [issue];
}

type CascadeDetailTab = "evidence" | "input" | "output";

function CascadeStepDetailView({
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

type NodeVerdict = {
  decision: Answer;
  reason: string;
  askUser?: string | null;
  selectionFault?: "" | "skill" | "tool";
  detail: CascadeStepDetail;
};

type Props = {
  trace: RealTrace;
  inv: Investigation;
  update: (patch: Partial<Investigation>) => void;
  notify: (message: string) => void;
  /** 「开始进行 debug」：新标签跳转聊天页调试环境（ucopilot-ui?debug） */
  onOpenDebug?: () => void;
};

function asAnswer(value: unknown): Answer {
  return value === "yes" || value === "no" || value === "unknown" || value === "na"
    ? value
    : "unknown";
}

async function stubNodeVerdict(nodeId: string): Promise<NodeVerdict> {
  const reason = `「${decisionQuestionShortLabel(nodeId)}」暂无专用 AI辅助核对，级联按「是」继续。`;
  const parsed = {
    source: "stub",
    nodeId,
    decision: "yes",
    reason,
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
  const cascadeHydratedKey = useRef(`${trace.id}::${assistStepKey}::${entry}`);

  function persistCascade(next: CascadeRun) {
    writeAssistCascadeResult({
      traceId: trace.id,
      stepKey: assistStepKey,
      cascade: next,
      syncNodes: true,
    });
  }

  function commitRun(next: CascadeRun) {
    setRun(next);
    if (next.status !== "idle") persistCascade(next);
  }

  useEffect(() => {
    const hydrateKey = `${trace.id}::${assistStepKey}::${entry}`;
    if (cascadeHydratedKey.current === hydrateKey) return;
    cascadeHydratedKey.current = hydrateKey;
    const saved = readAssistStepBundle(trace.id, assistStepKey);
    if (saved?.cascade && saved.cascade.entry === entry) {
      setRun(saved.cascade);
      return;
    }
    setRun(createCascadeRun({ entry, continueAfterFinding: false }));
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

    if (nodeId === "D1") {
      const materials = summarizeGateMaterials(inputBreakdown, {
        stepOutput,
        stepResults: evidenceSource.tools,
      });
      const response = await judgeGateInput({
        ...common,
        criteriaText: DEFAULT_GATE_CRITERIA_TEXT,
        materials,
      });
      if (!response.ok) throw new Error(response.error);
      return {
        decision: asAnswer(response.result.decision ?? response.result.gate),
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

    if (nodeId === "H1") {
      const materials = withStepBackground(
        {
          ...summarizeHistoryMaterials(historyBreakdown),
          retrievalSide: summarizeRetrievalSide(historyActionBreakdown),
        },
        summarizeStepBackground({ inputBreakdown, stepOutput }),
      );
      const response = await judgeHistoryInput({
        ...common,
        criteriaText: DEFAULT_HISTORY_CRITERIA_TEXT,
        materials,
      });
      if (!response.ok) throw new Error(response.error);
      return {
        decision: asAnswer(response.result.decision),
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

    if (nodeId === "H1A") {
      const actionInput = {
        calls: historyActionBreakdown.calls.map((call) => ({
          name: call.name,
          argsText: call.argsText,
          resultText: call.result?.text,
          status: call.status,
        })),
        results: historyActionBreakdown.results.map((item) => ({
          label: item.label,
          text: item.text,
          empty: item.empty,
        })),
        historyEmpty: historyActionBreakdown.historyEmpty,
      };
      const materials = withStepBackground(
        summarizeHistoryActionMaterials(actionInput),
        summarizeStepBackground({ inputBreakdown, stepOutput }),
      );
      const response = await judgeHistoryActionInput({
        ...common,
        criteriaText: DEFAULT_HISTORY_ACTION_CRITERIA_TEXT,
        materials,
        historyActionBreakdown: actionInput,
      });
      if (!response.ok) throw new Error(response.error);
      return {
        decision: asAnswer(response.result.decision),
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

    if (nodeId === "H2") {
      const materials = withStepBackground(
        summarizeAssemblyMaterials(inputBreakdown, {
          structure: deskAssemblyStructure(inputBreakdown),
        }),
        summarizeStepBackground({ inputBreakdown, stepOutput }),
      );
      const response = await judgeAssemblyInput({
        ...common,
        criteriaText: DEFAULT_ASSEMBLY_CRITERIA_TEXT,
        materials,
      });
      if (!response.ok) throw new Error(response.error);
      return {
        decision: asAnswer(response.result.decision ?? response.result.assembly),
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

    if (nodeId === "H3") {
      const materials = withStepBackground(
        summarizeSelectionMaterials(skillSelectionBreakdown),
        summarizeStepBackground({ inputBreakdown, stepOutput }),
      );
      const response = await judgeSelectionInput({
        ...common,
        criteriaText: DEFAULT_SELECTION_CRITERIA_TEXT,
        materials,
      });
      if (!response.ok) throw new Error(response.error);
      return {
        decision: asAnswer(response.result.decision),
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

    if (nodeId === "D2") {
      const materials = withStepBackground(
        summarizeDecisionMaterials(decisionBreakdown),
        summarizeStepBackground({ inputBreakdown, stepOutput }),
      );
      const response = await judgeDecisionInput({
        ...common,
        criteriaText: DEFAULT_DECISION_CRITERIA_TEXT,
        materials,
      });
      if (!response.ok) throw new Error(response.error);
      return {
        decision: asAnswer(response.result.decision),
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

    if (nodeId === "H4") {
      const materials = withStepBackground(
        summarizeExecutionMaterials(executionBreakdown),
        summarizeStepBackground({ inputBreakdown, stepOutput }),
      );
      const response = await judgeExecutionInput({
        ...common,
        criteriaText: DEFAULT_EXECUTION_CRITERIA_TEXT,
        materials,
      });
      if (!response.ok) throw new Error(response.error);
      return {
        decision: asAnswer(response.result.decision),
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

    if (nodeId === "H4E") {
      const runtimeInput = {
        priorReason: toolRuntimeBreakdown.priorReason,
        calls: toolRuntimeBreakdown.calls.map((call) => ({
          name: call.name,
          argsText: call.argsText,
          resultText: call.result?.text,
          status: call.status,
        })),
        environmentClues: toolRuntimeBreakdown.environmentClues.map((clue) => ({
          label: clue.name,
          text: clue.text,
        })),
      };
      const materials = withStepBackground(
        summarizeToolRuntimeMaterials(runtimeInput),
        summarizeStepBackground({ inputBreakdown, stepOutput }),
      );
      const response = await judgeToolRuntimeInput({
        ...common,
        criteriaText: DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT,
        materials,
        toolRuntimeBreakdown: runtimeInput,
      });
      if (!response.ok) throw new Error(response.error);
      return {
        decision: asAnswer(response.result.decision),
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

    if (nodeId === "E1") {
      const materials = withStepBackground(
        summarizeEnvironmentMaterials(evidenceSource.environment),
        summarizeStepBackground({ inputBreakdown, stepOutput }),
      );
      const response = await judgeEnvironmentInput({
        ...common,
        criteriaText: DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
        materials,
      });
      if (!response.ok) throw new Error(response.error);
      return {
        decision: asAnswer(response.result.decision),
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

    return stubNodeVerdict(nodeId);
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

    while (!stopRef.current) {
      const work = cascadeActiveWork(current);
      if (!work) {
        current = { ...current, status: current.findings.length ? "done" : "done" };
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
        const next = { ...prev, status: "stopped" as const };
        persistCascade(next);
        return next;
      });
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
  // 主对象可在调试台修复（prompt/skill/tool）才给「开始进行 debug」；模型/记忆/环境/架构不给死入口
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
        <div className="pt-cascade-map" aria-label="排查路线图">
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
                      <p>{source.reason}</p>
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
                <span className="pt-cascade-record-hint">
                  已生成排查记录 · 本 Trace 保留最新一次
                </span>
                <Button onClick={() => setSettleOpen(true)}>查看排查记录</Button>
                {debugFixable && onOpenDebug ? (
                  <Button onClick={onOpenDebug}>开始进行 debug</Button>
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
        candidateId={recordReady && primaryFinding ? primaryFinding.objectId : null}
        onReview={() => {
          update({ stage: 4 });
          setSettleOpen(false);
          notify("排查记录已确认");
        }}
      />
    </section>
  );
}
