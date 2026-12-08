import { normalizeAssistPreviewText } from "./assist-preview-text.mjs";

function asString(value) {
  return value == null ? "" : String(value);
}

/**
 * 各判断节点共用的「本步背景」：本轮任务 + 本步输出摘要。
 * 只帮助理解本步在干什么；不替代本节点材料，也不等于「问题与预期」。
 */
export function summarizeStepBackground({
  inputBreakdown = null,
  stepOutput = null,
} = {}) {
  const taskItem = inputBreakdown?.task;
  const taskText =
    taskItem && !taskItem.empty ? normalizeAssistPreviewText(taskItem.text) : "";
  const task = taskText
    ? {
        text: taskText,
        sourcePath: asString(taskItem.sourcePath).trim() || undefined,
      }
    : null;

  const decisions = Array.isArray(stepOutput?.decisions)
    ? stepOutput.decisions
        .map((item) => ({
          name: asString(item?.name).trim(),
          argsText: asString(item?.argsText).trim(),
        }))
        .filter((item) => item.name)
    : [];
  const outputText =
    stepOutput && !stepOutput.empty
      ? normalizeAssistPreviewText(stepOutput.text)
      : "";

  return {
    task,
    stepOutput: {
      empty: !decisions.length && !outputText,
      text: outputText || "",
      decisions,
    },
    priorStepCount: Array.isArray(inputBreakdown?.priorSteps)
      ? inputBreakdown.priorSteps.length
      : 0,
    earlierTurnCount: Array.isArray(inputBreakdown?.earlierTurns)
      ? inputBreakdown.earlierTurns.length
      : 0,
  };
}

export function formatStepBackgroundJson(stepBackground) {
  return JSON.stringify(
    stepBackground ||
      summarizeStepBackground({}),
    null,
    2,
  );
}

/** 插入 user 模板：上游结论之后、本节点材料之前 */
export const STEP_BACKGROUND_USER_SECTION = `## 本步背景（通用只读）
说明：「问题与预期」是排查简述，不等于本轮用户原话。本块仅帮助理解本步在干什么；不替代下方本节点材料，也不在本题里重评输入齐全。
{{stepBackgroundJson}}
`;

export function withStepBackground(materials = {}, stepBackground) {
  const background =
    stepBackground ||
    materials?.stepBackground ||
    summarizeStepBackground({});
  return { ...materials, stepBackground: background };
}
