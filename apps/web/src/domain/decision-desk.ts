// 证据台的页面模型：只描述当前这一问和已经走过的节点。分叉图不进入工作区。
import {
  contentText,
  contextGroup,
  contextGroups,
  messagesOf,
  roleOf,
} from "../api/realData";
import { promptSections } from '@agent-optimize/shared/step-reading.mjs';
import { looksLikeRetrievalCall } from "@agent-optimize/shared/assist-history-action.mjs";
import {
  decisionNodes,
  deriveDecision,
  objectById,
  type Answer,
  type Criterion,
  type DeriveOptions,
  type Verdict,
} from "./data";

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
export const EMPTY_ASSEMBLY_SPEC =
  "暂无装配规范文档：本记录未提供必选块/推荐顺序，结构与准确项易证据不足。";
export const EMPTY_EXPECTED_RETRIEVAL = "尚无问题与预期，无法派生应当取回清单。";
export const EMPTY_CONTRAST = "这次没有可对照的内容。";
export const EMPTY_TASK_STATE = "输入中未见单独的任务状态摘要；旁路状态字段本期未接入。";

/** 工具返回里像运行条件/基础设施问题的启发式（非定论）。 */
const ENVIRONMENT_FAILURE_HINT_RE =
  /permission|权限|denied|forbidden|unauthorized|401|403|EACCES|sandbox|沙箱|quota|配额|rate\s*limit|超时|timed?\s*out|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|unavailable|不可用|连接失败|network|TLS|certificate|证书|磁盘|disk\s*full|内存不足|OOM|out of memory|ENOSPC|EPERM/i;

function clipEnvText(value: string, limit = 280) {
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) return "";
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

function observationOutputText(observation: {
  output?: unknown;
  statusMessage?: string | null;
}): string {
  const fromOutput = contentText(observation.output).trim() || "";
  if (fromOutput) return fromOutput;
  return String(observation.statusMessage ?? "").trim();
}

export type DeskEnvironmentClue = {
  id: string;
  kind: "alert" | "failure_hint" | "tag";
  name: string;
  text: string;
  level?: string;
  sourcePath?: string;
  scope?: "step" | "trace";
};

export type DeskEnvironmentBreakdown = {
  summary: string;
  alerts: DeskEnvironmentClue[];
  failureHints: DeskEnvironmentClue[];
  tags: DeskEnvironmentClue[];
  alertEmptyText: string;
  failureEmptyText: string;
  tagEmptyText: string;
  /** 判据线索扁平行（不含仅作上下文的部署标签），供 assist / deskEvidence */
  records: DeskRecord[];
  /** 无异常且无失败线索时为 true（仅有部署标签仍算空） */
  empty: boolean;
  note: string;
};

type EnvObservation = {
  id: string;
  name?: string | null;
  type?: string | null;
  level?: string | null;
  statusMessage?: string | null;
  output?: unknown;
  environment?: string | null;
  version?: string | null;
};

/**
 * 从本步相关观测抽出 E1 间接运行线索（非专用环境监测）。
 * stepObservations 优先；可附带同 Trace 其他 ERROR 作弱补充。
 */
