import {fillAssistTemplate} from "./assist-template.mjs";
import { parseSourceReferences } from "./assist-sources.mjs";
import { extractJsonObject } from "./assist-locate-trace.mjs";

export const ASSIST_VERDICT_SCHEMA_VERSION = 3;

const ANSWERS = new Set(["yes", "no", "unknown", "na"]);

function asString(value) {
  return value == null ? "" : String(value);
}

/**
 * 统一解析七节点 Assist 输出。兼容旧 gate / assembly；忽略 evidence/checks/confidence/notes。
 * @param {unknown} raw
 * @param {{
 *   nodeId?: string,
 *   allowNa?: boolean,
 *   requireSelectionFault?: boolean,
 *   schemaVersion?: number,
 * }} [options]
 */
export function parseAssistVerdict(raw, options = {}) {
  const {
    nodeId = "",
    allowNa = true,
    requireSelectionFault = false,
    schemaVersion = ASSIST_VERDICT_SCHEMA_VERSION,
  } = options;

  const data = typeof raw === "string" ? extractJsonObject(raw) : raw;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "模型返回无法解析为 JSON 对象。" };
  }

  if (data.version != null && (![1, 2, 3].includes(Number(data.version)) || !Number.isInteger(Number(data.version)))) return {ok:false,error:"模型返回的 version 不受支持。"};
  if (data.reason != null && typeof data.reason !== "string") return {ok:false,error:"reason 必须是文字。"};
  if (data.askUser != null && typeof data.askUser !== "string") return {ok:false,error:"askUser 必须是文字或 null。"};
  const decision = asString(
    data.decision ?? data.gate ?? data.assembly ?? data.history,
  ).trim();
  if (!ANSWERS.has(decision)) {
    return {
      ok: false,
      error: allowNa
        ? "模型返回的 decision 无效（需要 yes / no / unknown / na）。"
        : "模型返回的 decision 无效（需要 yes / no / unknown）。",
    };
  }
  if (!allowNa && decision === "na") {
    return {
      ok: false,
      error: "本节点不接受 decision=na。",
    };
  }

  let selectionFault = null;
  const faultRaw = asString(data.selectionFault ?? data.fault).trim();
  if (requireSelectionFault && decision === "no") {
    if (faultRaw !== "skill" && faultRaw !== "tool") {
      return {
        ok: false,
        error: "decision=no 时必须给出 selectionFault（skill 或 tool）。",
      };
    }
    selectionFault = faultRaw;
  } else if (faultRaw === "skill" || faultRaw === "tool") {
    selectionFault = faultRaw;
  }

  const askUser =
    data.askUser == null || data.askUser === ""
      ? null
      : asString(data.askUser).trim();
  const reason = asString(data.reason).trim();
  if (!askUser && !reason) {
    return { ok: false, error: "模型未给出 reason，无法写入判断依据。" };
  }

  const value = {
    version: Number(data.version) || schemaVersion,
    decision,
    reason,
    selectionFault:
      requireSelectionFault || nodeId === "H3" ? selectionFault : null,
    askUser,
    ...(data.references === undefined ? {} : { references: parseSourceReferences(data.references) }),
  };

  return { ok: true, value };
}

/**
 * @param {Array<{ index?: number, loop?: number | { index?: number, title?: string, owner?: string }, label?: string, title?: string, agentName?: string, owner?: string }>} steps
 * @param {number|string} currentIndex
 */
export function buildTraceStepsJson(steps = [], currentIndex = "") {
  const current = Number(currentIndex);
  const list = Array.isArray(steps) ? steps : [];
  return list.map((step, i) => {
    const loop = step.loop && typeof step.loop === "object" ? step.loop : null;
    const index = Number(step.index ?? loop?.index ?? step.loop ?? i + 1) || i + 1;
    return {
      index,
      label: asString(step.label ?? step.title ?? loop?.title).trim() || `步骤 ${index}`,
      agentName: asString(step.agentName ?? step.owner ?? loop?.owner).trim() || undefined,
      isCurrent: Number.isFinite(current) ? index === current : false,
    };
  });
}

/**
 * 同 Session 邻 Trace 结构名册（无正文）。
 * @param {Array<{ id?: string, traceId?: string, time?: string, timestamp?: string, createdAt?: string, stepCount?: number, loopCount?: number, generationCount?: number }>} sessionTraces
 * @param {string} currentTraceId
 * @param {{ before?: number, after?: number }} [opts]
 */
export function buildSessionNeighborsJson(
  sessionTraces = [],
  currentTraceId = "",
  opts = {},
) {
  const before = Math.max(0, Number(opts.before ?? 2));
  const after = Math.max(0, Number(opts.after ?? 2));
  const currentId = asString(currentTraceId).trim();
  const list = (Array.isArray(sessionTraces) ? sessionTraces : [])
    .map((item, index) => {
      const traceId = asString(item.id ?? item.traceId).trim();
      if (!traceId) return null;
      const time = asString(
        item.time ?? item.timestamp ?? item.createdAt ?? "",
      ).trim();
      const stepCount =
        Number(item.stepCount ?? item.loopCount ?? item.generationCount) || 0;
      return { traceId, time, stepCount, _order: index };
    })
    .filter(Boolean);

  const currentPos = list.findIndex((item) => item.traceId === currentId);
  if (currentPos < 0) {
    return list.slice(0, before + after).map(({ traceId, time, stepCount }) => ({
      traceId,
      time,
      relative: "before",
      stepCount,
    }));
  }

  const prev = list.slice(Math.max(0, currentPos - before), currentPos).map(
    ({ traceId, time, stepCount }) => ({
      traceId,
      time,
      relative: "before",
      stepCount,
    }),
  );
  const next = list
    .slice(currentPos + 1, currentPos + 1 + after)
    .map(({ traceId, time, stepCount }) => ({
      traceId,
      time,
      relative: "after",
      stepCount,
    }));
  return [...prev, ...next];
}

