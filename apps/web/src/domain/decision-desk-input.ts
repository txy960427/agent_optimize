// 决策桌面 · 输入侧：模型输入 / Prompt 装配 / 历史 / 步输出的材料拆解（依赖读取层）。
import { contentText } from "../api/realData";
import {
  EMPTY_GROUP,
  EMPTY_INPUT,
  type DeskEvidenceItem,
  type ReadMessage,
  asRecord,
  toolSpec,
  readMessages,
  callDetails,
  tryParseJson,
} from "./decision-desk-evidence";

export const EMPTY_ASSEMBLY_SPEC =
  "暂无装配规范文档：本记录未提供必选块/推荐顺序，结构与准确项易证据不足。";
export const EMPTY_TASK_STATE = "输入中未见单独的任务状态摘要；旁路状态字段本期未接入。";

/**
 * 节点 A 左侧呈现（问题与预期在右栏）：
 * 本轮任务 + 本轮前序步骤 | 系统提示词 | 更早轮次 | Skill/工具说明
 */
export const inputMaterialParts: [string, string][] = [
  ["taskFeedback", "任务与反馈"],
  ["rules", "系统提示词"],
  ["historyRelated", "历史相关"],
  ["tools", "Skill 与工具说明"],
];

/**
 * H2 Prompt 装配：与 D1 同四块口径，按装配阅读顺序排列。
 * 有/无来自 deskInputBreakdown；箭头顺序为产品固定口径（不强行还原各家打包序）。
 */
export const assemblyMaterialParts: [string, string][] = [
  ["rules", "系统提示词"],
  ["historyRelated", "历史相关"],
  ["taskFeedback", "任务与反馈"],
  ["tools", "Skill 与工具说明"],
];

const ASSEMBLY_BOUNDARY =
  "装配≠源文写差：工具/Skill 源文误导但已按规范原样装入时，本节点记「是」。";

type DeskAssemblySlot = {
  id: string;
  label: string;
  short: string;
  filled: boolean;
};

export type DeskAssemblyStructure = {
  actualMessages?: { role: string; group: string; sourcePath: string; text: string }[];
  slots: DeskAssemblySlot[];
  summary: string;
  specPending: boolean;
  specText: string;
  boundary: string;
};

const assemblyShortLabels: Record<string, string> = {
  rules: "系统提示词",
  historyRelated: "历史相关",
  taskFeedback: "任务与反馈",
  tools: "Skill·工具",
};

function assemblySlotFilled(breakdown: DeskInputBreakdown, id: string): boolean {
  if (id === "taskFeedback") return !!(breakdown.task || breakdown.priorSteps.length);
  if (id === "rules") return breakdown.rules.some((item) => !item.empty);
  if (id === "historyRelated") return breakdown.earlierTurns.length > 0;
  if (id === "tools") return breakdown.tools.some((item) => !item.empty);
  return false;
}

export function deskAssemblyStructure(breakdown: DeskInputBreakdown): DeskAssemblyStructure {
  const slots = assemblyMaterialParts.map(([id, label]) => ({
    id,
    label,
    short: assemblyShortLabels[id] ?? label,
    filled: assemblySlotFilled(breakdown, id),
  }));
  return {
    slots,
    actualMessages: breakdown.actualMessages ?? [],
    summary: slots.map((slot) => slot.short).join(" → "),
    specPending: true,
    specText: EMPTY_ASSEMBLY_SPEC,
    boundary: ASSEMBLY_BOUNDARY,
  };
}

/**
 * H1 左侧呈现（问题与预期在右栏）：
 * 会话历史 | 记忆与外部知识 | 任务状态
 */
export const historyMaterialParts: [string, string][] = [
  ["history", "会话历史"],
  ["knowledge", "记忆与外部知识"],
  ["taskState", "任务状态"],
];

export type DeskHistoryBreakdown = {
  history: DeskEvidenceItem[];
  knowledge: DeskEvidenceItem[];
  taskState: DeskEvidenceItem[];
};

function isTaskStateMessage(message: { group: string; name: string; text: string }): boolean {
  return (
    message.group === "history" &&
    /状态|status|workspace|选中/i.test(`${message.name} ${message.text}`)
  );
}

function historyGroupItems(
  messages: ReturnType<typeof readMessages>,
  group: "history" | "knowledge",
  emptyLabel: string,
): DeskEvidenceItem[] {
  const found = messages.filter((message) => {
    if (message.group !== group || !message.text) return false;
    if (group === "history" && isTaskStateMessage(message)) return false;
    return true;
  });
  if (!found.length) {
    return [{ key: `${group}:empty`, label: emptyLabel, text: EMPTY_GROUP, empty: true }];
  }
  return found.map((message) => ({
    key: `${group}:${message.index}`,
    label: emptyLabel,
    text: message.text,
    empty: false,
    sourcePath: message.sourcePath,
  }));
}

