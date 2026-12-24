// 字段适配：把不同来源（Langfuse 原生 / OpenTelemetry 元数据 / LangGraph 包装）的观测
// 归一为统一事实。这里只解释字段，不决定段、步骤或证据归属。
import { messagesOf, roleOf, contentText } from "../message-text.mjs";
import { recordKeyOf } from "@agent-optimize/shared/trace-semantic.mjs";

const MIDDLEWARE = /\.(before|after)_(agent|model)$|Middleware\./;

function parseIo(value) {
  if (typeof value !== "string") return value;
  const trimmed = value.trimStart();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[") && !trimmed.startsWith('"')) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function normalizeCall(call) {
  if (!call || typeof call !== "object") return null;
  const name = call.name ?? call.function?.name;
  if (!name) return null;
  let args = call.args ?? call.function?.arguments ?? call.input;
  if (typeof args === "string") {
    try {
      args = JSON.parse(args);
    } catch {
      // 保留原始文本，交由展示层阅读。
    }
  }
  const id = call.id ?? call.tool_call_id ?? call.callId;
  return { ...call, id: id == null ? undefined : String(id), name: String(name), args };
}

function callsFromMessage(message) {
  const direct = message?.tool_calls ?? message?.kwargs?.tool_calls;
  if (Array.isArray(direct)) return direct.map(normalizeCall).filter(Boolean);
  return [];
}

function callsFromOutput(output) {
  if (!output || typeof output !== "object") return [];
  if (Array.isArray(output.tool_calls)) return output.tool_calls.map(normalizeCall).filter(Boolean);
  const messages = messagesOf(output);
  for (let i = messages.length - 1; i >= 0; i--) {
    const calls = callsFromMessage(messages[i]);
    if (calls.length) return calls;
  }
  return [];
}

function inlineCallsFromInput(input) {
  if (!Array.isArray(input)) return [];
  return input
    .filter((call) => call && typeof call === "object" && (call.type === "tool_call" || (call.name && "args" in call)))
    .map(normalizeCall)
    .filter(Boolean);
}

function callIdOf(observation, input, output) {
  const direct = input?.tool_call_id ?? output?.tool_call_id ?? observation?.metadata?.tool_call_id;
  if (typeof direct === "string" && direct) return direct;
  for (const value of [input, output]) {
    for (const message of messagesOf(value)) {
      const id = message?.tool_call_id ?? message?.kwargs?.tool_call_id;
      if (typeof id === "string" && id) return id;
    }
  }
  return null;
}

function resultMessagesOf(output) {
  const out = [];
  if (!output || typeof output !== "object") return out;
  const visit = (value) => {
    for (const message of messagesOf(value)) {
      const id = message?.tool_call_id ?? message?.kwargs?.tool_call_id;
      if (typeof id === "string" && id) out.push({ callId: id, content: contentText(message.content ?? message.kwargs?.content ?? message.data?.content) });
      else if (roleOf(message) === "tool") out.push({ callId: null, content: contentText(message.content) });
    }
  };
  visit(output);
  if (!out.length && typeof output.content === "string") {
    const id = output.tool_call_id ?? null;
    if (id) out.push({ callId: String(id), content: output.content });
  }
  return out;
}

export function opName(observation) {
  const metadata = observation?.metadata;
  return metadata && typeof metadata === "object" ? String(metadata["gen_ai.operation.name"] ?? "") : "";
}

export function isMiddleware(observation) {
  return MIDDLEWARE.test(String(observation?.name ?? ""));
}

export function explicitSegmentKind(observation) {
  const op = opName(observation);
  if (op === "invoke_agent") return "agent";
  if (op === "invoke_workflow") return "workflow";
  if (isMiddleware(observation)) return null;
  if (observation?.type === "AGENT") return "agent";
  return null;
}

export function isChatRole(observation) {
  if (isMiddleware(observation)) return false;
  return observation?.type === "GENERATION" || opName(observation) === "chat";
}

export function isActionRole(observation) {
  if (isMiddleware(observation)) return false;
  return observation?.type === "TOOL" || opName(observation) === "execute_tool";
}

export function normalizeFacts(observations, options = {}) {
  const list = Array.isArray(observations) ? observations : [];
  const traceId = String(options.traceId ?? list.find((row) => row?.traceId)?.traceId ?? "");
  return list.map((raw, index) => {
    const id = String(raw?.id ?? `observation-${index}`);
    const input = parseIo(raw?.input);
    const output = parseIo(raw?.output);
    const key = recordKeyOf(raw?.traceId ?? traceId, id);
    const start = Number.isFinite(Date.parse(raw?.startTime)) ? Date.parse(raw.startTime) : null;
    const end = Number.isFinite(Date.parse(raw?.endTime)) ? Date.parse(raw.endTime) : start;
    const calls = callsFromOutput(output);
    const inlineCalls = inlineCallsFromInput(input);
    const callId = callIdOf(raw, input, output);
    const middleware = isMiddleware(raw);
    return {
      key,
      traceId: String(raw?.traceId ?? traceId),
      observationId: id,
      parentObservationId: raw?.parentObservationId == null ? null : String(raw.parentObservationId),
      sourceType: String(raw?.type ?? ""),
      name: String(raw?.name ?? ""),
      level: String(raw?.level ?? "DEFAULT"),
      statusMessage: String(raw?.statusMessage ?? ""),
      isRootObservation: raw?.isRootObservation === true,
      startTime: raw?.startTime ?? "",
      endTime: raw?.endTime ?? null,
      startMs: start,
      endMs: end,
      metadata: raw?.metadata && typeof raw.metadata === "object" ? raw.metadata : {},
      input,
      output,
      op: opName(raw),
      middleware,
      explicitKind: explicitSegmentKind(raw),
      isChat: isChatRole(raw),
      isAction: isActionRole(raw),
      calls,
      inlineCalls,
      callId,
      results: resultMessagesOf(output),
      rawIndex: index,
    };
  });
}