/**
 * @param {Array<{ nodeId: string, label?: string, decision: string, reason: string, selectionFault?: string }>} items
 */
export function formatCascadePriorJson(items = []) {
  const list = Array.isArray(items) ? items : [];
  return list.map((item) => {
    const row = {
      nodeId: asString(item.nodeId).trim(),
      label: asString(item.label).trim() || undefined,
      decision: asString(item.decision).trim(),
      reason: asString(item.reason).trim().slice(0, 160),
    };
    const fault = asString(item.selectionFault).trim();
    if (fault === "skill" || fault === "tool") {
      row.selectionFault = fault;
    }
    return row;
  });
}

/** 步骤一览压成一行：当前第 x/y 步 · 名称 */
export function formatTraceStepsBrief(traceStepsJson = [], stepIndex = "", stepCount = "") {
  if (typeof traceStepsJson === "string") {
    const text = traceStepsJson.trim();
    return text || "（无步骤信息）";
  }
  const list = Array.isArray(traceStepsJson) ? traceStepsJson : [];
  const current =
    list.find((step) => step?.isCurrent) ||
    list.find((step) => Number(step?.index) === Number(stepIndex));
  const total = Number(stepCount) || list.length || "—";
  const index = current?.index ?? (asString(stepIndex).trim() || "—");
  const label = asString(current?.label).trim();
  const agent = asString(current?.agentName).trim();
  const detail = [label, agent ? `（${agent}）` : ""].filter(Boolean).join("");
  return detail
    ? `当前第 ${index}/${total} 步 · ${detail}`
    : `当前第 ${index}/${total} 步`;
}

/** 邻 Trace 名册压成一行：只说明前后还有几条，不塞 id/正文 */
export function formatSessionNeighborsBrief(sessionNeighborsJson = []) {
  if (typeof sessionNeighborsJson === "string") {
    const text = sessionNeighborsJson.trim();
    return text || "同 Session 无其他 Trace";
  }
  const list = Array.isArray(sessionNeighborsJson) ? sessionNeighborsJson : [];
  if (!list.length) return "同 Session 无其他 Trace";
  const before = list.filter((item) => item?.relative === "before").length;
  const after = list.filter((item) => item?.relative === "after").length;
  const parts = [];
  if (before) parts.push(`前 ${before} 条`);
  if (after) parts.push(`后 ${after} 条`);
  return `同 Session 另有 ${list.length} 条 Trace${
    parts.length ? `（${parts.join("、")}）` : ""
  }（无正文，仅位置参考）`;
}

/** 情境公共占位符填入值。 */
export function buildContextVars({
  sessionId = "",
  traceId = "",
  stepLabel = "",
  stepIndex = "",
  stepCount = "",
  observationName = "",
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
  criteriaText = "",
} = {}) {
  const prior =
    typeof cascadePriorJson === "string"
      ? cascadePriorJson
      : JSON.stringify(cascadePriorJson ?? [], null, 2);
  return {
    sessionId: asString(sessionId).trim() || "（未记录）",
    traceId: asString(traceId).trim() || "（未填写）",
    stepLabel: asString(stepLabel).trim() || "（未填写）",
    stepIndex: asString(stepIndex).trim() || "—",
    stepCount: asString(stepCount).trim() || "—",
    observationName: asString(observationName).trim() || "（未记录）",
    tracePositionText: formatTraceStepsBrief(traceStepsJson, stepIndex, stepCount),
    traceStepsJson: formatTraceStepsBrief(traceStepsJson, stepIndex, stepCount),
    sessionNeighborsText: formatSessionNeighborsBrief(sessionNeighborsJson),
    sessionNeighborsJson: formatSessionNeighborsBrief(sessionNeighborsJson),
    cascadePriorJson: prior || "[]",
    criteriaText: asString(criteriaText).trim(),
  };
}

export const fillTemplate = fillAssistTemplate;

/** localStorage 提示词：version < expected 则回退默认。 */
export function readVersionedPromptConfig(
  storage,
  key,
  { system, userTemplate, schemaVersion },
) {
  try {
    const raw = storage?.getItem?.(key);
    if (!raw) {
      return { system, userTemplate, source: "default" };
    }
    const data = JSON.parse(raw);
    const storedVersion = Number(data.version) || 0;
    if (storedVersion < Math.min(2, schemaVersion)) {
      return { system, userTemplate, source: "default" };
    }
    const nextSystem = asString(data.system).trim();
    const nextUser = asString(data.userTemplate).trim();
    if (!nextSystem || !nextUser) {
      return { system, userTemplate, source: "default" };
    }
    return { system: nextSystem, userTemplate: nextUser, source: "local" };
  } catch {
    return { system, userTemplate, source: "default" };
  }
}

export function writeVersionedPromptConfig(
  storage,
  key,
  { system, userTemplate, schemaVersion },
) {
  storage.setItem(
    key,
    JSON.stringify({
      version: schemaVersion,
      system: asString(system).trim(),
      userTemplate: asString(userTemplate).trim(),
      updatedAt: new Date().toISOString(),
    }),
  );
}
