import { contentText, roleOf } from "./read-message.mjs";
import { classifyInput, messageContent } from "./trace-workspace.mjs";

const norm = (value) => String(value ?? "").replace(/\s+/g, " ").trim();

function marker(line) {
  const heading = line.match(/^#{1,6}\s+(.+?)\s*$/);
  if (heading) return { title: heading[1].trim(), rest: "" };
  const bracket = line.match(/^【([^】]+)】\s*(.*)$/);
  if (bracket) return { title: bracket[1].trim() || "未命名", rest: bracket[2] };
  // 英文 system prompt 常见 **标题** 独占一行
  const bold = line.match(/^\*\*(.+?)\*\*\s*$/);
  if (bold) return { title: bold[1].trim(), rest: "" };
  // 短标题行：首字母大写、无句号、不像正文
  const titled = line.match(/^([A-Z][A-Za-z0-9 /&-]{2,48})$/);
  if (titled && !/[.!?:,;]$/.test(titled[1])) {
    return { title: titled[1].trim(), rest: "" };
  }
  return null;
}

export function promptSections(text) {
  const source = String(text ?? "").replace(/\r\n/g, "\n").trim();
  if (!source) return [];
  const lines = source.split("\n");
  if (!lines.some((line) => marker(line.trim()))) {
    const firstAt = lines.findIndex((line) => line.trim());
    const first = lines[firstAt].trim();
    const rest = lines.slice(firstAt + 1).join("\n").trim();
    return rest
      ? [
          { title: first, body: first },
          { title: "其余原文", body: rest },
        ]
      : [{ title: first, body: first }];
  }
  const sections = [];
  let current = null;
  const push = () => {
    if (!current) return;
    current.body = current.body.trim();
    sections.push(current);
    current = null;
  };
  for (const line of lines) {
    const found = marker(line.trim());
    if (found) {
      push();
      current = { title: found.title, body: found.rest };
    } else if (!current) {
      if (line.trim()) current = { title: "上文", body: line };
    } else current.body += (current.body ? "\n" : "") + line;
  }
  push();
  return sections.filter((section) => section.title || section.body);
}

export function systemPromptText(input) {
  return classifyInput(input)
    .groups.system.map(({ message }) => contentText(messageContent(message)))
    .filter((part) => part.trim())
    .join("\n\n");
}

export function systemSections(input) {
  return promptSections(systemPromptText(input));
}

function definitionNode(raw) {
  const content = messageContent(raw);
  const node = content && typeof content === "object" ? content : raw;
  const fn = node?.function && typeof node.function === "object" ? node.function : node;
  return {
    name: String(fn?.name ?? node?.name ?? "").trim(),
    description: String(fn?.description ?? node?.description ?? "").trim(),
    parameters: fn?.parameters ?? fn?.input_schema ?? node?.parameters ?? node?.input_schema ?? null,
  };
}

export function toolCatalog(input) {
  const { groups, externalDefinitions } = classifyInput(input);
  const seen = new Set();
  return [...groups.definitions.map(({ message }) => definitionNode(message)), ...externalDefinitions.map(definitionNode)].filter((item) => {
    if (!item.name || seen.has(item.name)) return false;
    seen.add(item.name);
    return true;
  });
}

export function definitionFor(catalog, name) {
  return catalog.find((item) => item.name === name) ?? null;
}

export function parameterNames(parameters) {
  const properties = parameters?.properties;
  return properties && typeof properties === "object" ? Object.keys(properties) : [];
}

export function skillHeading(text) {
  const source = String(text ?? "").trim();
  if (!source || source.startsWith("{") || source.startsWith("[")) return "";
  return promptSections(source)[0]?.title ?? "";
}

function callIdOf(message) {
  return message?.tool_call_id ?? message?.kwargs?.tool_call_id ?? "";
}

export function historyEntries(input, traceInput, earlier = []) {
  const { messages, groups } = classifyInput(input);
  const skip = new Set([...groups.system, ...groups.definitions].map(({ index }) => index));
  const users = groups.conversation.filter(({ message }) => roleOf(message) === "user");
  const lastUser = users.at(-1);
  if (lastUser && norm(contentText(messageContent(lastUser.message))) === norm(traceInput) && norm(traceInput))
    skip.add(lastUser.index);
  const stepsByCall = new Map();
  for (const step of earlier)
    for (const execution of step.executions ?? [])
      if (execution.call?.id && !stepsByCall.has(execution.call.id)) stepsByCall.set(execution.call.id, step.index);
  return messages.flatMap((message, index) => {
    if (skip.has(index)) return [];
    const role = roleOf(message);
    const text = contentText(messageContent(message)).trim();
    if (role === "assistant" && !text) return [];
    const callId = callIdOf(message);
    const stepIndex = callId ? stepsByCall.get(callId) : undefined;
    return [{
      label: role === "user" ? "用户" : role === "assistant" ? "模型" : role === "tool" ? "工具返回" : role,
      name: role === "tool" ? String(message.name ?? "").trim() : "",
      stepLabel: stepIndex ? `步骤 ${stepIndex} 的返回` : "",
      text,
    }];
  });
}

export function isBlankPayload(value) {
  if (value == null) return true;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return true;
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        return isBlankPayload(JSON.parse(trimmed));
      } catch {
        return false;
      }
    }
    return false;
  }
  if (Array.isArray(value)) return value.length === 0 || value.every(isBlankPayload);
  if (typeof value === "object") {
    const entries = Object.values(value);
    return entries.length === 0 || entries.every(isBlankPayload);
  }
  return false;
}

export function reasoningText(output) {
  if (!output || typeof output !== "object") return "";
  const bags = [output, output.kwargs, output.additional_kwargs, output.kwargs?.additional_kwargs, output.data];
  for (const bag of bags) {
    if (!bag || typeof bag !== "object") continue;
    for (const key of ["reasoning_content", "reasoning", "thinking"]) {
      const text = bag[key];
      if (typeof text === "string" && text.trim()) return text.trim();
    }
  }
  const content = output.content ?? output.kwargs?.content ?? output.data?.content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((part) => part && typeof part === "object" && ["thinking", "reasoning"].includes(String(part.type)))
    .map((part) => contentText(part.thinking ?? part.text ?? part.content))
    .filter((text) => text.trim())
    .join("\n")
    .trim();
}

export function parsePayload(value) {
  if (value == null || value === "") return { kind: "empty" };
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      try {
        const data = JSON.parse(trimmed);
        if (data && typeof data === "object") return { kind: "fields", data };
      } catch {
        return { kind: "invalid", raw: value };
      }
    }
    return { kind: "text", text: value };
  }
  if (typeof value === "object") return { kind: "fields", data: value };
  return { kind: "text", text: String(value) };
}
