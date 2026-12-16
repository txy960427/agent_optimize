// 时间线页步骤纯函数：位置命名 / 步骤代号 / Skill 标签 / 文本裁剪
// （自组件内移出）与辅助定位步骤摘要 / 耗时格式化（自模块尾移出）。
// 自 TraceTimeline.tsx 移出（等级 4 · 阶段 3 步骤 3.2B，只移动不改写）；
// 函数体与移出前逐字一致（组件内四函数仅整体去一层缩进），
// 由 tmp/tts-proof.mjs 字节证明与 tmp/tts-smoke.mjs 冒烟钉死。
import type { WorkspacePosition } from '@agent-optimize/shared/trace-workspace.mjs';
import {
  actualOutputText,
  callName,
  toolCalls,
} from '@agent-optimize/shared/trace-workspace.mjs';
import type { AssistStepSummary } from '@agent-optimize/shared/assist-locate-step.mjs';
import { normalizeAssistPreviewText } from '@agent-optimize/shared/assist-locate-step.mjs';
import { contentText, recordText } from "../../api/realData";

function names(position: WorkspacePosition) {
  return (
    position.rawName ||
    position.executions.map((e) => e.name).join("、") ||
    position.models
      .flatMap((model) => toolCalls(model.output).map(callName))
      .map((name) => "请求 " + name)
      .join("、") ||
    (position.models.length ? "模型调用" : "未记录动作名称")
  );
}

export function stepCode(position: WorkspacePosition) {
  const text = names(position);
  if (
    !text ||
    text === position.title ||
    text === "未记录动作名称" ||
    text === "模型调用"
  )
    return "";
  return text;
}

export function skillLabel(position: WorkspacePosition) {
  const followed =
    "followsSkill" in position.source && position.source.followsSkill
      ? String(position.source.followsSkill)
      : "";
  const ids = [
    ...new Set(
      [followed, ...position.skillReads.map((skill) => skill.skillId)].filter(
        Boolean,
      ),
    ),
  ];
  return ids.join("、");
}

export function clipLine(text: string, limit = 42, empty = "未提取到文本") {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return empty;
  return flat.length > limit ? flat.slice(0, limit) + "…" : flat;
}

export function buildAssistSteps(
  steps: WorkspacePosition[],
  byId: Map<string, { level?: string; name?: string }>,
): AssistStepSummary[] {
  return steps.map((step, index) => {
    const start = Date.parse(step.source?.startTime);
    const end = Date.parse(step.source?.endTime ?? "");
    const durationMs =
      Number.isFinite(start) && Number.isFinite(end) && end >= start
        ? end - start
        : null;
    const toolNames = (step.executions ?? [])
      .map((execution) => execution.name)
      .filter(Boolean);
    const textPreview = normalizeAssistPreviewText(
      actualOutputText(step.models?.[0]),
    );
    const handoffPreview = (step.executions ?? [])
      .map((execution) => {
        const raw = execution.record?.output;
        if (raw == null) return "";
        // 先抽正文，再解开嵌套 JSON 字符串，避免 \\\" 多层转义
        const readable = normalizeAssistPreviewText(
          contentText(raw).trim() || recordText(raw),
        );
        if (!readable) return "";
        const toolName = String(execution.name || "").trim();
        return toolName ? `${toolName}: ${readable}` : readable;
      })
      .filter(Boolean)
      .join(" | ");
    const errorCount = (step.ids ?? []).filter((id) => {
      const level = byId.get(id)?.level;
      return level === "ERROR" || level === "WARNING";
    }).length;
    return {
      index: index + 1,
      positionKey: step.key,
      kind: String(step.kind ?? ""),
      name: toolNames[0] || step.rawName || step.title || `步骤 ${index + 1}`,
      durationMs,
      errorCount,
      toolNames,
      textPreview,
      handoffPreview,
    };
  });
}

export function seconds(position: WorkspacePosition) {
  const start = Date.parse(position.source?.startTime),
    end = Date.parse(position.source?.endTime ?? "");
  return Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? ((end - start) / 1000).toFixed(2) + " s"
    : "耗时未记录";
}