export function deskEnvironmentBreakdown(source: {
  stepObservations?: EnvObservation[];
  traceObservations?: EnvObservation[];
}): DeskEnvironmentBreakdown {
  const step = Array.isArray(source.stepObservations) ? source.stepObservations : [];
  const stepIds = new Set(step.map((item) => item.id).filter(Boolean));
  const alerts: DeskEnvironmentClue[] = [];
  const failureHints: DeskEnvironmentClue[] = [];
  const tags: DeskEnvironmentClue[] = [];
  const seenAlert = new Set<string>();
  const seenHint = new Set<string>();
  const seenTag = new Set<string>();

  const pushAlert = (observation: EnvObservation, scope: "本步" | "同Trace") => {
    const level = String(observation.level ?? "DEFAULT").toUpperCase();
    if (level !== "ERROR" && level !== "WARNING") return;
    const key = observation.id || `${observation.name}:${level}:${observation.statusMessage}`;
    if (seenAlert.has(key)) return;
    seenAlert.add(key);
    const status = String(observation.statusMessage ?? "").trim();
    const name = String(observation.name || observation.type || "未命名观测").trim();
    alerts.push({
      id: observation.id || key,
      kind: "alert",
      name: `${scope}异常 · ${level} · ${name}`,
      text: status || "未记录 statusMessage",
      level,
      sourcePath: observation.id ? `observation:${observation.id}` : undefined,
      scope: scope === "本步" ? "step" : "trace",
    });
  };

  const pushFailureHint = (observation: EnvObservation) => {
    const level = String(observation.level ?? "DEFAULT").toUpperCase();
    // 已有 ERROR 等级时以异常条为准，避免重复刷同一条
    if (level === "ERROR") return;
    const body = observationOutputText(observation);
    if (!body || !ENVIRONMENT_FAILURE_HINT_RE.test(body)) return;
    const key = observation.id || `${observation.name}:${body.slice(0, 40)}`;
    if (seenHint.has(key)) return;
    seenHint.add(key);
    const name = String(observation.name || observation.type || "未命名执行").trim();
    failureHints.push({
      id: observation.id || key,
      kind: "failure_hint",
      name: `本步执行失败线索 · ${name}`,
      text: clipEnvText(body),
      sourcePath: observation.id ? `observation:${observation.id}.output` : undefined,
      scope: "step",
    });
  };

  const pushTag = (observation: EnvObservation) => {
    const env = String(observation.environment ?? "").trim();
    if (env) {
      const key = `environment:${env}`;
      if (!seenTag.has(key)) {
        seenTag.add(key);
        tags.push({
          id: key,
          kind: "tag",
          name: "部署标签 · environment",
          text: env,
        });
      }
    }
    const version = String(observation.version ?? "").trim();
    if (version) {
      const key = `version:${version}`;
      if (!seenTag.has(key)) {
        seenTag.add(key);
        tags.push({
          id: key,
          kind: "tag",
          name: "部署标签 · version",
          text: version,
        });
      }
    }
  };

  for (const observation of step) {
    pushAlert(observation, "本步");
    pushFailureHint(observation);
    pushTag(observation);
  }

  for (const observation of Array.isArray(source.traceObservations) ? source.traceObservations : []) {
    if (stepIds.has(observation.id)) continue;
    const level = String(observation.level ?? "DEFAULT").toUpperCase();
    if (level === "ERROR" || level === "WARNING") pushAlert(observation, "同Trace");
    // 标签也从全 Trace 补一点，避免本步观测没带 basic 标签
    pushTag(observation);
  }

  // 只有异常/失败线索算「可判据」；部署标签单独出现仍视为证据不足
  const empty = !alerts.length && !failureHints.length;
  const records: DeskRecord[] = [...alerts, ...failureHints].map((clue) => ({
    id: clue.id,
    name: clue.name,
    text: clue.text,
    sourcePath: clue.sourcePath,
    scope: clue.scope,
    kind: clue.kind,
    level: clue.level,
  }));
  const summaryParts = [
    `异常 ${alerts.length} 条`,
    `失败线索 ${failureHints.length} 条`,
    tags.length ? `部署标签 ${tags.length} 个（仅上下文）` : null,
  ].filter(Boolean);
  return {
    summary: empty
      ? EMPTY_ENVIRONMENT
      : `间接判据 ${records.length} 条 · ${summaryParts.join(" · ")}`,
    alerts,
    failureHints,
    tags,
    alertEmptyText: ENVIRONMENT_ALERT_EMPTY,
    failureEmptyText: ENVIRONMENT_FAILURE_EMPTY,
    tagEmptyText: ENVIRONMENT_TAG_EMPTY,
    records,
    empty,
    note: ENVIRONMENT_INDIRECT_NOTE,
  };
}

