import type {
  WorkspaceSegment,
  Execution,
} from '@agent-optimize/shared/trace-workspace.mjs';
import { messageContent } from '@agent-optimize/shared/trace-workspace.mjs';
import { parsePayload } from '@agent-optimize/shared/step-reading.mjs';
import { contentText, recordText } from "../../api/realData";

export function TraceValue({ value }: { value: unknown }) {
  if (value == null) return <p className="tw-empty">未记录</p>;
  return (
    <pre className="tw-value">
      {typeof value === "string" ? value : recordText(value)}
    </pre>
  );
}
export function ScopeLink({
  group,
  caller,
  onEnter,
}: {
  group: WorkspaceSegment;
  caller: string;
  onEnter: (id: string, caller: string) => void;
}) {
  return (
    <button
      className="tw-scope-link"
      onClick={() => onEnter(group.id, caller)}
      title={`运行记录 ${group.containerId}`}
    >
      <span className="tw-tag">
        {group.kind === "agent" ? "Agent" : "Workflow"}
      </span>
      <span>{group.name}</span>
      <small>{group.steps.length} 步</small>
      <span>进入 ›</span>
    </button>
  );
}

export function preview(value: string, limit = 72) {
  const flat = value.replace(/\s+/g, " ").trim();
  if (!flat) return "（正文为空）";
  return flat.length > limit ? flat.slice(0, limit) + "…" : flat;
}

export function executionValue(execution: Execution) {
  let value = execution.result
    ? contentText(messageContent(execution.result))
    : execution.directOutput;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      /* 非 JSON 文本保持原样。 */
    }
  }
  const envelope =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  if (
    envelope &&
    typeof envelope.content === "string" &&
    Object.keys(envelope).every((key) => ["content", "tool_call_id"].includes(key))
  )
    return envelope.content;
  return value ?? null;
}

export function Payload({ value, empty }: { value: unknown; empty: string }) {
  const parsed = parsePayload(value);
  if (parsed.kind === "empty") return <p className="tw-empty">{empty}</p>;
  if (parsed.kind === "text") return <p className="tw-prose">{parsed.text}</p>;
  if (parsed.kind === "invalid")
    return (
      <>
        <p className="tw-muted">这段返回不是 JSON</p>
        <TraceValue value={parsed.raw} />
      </>
    );
  return (
    <div className="tw-payload">
      <TraceValue value={parsed.data} />
    </div>
  );
}
