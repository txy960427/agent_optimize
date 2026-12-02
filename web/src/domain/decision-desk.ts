// 证据台的页面模型：只描述当前这一问和已经走过的节点。分叉图不进入工作区。
import {
  contentText,
  contextGroup,
  contextGroups,
  messagesOf,
  roleOf,
} from "../api/realData";
import { promptSections } from "../../../shared/step-reading.mjs";
import {
  decisionNodes,
  deriveDecision,
  type Answer,
  type Criterion,
  type Verdict,
} from "./data";

export const EMPTY_GROUP = "这一类没有对应消息";
export const EMPTY_INPUT = "这次输入里没有。";
export const EMPTY_ENVIRONMENT = "当前记录里没有单独的环境或安全监测原文";
export const EMPTY_CONTRAST = "这次没有可对照的内容。";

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
  blocks?: DeskBlock[];
  parameters?: DeskParameter[];
};

export type DeskRecord = { id: string; name: string; text: string };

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

function readCalls(message: Record<string, unknown>): string[] {
  const kwargs = message.kwargs;
  const raw =
    message.tool_calls ??
    (kwargs && typeof kwargs === "object" ? (kwargs as Record<string, unknown>).tool_calls : undefined);
  return Array.isArray(raw) ? raw.map(callName) : [];
}

type ToolSpec = { name: string; description: string; parameters: DeskParameter[] };

type ReadMessage = {
  index: number;
  group: string;
  role: string;
  name: string;
  text: string;
  sourcePath: string;
  calls: string[];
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
  };
}

