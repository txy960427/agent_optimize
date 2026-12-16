// 决策桌面 · 读取层：调用记录 / 消息 / 证据条目的原始读取与对比（纯函数；供输入侧 / 判断侧 / 聚合结案复用）。
import {
  contentText,
  contextGroup,
  contextGroups,
  messagesOf,
  roleOf,
} from "../api/realData";
import { promptSections } from '@agent-optimize/shared/step-reading.mjs';

export const EMPTY_GROUP = "这一类没有对应消息";
export const EMPTY_INPUT = "这次输入里没有。";
export const EMPTY_ENVIRONMENT =
  "当前记录里没有单独的环境或安全监测原文，本步也未见运行类报错线索；无报错迹象即视为环境侧通过。";
export const ENVIRONMENT_INDIRECT_NOTE =
  "运行类报错线索（权限、依赖、网络、超时、沙箱、资源、安全拦截）才是判否依据；部署标签仅作运行上下文。未见报错迹象即通过，无需专门监测原文佐证。";
export const ENVIRONMENT_ALERT_EMPTY =
  "本步未见 ERROR/WARNING；同 Trace 也未见其他异常观测。";
export const ENVIRONMENT_FAILURE_EMPTY =
  "本步工具返回中未见权限/超时/沙箱等环境类失败文案。";
export const ENVIRONMENT_TAG_EMPTY = "未见部署标签（environment / version）。";
export type DeskSource = {
  input: unknown;
  output: unknown;
  tools: DeskRecord[];
  environment: DeskRecord[];
  inputPrefix?: string;
  outputPrefix?: string;
  issueBrief?: string;
};

type DeskBlock = { heading: string; text: string };
type DeskParameter = { name: string; detail: string };
type DeskContrastLine = { label: string; text: string };
export type DeskContrast = {
  title: string;
  summary: string;
  lines: DeskContrastLine[];
  empty: boolean;
};

export type DeskEvidenceItem = {
  key: string;
  label: string;
  text: string;
  empty: boolean;
  sourcePath?: string;
  part?: string;
  kind?: "tool" | "skill";
  /** 本轮前序步骤里实际调用过的工具/技能 */
  usedInRound?: boolean;
  /** 本步决策里实际调用过的工具/技能 */
  usedInStep?: boolean;
  /** 任务线里反馈正文的呈现形态 */
  format?: "text" | "json";
  data?: unknown;
  blocks?: DeskBlock[];
  parameters?: DeskParameter[];
  schema?: unknown;
};

export type DeskRecord = { id: string; name: string; text: string; sourcePath?: string; scope?: string; kind?: string; level?: string };

const groupLabels = Object.fromEntries(contextGroups.map((group) => [group.id, group.label]));

function groupLabel(id: string): string {
  return groupLabels[id] ?? "未分类或混合内容";
}

function schemaName(content: unknown): string {
  if (!content || typeof content !== "object" || Array.isArray(content)) return "";
  const fn = (content as Record<string, unknown>).function;
  if (!fn || typeof fn !== "object" || Array.isArray(fn)) return "";
  const name = (fn as Record<string, unknown>).name;
  return typeof name === "string" ? name.trim() : "";
}

function callName(call: unknown): string {
  if (!call || typeof call !== "object") return "未命名动作";
  const record = call as Record<string, unknown>;
  const named = schemaName(record);
  if (named) return named;
  return typeof record.name === "string" && record.name.trim() ? record.name.trim() : "未命名动作";
}

function readCallRecords(message: Record<string, unknown>): unknown[] {
  const kwargs = message.kwargs;
  const raw =
    message.tool_calls ??
    (kwargs && typeof kwargs === "object" ? (kwargs as Record<string, unknown>).tool_calls : undefined);
  return Array.isArray(raw) ? raw : [];
}

function readCalls(message: Record<string, unknown>): string[] {
  return readCallRecords(message).map(callName);
}

function readDecisions(message: Record<string, unknown>): MessageDecision[] {
  return readCallRecords(message).map((call) => {
    const record = asRecord(call);
    const fn = asRecord(record?.function);
    const args = record?.args ?? record?.arguments ?? fn?.arguments ?? fn?.args;
    return {
      name: callName(call),
      args: parseCallArgs(args),
      argsText: formatContrastArgs(args),
    };
  });
}

