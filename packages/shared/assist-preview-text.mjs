import { contentText, messagesOf, recordText } from "./read-message.mjs";

function looksLikeJsonText(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return false;
  const start = trimmed[0];
  const end = trimmed[trimmed.length - 1];
  return (
    (start === "{" && end === "}") ||
    (start === "[" && end === "]") ||
    (start === '"' && end === '"')
  );
}

function messagePayload(message) {
  if (!message || typeof message !== "object") return null;
  if ("content" in message) return message.content;
  if (message.kwargs && typeof message.kwargs === "object" && "content" in message.kwargs) {
    return message.kwargs.content;
  }
  if (message.data && typeof message.data === "object" && "content" in message.data) {
    return message.data.content;
  }
  return null;
}

/**
 * 解开工具/模型输出里「JSON 字符串套 JSON」造成的多余转义，不截断、不改字段名。
 * 优先抽 messages/content 正文；抽不到再用单层紧凑 JSON，避免 \\\" 多层转义。
 */
export function normalizeAssistPreviewText(value) {
  let current = value;

  for (let depth = 0; depth < 6; depth += 1) {
    if (current == null) return "";

    if (typeof current === "string") {
      const trimmed = current.trim();
      if (!trimmed) return "";
      if (!looksLikeJsonText(trimmed)) {
        return trimmed.replace(/\s+/g, " ").trim();
      }
      try {
        current = JSON.parse(trimmed);
        continue;
      } catch {
        return trimmed.replace(/\s+/g, " ").trim();
      }
    }

    const typedMessages = messagesOf(current);
    const rawMessages =
      typedMessages ??
      (current &&
      typeof current === "object" &&
      !Array.isArray(current) &&
      Array.isArray(current.messages)
        ? current.messages.filter((item) => item && typeof item === "object")
        : null);
    if (rawMessages?.length) {
      const parts = rawMessages.map(messagePayload).filter((part) => part != null);
      if (parts.length === 1) {
        current = parts[0];
        continue;
      }
      if (parts.length > 1) {
        current = parts[parts.length - 1];
        continue;
      }
    }

    if (typeof current === "object") {
      if (!Array.isArray(current) && "content" in current) {
        const keys = Object.keys(current);
        if (
          keys.every((key) =>
            ["content", "tool_call_id", "name", "role", "type", "id"].includes(key),
          )
        ) {
          current = current.content;
          continue;
        }
      }

      const prose = contentText(current).trim();
      if (prose && prose !== recordText(current)) {
        current = prose;
        continue;
      }

      return JSON.stringify(current);
    }

    return String(current).replace(/\s+/g, " ").trim();
  }

  if (current == null) return "";
  if (typeof current === "string") return current.replace(/\s+/g, " ").trim();
  if (typeof current === "object") return JSON.stringify(current);
  return String(current).replace(/\s+/g, " ").trim();
}

/** Evidence retains every provided message; the preview helper may choose the latest. */
export function normalizeAssistEvidenceText(value) {
  let current=value;
  for(let depth=0;depth<6;depth++){
    if(typeof current==='string'&&looksLikeJsonText(current)){
      try{current=JSON.parse(current);continue;}catch{/* Plain text below. */}
    }
    const messages=messagesOf(current)??(current&&typeof current==='object'&&Array.isArray(current.messages)?current.messages:null);
    if(messages?.length){
      const parts=messages.map(messagePayload).filter(part=>part!=null);
      if(parts.length>1)return parts.map(normalizeAssistEvidenceText).filter(Boolean).join('\n\n');
      if(parts.length===1){current=parts[0];continue;}
    }
    return normalizeAssistPreviewText(current);
  }
  return typeof current==='string'?current:JSON.stringify(current??'');
}