/** 按「会话历史 / 记忆与外部知识 / 任务状态」切分，供 H1 Tab 使用。 */
export function deskHistoryBreakdown(
  input: unknown,
  inputPrefix = "input",
): DeskHistoryBreakdown {
  const messages = readMessages(input, inputPrefix);
  const stateish = messages.filter((message) => message.text && isTaskStateMessage(message));
  const taskState: DeskEvidenceItem[] = stateish.length
    ? stateish.map((message) => ({
        key: `taskState:${message.index}`,
        label: "任务状态",
        text: message.text,
        empty: false,
        sourcePath: message.sourcePath,
      }))
    : [
        {
          key: "taskState:empty",
          label: "任务状态",
          text: EMPTY_TASK_STATE,
          empty: true,
        },
      ];
  return {
    history: historyGroupItems(messages, "history", "会话历史"),
    knowledge: historyGroupItems(messages, "knowledge", "记忆与外部知识"),
    taskState,
  };
}

type DeskStepDecision = {
  name: string;
  args: unknown;
  argsText: string;
  id?: string;
};

export type DeskStepOutput = {
  decisions: DeskStepDecision[];
  text: string;
  empty: boolean;
};

type DeskPriorStep = {
  key: string;
  step: number;
  title: string;
  agentName: string;
  reply: DeskEvidenceItem | null;
  decisions: DeskStepDecision[];
  results: DeskEvidenceItem[];
  /** 扁平兼容：回复 + 结果 */
  entries: DeskEvidenceItem[];
};

type DeskEarlierTurn = {
  key: string;
  turn: number;
  title: string;
  entries: DeskEvidenceItem[];
};

export type DeskInputBreakdown = {
  actualMessages?: { role: string; group: string; sourcePath: string; text: string }[];
  task: DeskEvidenceItem | null;
  priorSteps: DeskPriorStep[];
  earlierTurns: DeskEarlierTurn[];
  rules: DeskEvidenceItem[];
  tools: DeskEvidenceItem[];
};

export function deskStepOutput(output: unknown): DeskStepOutput {
  const decisions = callDetails(output).map((call) => ({
    name: call.name,
    args: call.args,
    argsText: call.argsText,
    ...(call.id ? { id: call.id } : {}),
  }));
  const rows = readMessages(output, "output");
  const fromMessages = rows
    .map((row) => row.text)
    .filter(Boolean)
    .join("\n")
    .trim();
  let text = fromMessages || contentText(output).trim();
  const names = decisions.map((item) => item.name);
  if (text && names.length) {
    const joined = names.join("、");
    if (text === joined || names.includes(text)) text = "";
  }
  return { decisions, text, empty: !text && !decisions.length };
}

function isConversationMessage(message: ReadMessage): boolean {
  return message.group !== "rules" && message.group !== "tools";
}

function isAssistantLike(message: ReadMessage): boolean {
  return message.role === "assistant" || message.calls.length > 0;
}

function evidenceFromMessage(
  message: ReadMessage,
  part: string,
  label: string,
): DeskEvidenceItem {
  const json = tryParseJson(message.text);
  return {
    key: `${message.group}:${message.index}`,
    part,
    label,
    text: message.text,
    empty: false,
    sourcePath: message.sourcePath,
    ...(json !== undefined ? { format: "json" as const, data: json } : { format: "text" as const }),
  };
}

function earlierEntryLabel(message: ReadMessage): string {
  if (message.group === "knowledge") return message.name || "记忆与检索";
  if (message.role === "user") return "用户";
  if (isAssistantLike(message)) {
    return message.name ? `模型发言 · ${message.name}` : "模型发言";
  }
  if (tryParseJson(message.text) !== undefined) {
    return message.name ? `工具结果 · ${message.name}` : "工具结果";
  }
  return message.name ? `返回 · ${message.name}` : "返回";
}

function resultLabel(message: ReadMessage, toolName = ""): string {
  const name = message.name || toolName;
  if (tryParseJson(message.text) !== undefined) {
    return name ? `工具结果 · ${name}` : "工具结果";
  }
  return name ? `工具返回 · ${name}` : "工具返回";
}

function buildPriorStep(
  step: number,
  assistant: ReadMessage | undefined,
  tools: ReadMessage[],
): DeskPriorStep {
  const replyText = assistant?.text?.trim() || "";
  const reply =
    assistant && replyText && replyText !== assistant.calls.join("、")
      ? evidenceFromMessage(assistant, "taskFeedback", "模型发言")
      : null;
  const decisions =
    assistant?.decisions?.length
      ? assistant.decisions
      : tools
          .map((message) => message.name || "")
          .filter(Boolean)
          .map((name) => ({
            name,
            args: {},
            argsText: "入参未记在模型消息中",
          }));
  const results = tools.map((message, index) =>
    evidenceFromMessage(
      message,
      "taskFeedback",
      resultLabel(message, decisions[index]?.name || ""),
    ),
  );
  const entries = [...(reply ? [reply] : []), ...results];
  return {
    key: `prior:${step}`,
    step,
    title: (() => {
      const tool = decisions[0]?.name;
      return tool ? `（${step}） · ${tool}` : `（${step}）`;
    })(),
    agentName: assistant?.name || "未标注模型",
    reply,
    decisions,
    results,
    entries,
  };
}