type ToolSpec = { name: string; description: string; parameters: DeskParameter[]; schema?: unknown };

type MessageDecision = { name: string; args: unknown; argsText: string };

export type ReadMessage = {
  index: number;
  group: string;
  role: string;
  name: string;
  text: string;
  sourcePath: string;
  calls: string[];
  decisions: MessageDecision[];
  spec: ToolSpec | null;
};

export function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function parameterList(schema: unknown): DeskParameter[] {
  const properties = asRecord(asRecord(schema)?.properties);
  if (!properties) return [];
  return Object.entries(properties).map(([name, value]) => {
    const field = asRecord(value);
    const description = typeof field?.description === "string" ? field.description.trim() : "";
    const type = typeof field?.type === "string" ? field.type : "";
    return { name, detail: description || type };
  });
}

export function toolSpec(content: unknown): ToolSpec | null {
  const name = schemaName(content);
  const node = asRecord(content);
  if (!name || !node) return null;
  const fn = asRecord(node.function) ?? node;
  const description = typeof fn.description === "string" ? fn.description.trim() : "";
  return {
    name,
    description,
    parameters: parameterList(fn.parameters ?? fn.input_schema ?? node.parameters ?? node.input_schema),
    schema: fn.parameters ?? fn.input_schema ?? node.parameters ?? node.input_schema,
  };
}

function ruleBlocks(text: string): DeskBlock[] | undefined {
  if (!text.trim()) return undefined;
  const blocks = promptSections(text)
    .map((section) => ({ heading: section.title, text: section.body }))
    .filter((block) => block.heading || block.text);
  // 无标题时仍给一块，便于左侧按小节折叠，避免整段糊成一团
  return blocks.length ? blocks : undefined;
}

function messageList(value: unknown): Record<string, unknown>[] {
  const listed = messagesOf(value);
  if (listed?.length) return listed;
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if ("role" in record || "type" in record || "kwargs" in record) return [record];
  }
  return [];
}

export function readMessages(value: unknown, prefix: string): ReadMessage[] {
  const list = messageList(value);
  if (!list.length) return [];
  const wrapped =
    !!value && typeof value === "object" && !Array.isArray(value) && "messages" in value;
  const base = `${prefix}${wrapped ? ".messages" : ""}`;
  return list.map((message, index) => {
    const kwargs = message.kwargs;
    const content =
      message.content ??
      (kwargs && typeof kwargs === "object" ? (kwargs as Record<string, unknown>).content : undefined);
    const calls = readCalls(message);
    const decisions = readDecisions(message);
    const prose = contentText(content).trim();
    const named = schemaName(content);
    const dumped = prose.startsWith("{") || prose.startsWith("[");
    const text = named && (!prose || dumped) ? named : prose || named || calls.join("、");
    return {
      index,
      group: contextGroup(message, index, list),
      role: roleOf(message),
      name: typeof message.name === "string" ? message.name.trim() : "",
      text,
      sourcePath: `${base}[${index}]`,
      calls,
      decisions,
      spec: toolSpec(content),
    };
  });
}

function grouped(messages: ReadMessage[], groups: string[], extras: boolean): DeskEvidenceItem[] {
  const items: DeskEvidenceItem[] = [];
  const show = (group: string, found: ReadMessage[]) => {
    if (!found.length) {
      items.push({ key: `${group}:empty`, label: groupLabel(group), text: EMPTY_GROUP, empty: true });
      return;
    }
    for (const message of found) {
      items.push({
        key: `${group}:${message.index}`,
        label: groupLabel(group),
        text: message.text,
        empty: false,
        sourcePath: message.sourcePath,
      });
    }
  };
  for (const group of groups) show(group, messages.filter((message) => message.group === group && message.text));
  if (!extras) return items;
  const seen = new Set(groups);
  const rest: string[] = [];
  for (const message of messages) {
    if (!message.text || seen.has(message.group) || rest.includes(message.group)) continue;
    rest.push(message.group);
  }
  for (const group of rest) show(group, messages.filter((message) => message.group === group && message.text));
  return items;
}

