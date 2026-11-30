// 展示提取层：只做人话摘要，不改原始数据。原始JSON永远可以从折叠入口取证。
import { messagesOf, roleOf, contentText, recordText } from "../api/realData";
import type { SemanticStep } from "../api/realData";
import type { Observation } from "./data";

export type ExtractedText = {
  text: string;
  /** 正文本身是结构化JSON（或无消息结构），UI提示按结构展示。 */
  structured: boolean;
  /** 没找到目标消息，text为回退摘要。 */
  fallback?: boolean;
};

function readableContent(content: unknown): ExtractedText {
  if (typeof content === "string") {
    const trimmed = content.trim();
    if (
      (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]"))
    ) {
      try {
        return { text: JSON.stringify(JSON.parse(trimmed), null, 2), structured: true };
      } catch {
        /* 不是合法JSON，按普通文本展示。 */
      }
    }
    return { text: content.trim(), structured: false };
  }
  if (content == null) return { text: "", structured: false };
  return { text: recordText(content), structured: true };
}

function messageContent(m: Record<string, unknown>): unknown {
  return m.content ?? (m.kwargs as Record<string, unknown> | undefined)?.content;
}

/** L1 用户请求：messages取最后一条user；无messages回退结构化摘要，不硬造。 */
export function userRequestText(rawInput: unknown): ExtractedText {
  const messages = messagesOf(rawInput);
  if (messages?.length) {
    const user = [...messages].reverse().find((m) => roleOf(m) === "user");
    if (user) return readableContent(messageContent(user));
  }
  if (rawInput == null) return { text: "", structured: false };
  if (typeof rawInput === "string") return readableContent(rawInput);
  return { text: recordText(rawInput), structured: true, fallback: true };
}

/** L1 最终回复：最后一条assistant（第一条常是开场白）；无assistant给回退。 */
export function finalReplyText(rawOutput: unknown): ExtractedText {
  const messages = messagesOf(rawOutput);
  if (messages?.length) {
    const assistant = [...messages]
      .reverse()
      .find((m) => roleOf(m) === "assistant");
    if (assistant) {
      const r = readableContent(messageContent(assistant));
      if (r.text) return r;
    }
  }
  if (rawOutput == null)
    return { text: "未记录最终输出。", structured: false, fallback: true };
  const text = typeof rawOutput === "string" ? rawOutput : contentText(rawOutput);
  return {
    text: text || recordText(rawOutput),
    structured: typeof rawOutput !== "string",
    fallback: true,
  };
}

const DIGEST_LIMIT = 80;
const clip = (text: string) =>
  text.length > DIGEST_LIMIT ? text.slice(0, DIGEST_LIMIT) + "…" : text;

/** L2 事件清单的一句话摘要：按记录类型与输出形态分派。 */
export function recordDigest(o: Observation | undefined): string {
  if (!o) return "记录缺失";
  const out = o.output;
  if (out == null) return "无独立输出记录";
  if (o.type === "GENERATION") {
    const messages = messagesOf(out);
    const single =
      messages?.find((m) => roleOf(m) === "assistant") ??
      (out && typeof out === "object" && "role" in (out as object)
        ? (out as Record<string, unknown>)
        : null);
    const content = single ? messageContent(single) : out;
    const text = typeof content === "string" ? content.trim() : contentText(content);
    return text ? clip(text) : "输出为空";
  }
  if (out && typeof out === "object" && !Array.isArray(out)) {
    const rec = out as Record<string, unknown>;
    if (Array.isArray(rec.skills_metadata))
      return `注入 ${rec.skills_metadata.length} 个 skill 元数据`;
    const messages = messagesOf(out);
    if (messages?.length) {
      const last = messages[messages.length - 1];
      const text = contentText(messageContent(last)).trim();
      return text ? clip(text) : `${messages.length} 条消息`;
    }
    const keys = Object.keys(rec);
    return keys.length ? clip(keys.join("、")) : "结构化输出";
  }
  if (typeof out === "string") return out.trim() ? clip(out.trim()) : "输出为空";
  return clip(contentText(out));
}

export type BreakdownRow = {
  key: string;
  label: string;
  hint: string;
  count: number;
};

/**
 * 埋点构成：把原始 Observation 按用户能懂的类别分组。
 * 分类顺序即展示顺序；总数恒等于埋点数，不丢不重。
 */
export function observationBreakdown(
  observations: Observation[],
): BreakdownRow[] {
  const groups: Record<string, number> = {};
  const bump = (key: string) => (groups[key] = (groups[key] ?? 0) + 1);
  for (const o of observations) {
    const name = o.name ?? "";
    if (o.type === "GENERATION") bump("model");
    else if (o.type === "TOOL") bump("tool");
    else if (/Middleware\.|\.before_|\.after_/.test(name)) bump("framework");
    else if (name === "model" || name === "tools") bump("wrapper");
    else if ((o as { isRootObservation?: boolean }).isRootObservation)
      bump("overview");
    else bump("other");
  }
  const defs: BreakdownRow[] = [
    { key: "overview", label: "运行整体", hint: "整次请求的入口记录：用户请求与最终回复", count: 0 },
    { key: "model", label: "模型调用", hint: "真正调用大模型的地方，含输入提示词与产出", count: 0 },
    { key: "tool", label: "工具执行", hint: "模型决定执行的动作，如查询状态、读取文件", count: 0 },
    { key: "framework", label: "框架处理", hint: "运行前后自动执行的中间件（注入技能、跟踪线程等），毫秒级", count: 0 },
    { key: "wrapper", label: "环节容器", hint: "把模型调用或工具执行包起来的框架节点，内容在子记录里", count: 0 },
    { key: "other", label: "其他记录", hint: "未归入以上类别的埋点，保留原文可查", count: 0 },
  ];
  return defs
    .map((d) => ({ ...d, count: groups[d.key] ?? 0 }))
    .filter((d) => d.count > 0);
}

/** 左树步骤副标题：本步实际动作，替代通用话术。 */
export function stepActionLabel(step: SemanticStep): string {
  if (!step.actions.length) return "最终回复";
  const counts = new Map<string, number>();
  for (const a of step.actions)
    counts.set(a.name, (counts.get(a.name) ?? 0) + 1);
  const parts = [...counts.entries()].map(([name, n]) => {
    const action = step.actions.find((a) => a.name === name)!;
    if (action.skillLoad) return `${name} · SKILL.md`;
    if (action.child) return `${name} → ${action.child.name}`;
    return n > 1 ? `${name} ×${n}` : name;
  });
  return parts.join("、");
}