/** 按「本轮任务 / 本轮前序步骤 / 更早轮次 / 系统 / 工具说明」切分本步 Generation.input。 */
export function deskInputBreakdown(input: unknown, inputPrefix = "input"): DeskInputBreakdown {
  const messages = readMessages(input, inputPrefix);
  const rules: DeskEvidenceItem[] = [];
  const tools: DeskEvidenceItem[] = [];
  for (const message of messages) {
    if (message.group === "rules" && message.text) {
      rules.push({
        key: `rules:${message.index}`,
        part: "rules",
        label: "系统提示词",
        text: message.text,
        empty: false,
        sourcePath: message.sourcePath,
        format: "text",
      });
    } else if (message.group === "tools" && (message.text || message.spec)) {
      if (message.spec) {
        tools.push({
          key: `tools:${message.index}`,
          part: "tools",
          kind: "tool",
          label: message.spec.name || "未命名工具",
          text: message.spec.description,
          empty: false,
          sourcePath: message.sourcePath,
          ...(message.spec.parameters.length ? { parameters: message.spec.parameters } : {}),
          schema: message.spec.schema,
        });
      } else {
        tools.push({
          key: `skill:${message.index}`,
          part: "tools",
          kind: "skill",
          label: "Skill 说明",
          text: message.text,
          empty: false,
          sourcePath: message.sourcePath,
          format: "text",
        });
      }
    }
  }

  const externalTools = asRecord(input)?.tools;
  if (Array.isArray(externalTools)) {
    externalTools.forEach((raw, index) => {
      const spec = toolSpec(raw);
      if (!spec || tools.some(item => item.kind === "tool" && item.label === spec.name)) return;
      tools.push({key:`external-tool:${index}`,part:"tools",kind:"tool",label:spec.name,text:spec.description,
        empty:false,sourcePath:`${inputPrefix}.tools[${index}]`,parameters:spec.parameters,schema:spec.schema});
    });
  }
  const conversational = messages.filter(isConversationMessage);
  let lastUserPos = -1;
  for (let i = conversational.length - 1; i >= 0; i -= 1) {
    if (conversational[i].role === "user") {
      lastUserPos = i;
      break;
    }
  }

  const task =
    lastUserPos >= 0
      ? evidenceFromMessage(conversational[lastUserPos], "taskFeedback", "本轮任务")
      : null;

  const priorRaw = lastUserPos >= 0 ? conversational.slice(lastUserPos + 1) : [];
  const priorSteps: DeskPriorStep[] = [];
  let bucket: { assistant?: ReadMessage; tools: ReadMessage[] } | null = null;
  const flush = () => {
    if (!bucket || (!bucket.assistant && !bucket.tools.length)) {
      bucket = null;
      return;
    }
    priorSteps.push(buildPriorStep(priorSteps.length + 1, bucket.assistant, bucket.tools));
    bucket = null;
  };
  for (const message of priorRaw) {
    if (isAssistantLike(message)) {
      flush();
      bucket = { assistant: message, tools: [] };
      continue;
    }
    if (!bucket) bucket = { tools: [] };
    bucket.tools.push(message);
  }
  flush();

  const earlierRaw = lastUserPos >= 0 ? conversational.slice(0, lastUserPos) : conversational;
  const earlierTurns: DeskEarlierTurn[] = [];
  let turnBucket: DeskEvidenceItem[] | null = null;
  const flushTurn = () => {
    if (!turnBucket?.length) {
      turnBucket = null;
      return;
    }
    const turn = earlierTurns.length + 1;
    earlierTurns.push({
      key: `earlier:${turn}`,
      turn,
      title: `更早轮次 ${turn}`,
      entries: turnBucket,
    });
    turnBucket = null;
  };
  for (const message of earlierRaw) {
    if (message.role === "user") {
      flushTurn();
      turnBucket = [evidenceFromMessage(message, "historyRelated", earlierEntryLabel(message))];
      continue;
    }
    if (!turnBucket) turnBucket = [];
    turnBucket.push(evidenceFromMessage(message, "historyRelated", earlierEntryLabel(message)));
  }
  flushTurn();

  const usedInRound = new Set(
    priorSteps.flatMap((step) => step.decisions.map((decision) => decision.name)).filter(Boolean),
  );
  for (const item of tools) {
    if (item.kind === "tool" && usedInRound.has(item.label)) item.usedInRound = true;
  }
  tools.sort((left, right) => Number(!!right.usedInRound) - Number(!!left.usedInRound));

  return {
    task,
    actualMessages: messages.map(({role, group, sourcePath, text}) => ({role, group, sourcePath, text})),
    priorSteps,
    earlierTurns,
    rules: rules.length
      ? rules
      : [{ key: "rules:empty", part: "rules", label: "系统提示词", text: EMPTY_INPUT, empty: true }],
    tools: tools.length
      ? tools
      : [
          {
            key: "tools:empty",
            part: "tools",
            label: "Skill 与工具说明",
            text: EMPTY_INPUT,
            empty: true,
          },
        ],
  };
}