export function records(items: DeskRecord[], emptyLabel: string, emptyText: string): DeskEvidenceItem[] {
  if (!items.length) return [{ key: `${emptyLabel}:empty`, label: emptyLabel, text: emptyText, empty: true }];
  return items.map((item) => ({
    key: item.id,
    label: item.name,
    text: item.text,
    empty: false,
    sourcePath: `observation:${item.id}`,
  }));
}

function formatContrastArgs(args: unknown): string {
  if (args == null) return "无参数";
  if (typeof args === "string") {
    const trimmed = args.trim();
    if (!trimmed) return "无参数";
    try {
      return formatContrastArgs(JSON.parse(trimmed));
    } catch {
      return trimmed.replace(/\s+/g, " ").trim();
    }
  }
  if (typeof args === "object") {
    const entries = Array.isArray(args)
      ? args.map((item, index) => [String(index), item] as const)
      : Object.entries(args as Record<string, unknown>);
    if (!entries.length) return "无参数";
    return entries
      .map(([key, value]) => `${key}=${typeof value === "object" ? JSON.stringify(value) : String(value)}`)
      .join("、");
  }
  return String(args);
}

export function callDetails(output: unknown): { id: string; name: string; argsText: string; args: unknown }[] {
  const messages = messageList(output);
  const rows: { id: string; name: string; argsText: string; args: unknown }[] = [];
  for (const message of messages) {
    const kwargs = message.kwargs;
    const raw =
      message.tool_calls ??
      (kwargs && typeof kwargs === "object" ? (kwargs as Record<string, unknown>).tool_calls : undefined);
    if (!Array.isArray(raw)) continue;
    for (const call of raw) {
      const record = asRecord(call);
      const fn = asRecord(record?.function);
      const args = record?.args ?? record?.arguments ?? fn?.arguments ?? fn?.args;
      const id =
        (typeof record?.id === "string" && record.id.trim()) ||
        (typeof record?.tool_call_id === "string" && record.tool_call_id.trim()) ||
        "";
      rows.push({
        id,
        name: callName(call),
        argsText: formatContrastArgs(args),
        args: parseCallArgs(args),
      });
    }
  }
  return rows;
}

function uniqueNames(names: string[]) {
  const seen = new Set<string>();
  return names.filter((name) => {
    if (!name || seen.has(name)) return false;
    seen.add(name);
    return true;
  });
}

export function deskContrast(nodeId: string, source: DeskSource): DeskContrast | null {
  const brief = (source.issueBrief ?? "").trim();
  // 节点 A（D1）只核输入材料；对照基准是顶栏「问题与预期」。
  // 本步模型输出 ≠ 执行反馈，不应占左栏主视觉。
  if (nodeId === "D1") return null;
  // H1 与 D1 一致：左栏用 Tab 摊原文，右上角「问题与预期」作判据，不再单独做应当取回对照。
  if (nodeId === "H1") return null;
  // H2 与 D1 一致：左栏用装配结构条 + 同口径 Tab，不再单独做对照条。
  if (nodeId === "H2") return null;
  // H3 与 D1 一致：左栏用选用 Tab，不再单独做对照条。
  if (nodeId === "H3") return null;
  // D2 与 D1 一致：左栏摊本步决策原文，右上角「问题与预期」作判据。
  if (nodeId === "D2") return null;
  // H4 与选用题一致：左栏按调用摊入参/说明/返回，不再单独做意图vs执行对照条。
  if (nodeId === "H4" || nodeId === "H1A" || nodeId === "H4E") return null;
  // E1 左栏改走 EnvironmentMaterials（间接线索分区），不再单独做对照条。
  if (nodeId === "E1") return null;
  return null;
}

export function tryParseJson(text: string): unknown | undefined {
  const trimmed = text.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function parseCallArgs(args: unknown): unknown {
  if (typeof args === "string") {
    const trimmed = args.trim();
    if (!trimmed) return {};
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed;
    }
  }
  return args ?? {};
}