/** 由问题与预期派生「应当取回」条目。 */
export function expectedRetrievalLines(brief: string): string[] {
  const text = brief.replace(/\s+/g, " ").trim();
  if (!text) return [];
  const parts = text
    .split(/[；;。\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length ? parts : [text];
}

type DeskSource = {
  input: unknown;
  output: unknown;
  tools: DeskRecord[];
  environment: DeskRecord[];
  inputPrefix?: string;
  outputPrefix?: string;
  issueBrief?: string;
};

export type DeskBlock = { heading: string; text: string };
export type DeskParameter = { name: string; detail: string };
export type DeskContrastLine = { label: string; text: string };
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

type ReadMessage = {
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

function asRecord(value: unknown): Record<string, unknown> | null {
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

function toolSpec(content: unknown): ToolSpec | null {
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

function readMessages(value: unknown, prefix: string): ReadMessage[] {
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

function records(items: DeskRecord[], emptyLabel: string, emptyText: string): DeskEvidenceItem[] {
  if (!items.length) return [{ key: `${emptyLabel}:empty`, label: emptyLabel, text: emptyText, empty: true }];
  return items.map((item) => ({
    key: item.id,
    label: item.name,
    text: item.text,
    empty: false,
    sourcePath: `observation:${item.id}`,
  }));
}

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

function contrastSummary(text: string, limit = 72) {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return "";
  return flat.length > limit ? flat.slice(0, limit) + "…" : flat;
}

function formatContrastArgs(args: unknown): string {
  if (args == null) return "无参数";
  if (typeof args === "string") {
    const trimmed = args.trim();
    if (!trimmed) return "无参数";
    try {
      return formatContrastArgs(JSON.parse(trimmed));
    } catch {
      return contrastSummary(trimmed, 80);
    }
  }
  if (typeof args === "object") {
    const entries = Array.isArray(args)
      ? args.map((item, index) => [String(index), item] as const)
      : Object.entries(args as Record<string, unknown>);
    if (!entries.length) return "无参数";
    return entries
      .slice(0, 8)
      .map(([key, value]) => `${key}=${typeof value === "object" ? JSON.stringify(value) : String(value)}`)
      .join("、");
  }
  return String(args);
}

function callDetails(output: unknown): { id: string; name: string; argsText: string; args: unknown }[] {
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

export type DeskSettlement = {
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

export type DeskTrailState = "answered" | "current" | "stopped";

export type DeskTrailItem = {
  id: string;
  title: string;
  state: DeskTrailState;
  answer?: Answer;
};

export type DeskSurface = {
  panel: "criteria" | "node" | "candidate";
  nodeId: string | null;
  candidateId: string | null;
  stopped: boolean;
  trail: DeskTrailItem[];
  graphOnWorkingSurface: false;
};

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

export const ASSEMBLY_BOUNDARY =
  "装配≠源文写差：工具/Skill 源文误导但已按规范原样装入时，本节点记「是」。";

export type DeskAssemblySlot = {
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

export function assemblySlotFilled(breakdown: DeskInputBreakdown, id: string): boolean {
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

/**
 * D2 左侧呈现（输入默认足够；问题与预期在右栏）：
 * 本步决策（发言 / 决策 / 工具说明 / 入参 / 结果）| 工具目录
 */
export const decisionMaterialParts: [string, string][] = [
  ["decision", "本步决策"],
  ["tools", "工具目录"],
];

/**
 * H3（Skill 选用）左侧：本步 Skill 相关选用 | 技能目录 | Skill 点名工具说明
 */
export const selectionMaterialParts: [string, string][] = [
  ["selection", "本步选用"],
  ["skills", "技能目录"],
  ["tools", "Skill 点名工具"],
];

/**
 * HT（直连工具选用）左侧：直连选用 | 工具目录
 */
export const toolSelectionMaterialParts: [string, string][] = [
  ["selection", "直连选用"],
  ["tools", "工具目录"],
];

export type DeskSelectionCall = {
  key: string;
  name: string;
  argsText: string;
  sourcePath?: string;
  /** skill = Skill 本身；skill_tool = Skill 点名工具；direct = 直连工具 */
  lane?: "skill" | "skill_tool" | "direct";
};

export type DeskSelectionBreakdown = {
  scene: string;
  hasSkill: boolean;
  calls: DeskSelectionCall[];
  tools: DeskEvidenceItem[];
};

export type PartitionedSelection = {
  hasSkill: boolean;
  skillNamedToolLabels: Set<string>;
  skillCalls: DeskSelectionCall[];
  directCalls: DeskSelectionCall[];
  skillCatalog: DeskEvidenceItem[];
  skillNamedToolCatalog: DeskEvidenceItem[];
  directToolCatalog: DeskEvidenceItem[];
};

function emptyCatalogItem(part: string, label: string): DeskEvidenceItem {
  return {
    key: `${part}:empty`,
    part,
    label,
    text: EMPTY_INPUT,
    empty: true,
  };
}

/** 从 Skill 正文中匹配目录里的工具名，作为「Skill 点名工具」。 */
export function skillNamedToolLabels(
  skills: DeskEvidenceItem[],
  toolLabels: string[],
): Set<string> {
  const named = new Set<string>();
  if (!skills.length || !toolLabels.length) return named;
  const corpus = skills.map((item) => `${item.label}\n${item.text}`).join("\n");
  for (const label of toolLabels) {
    const name = label.trim();
    if (name.length < 2) continue;
    if (corpus.includes(name)) named.add(name);
  }
  return named;
}

/**
 * 将本步调用与目录拆成 Skill 侧 / 直连侧，供 H3、HT 台子与提示词共用。
 * 无 Skill 时全部工具调用归直连；有 Skill 时：目录 kind=skill、或名称出现在 Skill 正文中的工具 → Skill 侧。
 */
export function partitionSelectionCalls(source: {
  input: unknown;
  output: unknown;
  inputPrefix?: string;
  outputPrefix?: string;
}): PartitionedSelection {
  const inputBreakdown = deskInputBreakdown(source.input, source.inputPrefix ?? "input");
  const details = callDetails(source.output);
  const used = new Set(details.map((item) => item.name).filter(Boolean));
  const catalog = inputBreakdown.tools
    .filter((item) => !item.empty)
    .map((item) => ({
      ...item,
      usedInStep: used.has(item.label) || !!item.usedInStep,
    }));
  const skillCatalog = catalog.filter((item) => item.kind === "skill");
  const toolCatalog = catalog.filter((item) => item.kind !== "skill");
  const hasSkill = skillCatalog.length > 0;
  const named = hasSkill
    ? skillNamedToolLabels(
        skillCatalog,
        toolCatalog.map((item) => item.label),
      )
    : new Set<string>();
  const skillLabelSet = new Set(skillCatalog.map((item) => item.label));

  const skillCalls: DeskSelectionCall[] = [];
  const directCalls: DeskSelectionCall[] = [];
  details.forEach((item, index) => {
    const call: DeskSelectionCall = {
      key: `call:${index}:${item.name}`,
      name: item.name,
      argsText: item.argsText,
    };
    if (!hasSkill) {
      directCalls.push({ ...call, lane: "direct" });
      return;
    }
    if (skillLabelSet.has(item.name)) {
      skillCalls.push({ ...call, lane: "skill" });
      return;
    }
    if (named.has(item.name)) {
      skillCalls.push({ ...call, lane: "skill_tool" });
      return;
    }
    directCalls.push({ ...call, lane: "direct" });
  });

  return {
    hasSkill,
    skillNamedToolLabels: named,
    skillCalls,
    directCalls,
    skillCatalog,
    skillNamedToolCatalog: toolCatalog.filter((item) => named.has(item.label)),
    directToolCatalog: hasSkill
      ? toolCatalog.filter((item) => !named.has(item.label))
      : toolCatalog,
  };
}

/** H3：Skill 选用及顺序（含 Skill 点名工具链）。 */
export function deskSkillSelectionBreakdown(source: {
  input: unknown;
  output: unknown;
  inputPrefix?: string;
  outputPrefix?: string;
}): DeskSelectionBreakdown {
  const part = partitionSelectionCalls(source);
  const tools = [
    ...part.skillCatalog,
    ...part.skillNamedToolCatalog,
  ];
  return {
    scene: part.hasSkill
      ? "存在 Skill 说明：只核 Skill 选用及其点名工具链"
      : "未见 Skill 说明：无 Skill 场景不算问题，判是；直连工具到下一题核",
    hasSkill: part.hasSkill,
    calls: part.skillCalls,
    tools: tools.length ? tools : [emptyCatalogItem("skills", "技能目录")],
  };
}

/** HT：直连工具选用及顺序。 */
export function deskDirectToolSelectionBreakdown(source: {
  input: unknown;
  output: unknown;
  inputPrefix?: string;
  outputPrefix?: string;
}): DeskSelectionBreakdown {
  const part = partitionSelectionCalls(source);
  const tools = part.directToolCatalog;
  return {
    scene: part.hasSkill
      ? part.directCalls.length
        ? "本步另有直连工具调用：只核直连选用与顺序"
        : "本步无直连工具调用：无直连可核不算问题，判是"
      : "未见 Skill 说明：本步工具选用均按直连核对",
    hasSkill: part.hasSkill,
    calls: part.directCalls,
    tools: tools.length ? tools : [emptyCatalogItem("tools", "工具目录")],
  };
}

/** @deprecated 兼容旧调用方；等价于 deskSkillSelectionBreakdown（H3 收窄后）。 */
export function deskSelectionBreakdown(source: {
  input: unknown;
  output: unknown;
  inputPrefix?: string;
  outputPrefix?: string;
}): DeskSelectionBreakdown {
  return deskSkillSelectionBreakdown(source);
}

export type DeskDecisionCallDetail = {
  key: string;
  name: string;
  args: unknown;
  argsText: string;
  catalog: DeskEvidenceItem | null;
  result: DeskEvidenceItem | null;
};

export type DeskDecisionBreakdown = {
  reply: DeskEvidenceItem[];
  calls: DeskDecisionCallDetail[];
  tools: DeskEvidenceItem[];
  stepOutput: DeskStepOutput;
  stepResults: DeskEvidenceItem[];
};

type NormalizedStepResult = {
  id: string;
  name: string;
  text: string;
  callId?: string;
};

function resultToEvidence(item: NormalizedStepResult, index: number): DeskEvidenceItem {
  const trimmed = item.text.trim();
  const parsed = tryParseJson(trimmed);
  return {
    key: `result:${item.id || index}:${item.name || "tool"}`,
    label: `工具结果 · ${item.name || "未命名"}`,
    text: item.text || "",
    empty: !item.text.trim(),
    sourcePath: `observation:${item.id.split(":")[0] || item.id}`,
    ...(parsed !== undefined ? { format: "json" as const, data: parsed } : { format: "text" as const }),
  };
}

/** 把 SPAN/tools 包装的 messages 拆成真正的工具返回，并用 tool_call_id 回填工具名。 */
export function normalizeStepResults(
  rawResults: { id: string; name: string; text: string }[],
  callIdToName: Map<string, string> = new Map(),
): NormalizedStepResult[] {
  const out: NormalizedStepResult[] = [];
  for (const raw of rawResults) {
    const parsed = tryParseJson(raw.text);
    const envelope =
      parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null;
    const messages = Array.isArray(envelope?.messages)
      ? envelope.messages
      : Array.isArray(parsed)
        ? parsed
        : null;
    if (messages) {
      let extracted = 0;
      for (const [index, message] of messages.entries()) {
        if (!message || typeof message !== "object" || Array.isArray(message)) continue;
        const row = message as Record<string, unknown>;
        const type = typeof row.type === "string" ? row.type : "";
        const callId = typeof row.tool_call_id === "string" ? row.tool_call_id.trim() : "";
        const named = typeof row.name === "string" ? row.name.trim() : "";
        const body = contentText(row.content).trim();
        if (!body && type && type !== "tool") continue;
        if (!body && !callId && !named) continue;
        const mapped = callId ? callIdToName.get(callId) || "" : "";
        const fallback =
          raw.name && !/^(tools?|actions?|executions?)$/i.test(raw.name) ? raw.name : "";
        out.push({
          id: `${raw.id}:${index}`,
          name: named || mapped || fallback || "未命名",
          text: body,
          ...(callId ? { callId } : {}),
        });
        extracted += 1;
      }
      if (extracted) continue;
    }
    out.push({
      id: raw.id,
      name: raw.name || "未命名",
      text: raw.text || "",
    });
  }
  return out;
}

function takeMatchingResult(
  unused: { evidence: DeskEvidenceItem; callId?: string; name: string }[],
  decision: { id?: string; name: string },
): DeskEvidenceItem | null {
  const byId = decision.id
    ? unused.findIndex((item) => item.callId && item.callId === decision.id)
    : -1;
  if (byId >= 0) return unused.splice(byId, 1)[0]?.evidence ?? null;
  // 显式 id 冲突不得用名称兜底。无 id 时也必须唯一同名，不按剩余条数猜测。
  const byName = unused.map((item, index) => ({item, index})).filter(({item}) =>
    !(decision.id && item.callId) && item.name === decision.name,
  );
  if (byName.length === 1) return unused.splice(byName[0].index, 1)[0]?.evidence ?? null;
  return null;
}

/** 按「本步决策 / 工具目录」切分，供 D2 Tab 使用；决策内展开发言、说明、入参、结果。 */
export function deskDecisionBreakdown(source: {
  input: unknown;
  output: unknown;
  inputPrefix?: string;
  outputPrefix?: string;
  stepResults?: { id: string; name: string; text: string }[];
}): DeskDecisionBreakdown {
  const stepOutput = deskStepOutput(source.output);
  const outputRows = readMessages(source.output, source.outputPrefix ?? "output");
  const replyPath = outputRows.find((row) => row.text)?.sourcePath;
  const reply: DeskEvidenceItem[] = stepOutput.text
    ? [
        {
          key: "reply",
          label: "发言",
          text: stepOutput.text,
          empty: false,
          ...(replyPath ? { sourcePath: replyPath } : {}),
        },
      ]
    : [{ key: "reply:empty", label: "发言", text: EMPTY_GROUP, empty: true }];

  const inputBreakdown = deskInputBreakdown(source.input, source.inputPrefix ?? "input");
  const used = new Set(stepOutput.decisions.map((item) => item.name).filter(Boolean));
  const tools = inputBreakdown.tools
    .filter((item) => !item.empty)
    .map((item) => ({
      ...item,
      usedInStep: used.has(item.label) || !!item.usedInStep,
    }));
  const toolItems: DeskEvidenceItem[] = tools.length
    ? tools
    : [
        {
          key: "tools:empty",
          part: "tools",
          label: "工具目录",
          text: EMPTY_INPUT,
          empty: true,
        },
      ];

  const callIdToName = new Map(
    stepOutput.decisions
      .filter((item) => item.id)
      .map((item) => [item.id as string, item.name] as const),
  );
  const rawResults = Array.isArray(source.stepResults) ? source.stepResults : [];
  const normalized = normalizeStepResults(rawResults, callIdToName);
  const stepResults = normalized.map(resultToEvidence);
  const unusedResults = normalized.map((item, index) => ({
    evidence: stepResults[index],
    callId: item.callId,
    name: item.name,
  }));
  const calls: DeskDecisionCallDetail[] = stepOutput.decisions.map((decision, index) => {
    const catalog =
      tools.find((item) => item.label === decision.name) ||
      toolItems.find((item) => !item.empty && item.label === decision.name) ||
      null;
    const result = takeMatchingResult(unusedResults, decision);
    return {
      key: `call:${index}:${decision.name}`,
      name: decision.name,
      args: decision.args,
      argsText: decision.argsText,
      catalog,
      result,
    };
  });

  return {
    reply,
    calls,
    tools: toolItems,
    stepOutput,
    stepResults: unusedResults.map((item) => item.evidence),
  };
}

/**
 * H4 左侧呈现（问题与预期在右栏；单面板，不拆 Tab）：
 * 短状态条 + 按调用：工具说明 / 参数说明 / 入参 / 返回
 */
export type DeskExecutionCall = {
  key: string;
  name: string;
  args: unknown;
  argsText: string;
  catalog: DeskEvidenceItem | null;
  result: DeskEvidenceItem | null;
  status: "returned" | "missing" | "empty";
};

export type DeskExecutionBreakdown = {
  summary: string;
  calls: DeskExecutionCall[];
  orphanResults: DeskEvidenceItem[];
};

function executionStatus(result: DeskEvidenceItem | null): DeskExecutionCall["status"] {
  if (!result) return "missing";
  if (result.empty || !String(result.text || "").trim()) return "empty";
  return "returned";
}

function executionSummary(calls: DeskExecutionCall[], orphanCount: number): string {
  if (!calls.length && !orphanCount) return "本步无调用、无执行返回";
  if (!calls.length) return `未见调用意图 · ${orphanCount} 条未配对返回`;
  const returned = calls.filter((item) => item.status === "returned").length;
  const missing = calls.filter((item) => item.status === "missing").length;
  const empty = calls.filter((item) => item.status === "empty").length;
  const parts = [`${calls.length} 次调用`];
  if (returned === calls.length) parts.push("均有返回");
  else if (missing === calls.length) parts.push("均未见返回");
  else {
    if (returned) parts.push(`${returned} 有返回`);
    if (missing) parts.push(`${missing} 未见返回`);
    if (empty) parts.push(`${empty} 返回为空`);
  }
  if (orphanCount) parts.push(`${orphanCount} 条未配对返回`);
  return parts.join(" · ");
}

/** 按调用配对入参、工具说明与执行返回，供 H4 单面板使用。 */
export function deskExecutionBreakdown(source: {
  input: unknown;
  output: unknown;
  inputPrefix?: string;
  outputPrefix?: string;
  stepResults?: { id: string; name: string; text: string }[];
}): DeskExecutionBreakdown {
  const decision = deskDecisionBreakdown(source);
  const calls: DeskExecutionCall[] = decision.calls.map((call) => ({
    key: call.key,
    name: call.name,
    args: call.args,
    argsText: call.argsText,
    catalog: call.catalog,
    result: call.result,
    status: executionStatus(call.result),
  }));
  const orphanResults = decision.stepResults.filter((item) => !item.empty);
  return {
    summary: executionSummary(calls, orphanResults.length),
    calls,
    orphanResults,
  };
}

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

export type DeskHistoryActionCall = {
  key: string;
  name: string;
  argsText: string;
  result: DeskEvidenceItem | null;
  status: DeskExecutionCall["status"];
  retrievalLike: boolean;
};

export type DeskHistoryActionBreakdown = {
  summary: string;
  calls: DeskHistoryActionCall[];
  results: DeskEvidenceItem[];
  historyEmpty: boolean;
  historySide: DeskHistoryBreakdown;
};

function historyActionSummary(
  calls: DeskHistoryActionCall[],
  historyEmpty: boolean,
): string {
  const retrieval = calls.filter((call) => call.retrievalLike);
  if (!calls.length) return "本步未见可核对的调用列表";
  if (retrieval.length) {
    return `${calls.length} 次调用 · 其中 ${retrieval.length} 次像取回/检索`;
  }
  return `${calls.length} 次调用 · 未见取回类名称`;
}

/** H1A：取回类调用 + 历史三块是否仍空的旁证。 */
export function deskHistoryActionBreakdown(source: {
  input: unknown;
  output: unknown;
  inputPrefix?: string;
  outputPrefix?: string;
  stepResults?: { id: string; name: string; text: string }[];
}): DeskHistoryActionBreakdown {
  const execution = deskExecutionBreakdown(source);
  const historySide = deskHistoryBreakdown(source.input, source.inputPrefix ?? "input");
  const historyEmpty = [...historySide.history, ...historySide.knowledge, ...historySide.taskState].every(
    (item) => item.empty,
  );
  const calls: DeskHistoryActionCall[] = execution.calls.map((call) => ({
    key: call.key,
    name: call.name,
    argsText: call.argsText,
    result: call.result,
    status: call.status,
    retrievalLike: looksLikeRetrievalCall(call.name),
  }));
  return {
    summary: historyActionSummary(calls, historyEmpty),
    calls,
    results: execution.orphanResults,
    historyEmpty,
    historySide,
  };
}

export type DeskToolRuntimeBreakdown = {
  summary: string;
  priorReason: string;
  calls: DeskExecutionCall[];
  environmentClues: DeskEnvironmentClue[];
};

function toolRuntimeSummary(
  calls: DeskExecutionCall[],
  clues: DeskEnvironmentClue[],
  priorReason: string,
): string {
  const parts: string[] = [];
  if (priorReason) parts.push("已带上游工具侧理由");
  if (calls.length) parts.push(`${calls.length} 条未成功返回的配对调用`);
  else parts.push("未见配对失败调用");
  if (clues.length) parts.push(`${clues.length} 条运行/错误线索`);
  return parts.join(" · ");
}

/** H4E：工具侧否后的失败配对 + 环境线索子集 + 上游 H4 理由。 */
export function deskToolRuntimeBreakdown(
  source: {
    input: unknown;
    output: unknown;
    inputPrefix?: string;
    outputPrefix?: string;
    stepResults?: { id: string; name: string; text: string }[];
    stepObservations?: EnvObservation[];
    traceObservations?: EnvObservation[];
  },
  priorReason = "",
): DeskToolRuntimeBreakdown {
  const execution = deskExecutionBreakdown(source);
  const failedCalls = execution.calls.filter((call) => call.status !== "returned");
  const env = deskEnvironmentBreakdown({
    stepObservations: source.stepObservations,
    traceObservations: source.traceObservations,
  });
  const environmentClues = [...env.alerts, ...env.failureHints];
  const reason = priorReason.trim();
  return {
    summary: toolRuntimeSummary(failedCalls, environmentClues, reason),
    priorReason: reason,
    calls: failedCalls.length ? failedCalls : execution.calls,
    environmentClues,
  };
}

export type DeskStepDecision = {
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

export type DeskPriorStep = {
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

export type DeskEarlierTurn = {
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

function tryParseJson(text: string): unknown | undefined {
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

export function deskNodeTitle(id: string): string {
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

export type DeskSettlePathItem = {
  id: string;
  title: string;
  answerLabel: string;
  note: string;
  llmAssisted: boolean;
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

export type DeskSettleRecordInput = {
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
    path,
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
      return `${index + 1}. ${item.title} → ${item.answerLabel}${assist}${note}`;
    }),
    record.outcome.summary ? `收敛：${record.outcome.summary}` : "",
  ];
  return lines.filter((line, index, all) => !(line === "" && all[index - 1] === "")).join("\n");
}