function ruleBlocks(text: string): DeskBlock[] | undefined {
  if (!/(^|\n)\s*(#{1,6}\s|【)/.test(text)) return undefined;
  const blocks = promptSections(text)
    .map((section) => ({ heading: section.title, text: section.body }))
    .filter((block) => block.heading || block.text);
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

export function deskEvidence(
  nodeId: string,
  source: {
    input: unknown;
    output: unknown;
    tools: DeskRecord[];
    environment: DeskRecord[];
    inputPrefix?: string;
    outputPrefix?: string;
  },
): DeskEvidenceItem[] {
  const input = readMessages(source.input, source.inputPrefix ?? "input");
  const output = readMessages(source.output, source.outputPrefix ?? "output");
  if (nodeId === "D1") return inputMaterials(input);
  if (nodeId === "H1") return grouped(input, ["knowledge", "history"], false);
  if (nodeId === "H2") return grouped(input, ["rules", "tools"], false);
  if (nodeId === "H3") {
    const calls = output.flatMap((message) =>
      message.calls.map((name, index) => ({ name, sourcePath: message.sourcePath, index })),
    );
    if (!calls.length) return [{ key: "calls:empty", label: "动作请求", text: EMPTY_GROUP, empty: true }];
    return calls.map((call, index) => ({
      key: `call:${index}`,
      label: `动作 ${index + 1} · ${call.name}`,
      text: call.name,
      empty: false,
      sourcePath: call.sourcePath,
    }));
  }
  if (nodeId === "H4") return records(source.tools, "执行记录", EMPTY_GROUP);
  if (nodeId === "D2") {
    const rows = output.filter((message) => message.text || message.calls.length);
    if (!rows.length) return [{ key: "output:empty", label: "模型输出", text: EMPTY_GROUP, empty: true }];
    return rows.map((message) => ({
      key: `output:${message.index}`,
      label: "模型输出",
      text: [message.text, ...message.calls.filter((name) => !message.text.includes(name))].filter(Boolean).join("\n"),
      empty: false,
      sourcePath: message.sourcePath,
    }));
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

function callDetails(output: unknown): { name: string; argsText: string }[] {
  const messages = messageList(output);
  const rows: { name: string; argsText: string }[] = [];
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
      rows.push({ name: callName(call), argsText: formatContrastArgs(args) });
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

export function deskContrast(
  nodeId: string,
  source: {
    input: unknown;
    output: unknown;
    tools: DeskRecord[];
    environment: DeskRecord[];
  },
): DeskContrast | null {
  if (nodeId === "D1") {
    const output = readMessages(source.output, "output");
    const actions = uniqueNames(output.flatMap((message) => message.calls));
    const texts = output
      .map((message) => message.text.trim())
      .filter((text) => text && text !== actions.join("、"));
    const lines: DeskContrastLine[] = [];
    if (actions.length) lines.push({ label: "动作", text: actions.join("、") });
    if (texts.length) lines.push({ label: "文本", text: texts.join("\n") });
    const empty = lines.length === 0;
    const summary = empty
      ? EMPTY_CONTRAST
      : [actions.join("、"), texts[0] ? contrastSummary(texts[0]) : ""].filter(Boolean).join("；");
    return { title: "对照 · 本步模型输出", summary, lines, empty };
  }
  if (nodeId === "D2") {
    const tasks = readMessages(source.input, "input").filter((message) => message.group === "task" && message.text.trim());
    if (!tasks.length) {
      return { title: "对照 · 本步任务要求", summary: EMPTY_CONTRAST, lines: [], empty: true };
    }
    return {
      title: "对照 · 本步任务要求",
      summary: contrastSummary(tasks[0].text),
      lines: tasks.map((task) => ({ label: "任务要求", text: task.text })),
      empty: false,
    };
  }
  if (nodeId === "H4") {
    const details = callDetails(source.output);
    if (!details.length) {
      return { title: "对照 · 本步调用与参数", summary: EMPTY_CONTRAST, lines: [], empty: true };
    }
    return {
      title: "对照 · 本步调用与参数",
      summary: details.map((item) => item.name).join("、"),
      lines: details.map((item) => ({ label: item.name, text: item.argsText })),
      empty: false,
    };
  }
  return null;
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

export const inputMaterialParts: [string, string][] = [
  ["rules", "系统规则"],
  ["task", "任务要求"],
  ["tools", "工具与 Skill 说明"],
  ["history", "历史与状态"],
  ["knowledge", "记忆与检索"],
  ["feedback", "执行反馈"],
];

function inputMaterials(messages: ReadMessage[]): DeskEvidenceItem[] {
  const items: DeskEvidenceItem[] = [];
  for (const [part, label] of inputMaterialParts) {
    const found = messages.filter((message) => message.group === part && (message.text || message.spec));
    if (!found.length) {
      items.push({ key: `${part}:empty`, part, label, text: EMPTY_INPUT, empty: true });
      continue;
    }
    for (const message of found) {
      if (part === "tools" && message.spec) {
        items.push({
          key: `${part}:${message.index}`,
          part,
          kind: "tool",
          label: message.spec.name || "未命名工具",
          text: message.spec.description,
          empty: false,
          sourcePath: message.sourcePath,
          ...(message.spec.parameters.length ? { parameters: message.spec.parameters } : {}),
        });
        continue;
      }
      const itemLabel =
        part === "history"
          ? message.role === "user"
            ? "用户"
            : message.role === "assistant"
              ? "模型"
              : label
          : part === "feedback"
            ? message.name || "工具返回"
            : part === "knowledge"
              ? message.name || label
              : label;
      const blocks = part === "rules" ? ruleBlocks(message.text) : undefined;
      items.push({
        key: `${part}:${message.index}`,
        part,
        ...(part === "tools" ? { kind: "skill" as const } : {}),
        label: itemLabel,
        text: message.text,
        empty: false,
        sourcePath: message.sourcePath,
        ...(blocks ? { blocks } : {}),
      });
    }
  }
  return items;
}

export function deskNodeTitle(id: string): string {
  if (id === "D1") return "节点 1 · 模型输入";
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
}): DeskSurface {
  const entry = input.entry ?? "D1";
  const base = {
    candidateId: null,
    stopped: false,
    graphOnWorkingSurface: false as const,
  };
  if (entry === "D1" && !input.submitted) {
    return { ...base, panel: "criteria", nodeId: "D1", trail: [trailItem("D1", "current")] };
  }
  const result = deriveDecision(input.verdicts, input.answers, entry);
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
  kind: "criteria" | "node";
  verdicts?: Partial<Record<Criterion, Verdict>>;
  notes?: Partial<Record<Criterion, string>>;
  answer?: Answer | "";
  note?: string;
}): string | null {
  if (input.kind === "criteria") {
    const verdicts = input.verdicts ?? {};
    const notes = input.notes ?? {};
    if (criteria.some((id) => !verdicts[id])) return "请先完成三个标准的判断。";
    if (
      criteria.some(
        (id) =>
          (verdicts[id] === "no" || verdicts[id] === "unknown") &&
          !notes[id]?.trim(),
      )
    ) {
      return "请为不符合或资料不足的标准补充依据。";
    }
    return null;
  }
  if (!input.answer) return "先选择判断结果。";
  if (!input.note?.trim()) return "请写下判断依据或需要补充的信息。";
  return null;
}
