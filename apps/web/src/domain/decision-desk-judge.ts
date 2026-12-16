// 决策桌面 · 判断侧：环境 / Skill 选用 / 模型判断 / 工具执行 / 历史动作 / 工具运行条件的拆解（依赖读取层与输入侧）。
import { contentText } from "../api/realData";
import { looksLikeRetrievalCall } from "@agent-optimize/shared/assist-history-action.mjs";
import {
  EMPTY_GROUP,
  EMPTY_INPUT,
  EMPTY_ENVIRONMENT,
  ENVIRONMENT_INDIRECT_NOTE,
  ENVIRONMENT_ALERT_EMPTY,
  ENVIRONMENT_FAILURE_EMPTY,
  ENVIRONMENT_TAG_EMPTY,
  type DeskEvidenceItem,
  type DeskRecord,
  readMessages,
  records,
  callDetails,
  tryParseJson,
} from "./decision-desk-evidence";
import {
  type DeskHistoryBreakdown,
  deskHistoryBreakdown,
  type DeskStepOutput,
  deskStepOutput,
  deskInputBreakdown,
} from "./decision-desk-input";

/** 工具返回里像运行条件/基础设施问题的启发式（非定论）。 */
const ENVIRONMENT_FAILURE_HINT_RE =
  /permission|权限|denied|forbidden|unauthorized|401|403|EACCES|sandbox|沙箱|quota|配额|rate\s*limit|超时|timed?\s*out|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|unavailable|不可用|连接失败|network|TLS|certificate|证书|磁盘|disk\s*full|内存不足|OOM|out of memory|ENOSPC|EPERM/i;

function clipEnvText(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function observationOutputText(observation: {
  output?: unknown;
  statusMessage?: string | null;
}): string {
  const fromOutput = contentText(observation.output).trim() || "";
  if (fromOutput) return fromOutput;
  return String(observation.statusMessage ?? "").trim();
}

type DeskEnvironmentClue = {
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
    // 关键词只扫输出头部（收窄的是匹配范围，不是材料）：
    // 超长成功返回的深处碰巧含关键词（如大批量记录里出现 network/403），不算失败线索。
    if (!body || !ENVIRONMENT_FAILURE_HINT_RE.test(body.slice(0, 2000))) return;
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

type DeskSelectionCall = {
  key: string;
  name: string;
  argsText: string;
  sourcePath?: string;
  /** skill = Skill 本身；skill_tool = Skill 点名工具；direct = 直连工具 */
  lane?: "skill" | "skill_tool";
};

export type DeskSelectionBreakdown = {
  scene: string;
  hasSkill: boolean;
  calls: DeskSelectionCall[];
  tools: DeskEvidenceItem[];
};

type PartitionedSelection = {
  hasSkill: boolean;
  skillNamedToolLabels: Set<string>;
  skillCalls: DeskSelectionCall[];
  skillCatalog: DeskEvidenceItem[];
  skillNamedToolCatalog: DeskEvidenceItem[];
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
function skillNamedToolLabels(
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
 * 将本步调用与目录拆出 Skill 侧，供 Skill 选用台子与提示词共用。
 * 有 Skill 时：目录 kind=skill、或名称出现在 Skill 正文中的工具 → Skill 侧；无 Skill 时无 Skill 侧可核。
 */
function partitionSelectionCalls(source: {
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
  details.forEach((item, index) => {
    const call: DeskSelectionCall = {
      key: `call:${index}:${item.name}`,
      name: item.name,
      argsText: item.argsText,
    };
    if (!hasSkill) return;
    if (skillLabelSet.has(item.name)) {
      skillCalls.push({ ...call, lane: "skill" });
      return;
    }
    if (named.has(item.name)) {
      skillCalls.push({ ...call, lane: "skill_tool" });
    }
  });

  return {
    hasSkill,
    skillNamedToolLabels: named,
    skillCalls,
    skillCatalog,
    skillNamedToolCatalog: toolCatalog.filter((item) => named.has(item.label)),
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

type DeskDecisionCallDetail = {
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
type DeskExecutionCall = {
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

type DeskHistoryActionCall = {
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
  const pairedCalls = failedCalls.length ? failedCalls : execution.calls;
  const env = deskEnvironmentBreakdown({
    stepObservations: source.stepObservations,
    traceObservations: source.traceObservations,
  });
  // 失败线索与配对调用返回常来自同一条观测：全文已在「配对调用返回」里，
  // 线索按来源（observation id）判同文后不再重复带全文，只留命中标记（去重，不截断）。
  const pairedSources = new Set(
    pairedCalls
      .map((call) => (call.result?.sourcePath ? String(call.result.sourcePath) : ""))
      .filter(Boolean),
  );
  const dedupHint = (clue: DeskEnvironmentClue): DeskEnvironmentClue => {
    const source = String(clue.sourcePath ?? "");
    if (!source.startsWith("observation:")) return clue;
    const observationId = source.slice("observation:".length).replace(/\.output$/, "");
    if (!observationId || !pairedSources.has(`observation:${observationId}`)) return clue;
    return {
      ...clue,
      text: "（全文与配对调用返回相同，不重复带；该返回头部命中运行条件关键词）",
    };
  };
  const environmentClues = [...env.alerts, ...env.failureHints.map(dedupHint)];
  const reason = priorReason.trim();
  return {
    summary: toolRuntimeSummary(failedCalls, environmentClues, reason),
    priorReason: reason,
    calls: pairedCalls,
    environmentClues,
  };
}

