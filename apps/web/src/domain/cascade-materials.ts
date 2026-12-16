// 级联台材料构造：按节点把桌面拆解结果组装成 AI辅助核对 的材料块（纯函数，供级联台与详情视图复用）。
import {
  summarizeStepBackground,
} from "@agent-optimize/shared/assist-step-background.mjs";
import {
  deskAssemblyStructure,
  type DeskEvidenceItem,
  type DeskExecutionBreakdown,
  type DeskHistoryBreakdown,
  type DeskHistoryActionBreakdown,
  type DeskToolRuntimeBreakdown,
  type DeskInputBreakdown,
  type DeskSelectionBreakdown,
  type DeskDecisionBreakdown,
  type DeskStepOutput,
} from "./decision-desk";

export const decisionLabels: Record<string, string> = {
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

export const partLabels: Record<string, string> = {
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
export type DetailMaterialBlock = {
  id: string;
  label: string;
  items: DetailMaterialItem[];
};

export function asEvidenceList(parsed: unknown): DetailEvidence[] {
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

export function asCheckList(nodeId: string, parsed: unknown): DetailCheck[] {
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

export function buildNodeMaterials(input: {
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

