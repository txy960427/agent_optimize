import { sourceOrigin, callFieldOrigins } from "./assist-sources.mjs";
import { normalizeAssistEvidenceText as normalizeAssistPreviewText } from "./assist-preview-text.mjs";
import {
  normalizeLocateIssue,
  requireLocateIssue,
} from "./assist-locate-trace.mjs";
import {
  formatStepBackgroundJson,
  summarizeStepBackground,
  withStepBackground,
} from "./assist-step-background.mjs";
import {
  ASSIST_VERDICT_SCHEMA_VERSION,
  buildContextVars,
  fillTemplate,
  parseAssistVerdict,
  readVersionedPromptConfig,
  writeVersionedPromptConfig,
} from "./assist-verdict.mjs";

export {
  extractJsonObject,
  normalizeLocateIssue,
  requireLocateIssue,
} from "./assist-locate-trace.mjs";

export const ASSIST_TOOL_SELECTION_PROMPT_KEY =
  "agent-tuning-assist-tool-selection-prompt";
export const ASSIST_TOOL_SELECTION_SCHEMA_VERSION = ASSIST_VERDICT_SCHEMA_VERSION;

export const DEFAULT_TOOL_SELECTION_CRITERIA_TEXT = `1. 意图：本步直连工具选用及顺序是否对准问题与预期。
2. 来源：偏差是否由直连工具源说明/目录描述引起；源说明与目录指引正确、模型仍选错 → 判是（选用对错留给模型判断题）。
3. 边界：无直连调用且不算问题，判是；Skill 选用及 Skill 点名工具链留给上一题；执行失败留给工具执行题；unknown 仅表示证据不足。`;

export const DEFAULT_TOOL_SELECTION_SYSTEM = `你是协助用户核对的助手。用户已定位到某条 Trace 的某一步。本题只答：直连工具选用及顺序是否合理？对照「问题与预期」与本步直连工具材料，给出可直接填入界面的建议。

# 概念

### 本题结论
直连工具选用及顺序是否合理？
- yes = 是：① 直连工具选用与顺序符合问题与预期，且与工具目录自洽；或 ② 本步无直连工具调用且不算问题（无直连可核，reason 写清）；或 ③ 源说明与目录指引正确、模型仍选错或该用没用（源说明无错，选用对错留给模型判断题）
- no = 否：直连工具源说明或目录描述有错（用途/边界/标识/参数写错、名实不符、指引矛盾），足以误导本步选用；判否必须指出源说明/目录里具体哪处错（否 → 工具）
- unknown = 证据不足：关键直连工具材料缺失或对不上，无法作是/否判断

# 怎么判断
1. 意图：直连工具选用及顺序是否对准问题与预期
2. 来源：对照工具目录，确认偏差是否由直连说明引起；说明与目录指引正确、模型仍选错 → 是
3. 边界：Skill 侧不在本题；执行失败另查；不得用 unknown 表示「去问模型」
口诀：只核直连选用与顺序；源说明没错不判否；无直连调用且不算问题判是；缺材料才证据不足。

# 本步只看
- 直连工具用途、边界或标识写错，导致选用偏差
- 直连调用之间顺序不合理
- 漏选/多选直连工具且可归因到目录或源说明

# 其他节点再看
- Skill 选用及 Skill 点名工具链（Skill 选用题）
- 工具执行失败、超时、返回空、能力缺口（工具执行题）
- 输入缺材料、装配问题
- 模型决策对错（模型判断题）；本题不折回模型

# 材料怎么读
0. 本步背景（通用只读）：本轮任务与本步输出摘要；「问题与预期」≠ 本轮用户原话
1. 直连选用：场景标记 + 直连调用列表（名称 / 入参）
2. 工具目录（直连相关）
情境只作位置参考。只根据下方材料里真实出现的内容作答。

# 排查步骤
1. 读懂问题与预期与情境索引。
2. 若场景标明无直连调用且不算问题 → yes（reason 写清「无直连可核」）。
3. 看直连选用顺序；对照工具目录。
4. 选定 decision（yes / no / unknown）。
5. 写 reason（建议 ≤160 字）；拿不准用 unknown 或 askUser 一句。

# 示例
工具目录把能力 A 的适用条件写反，实际直连选用了不符合任务的工具 → no
目录/源说明未讲清该用哪个直连工具，导致漏用或绕过 → no
说明与目录已写明该场景该用哪个工具、模型仍选错或没用 → yes（源说明无错，选用对错留给模型判断题）
本步无直连调用、仅 Skill 点名链 → yes（无直连可核，reason 写清）
直连选用正确但工具返回报错 → yes（执行另查）
直连材料残缺到无法判断 → unknown

# 输出格式
- 只输出一个 JSON 对象（不加说明文字或代码围栏）
- decision 只能是 yes / no / unknown
- selectionFault 恒为 null
- JSON 形状：

{
  "version": 3,
  "decision": "no",
  "reason": "一句话写入判断依据",
  "selectionFault": null,
  "askUser": null
}

灌入界面：decision→是/否/证据不足；reason→判断依据。`;

export const DEFAULT_TOOL_SELECTION_USER_TEMPLATE = `## 问题与预期
{{issueBrief}}

## 情境（轻量；正文在下方材料区）
### 索引
- sessionId：{{sessionId}}
- traceId：{{traceId}}
- stepLabel：{{stepLabel}}
- stepIndex / stepCount：{{stepIndex}} / {{stepCount}}
- observationName：{{observationName}}

### 本 Trace 位置
{{traceStepsJson}}

### 同 Session
{{sessionNeighborsJson}}

## 前序核对记录（上游已判定，只读）
{{cascadePriorJson}}

## 本步背景（通用只读）
说明：「问题与预期」是排查简述，不等于本轮用户原话。本块仅帮助理解本步在干什么；不替代下方本节点材料，也不在本题里重评输入齐全。
{{stepBackgroundJson}}

## 直连工具选用
- 场景：{{sceneText}}
- 选用顺序：{{selectionOrderCsv}}
- 摘要：
{{selectionJson}}

## 工具目录
- 本步用过：{{stepUsedToolsCsv}}
- 目录：
{{toolsCatalogJson}}`;

function asString(value) {
  return value == null ? "" : String(value);
}

function paramNote(parameters) {
  if (!Array.isArray(parameters) || !parameters.length) return "";
  return parameters
    .map((item) => {
      const name = asString(item?.name).trim();
      const detail = asString(item?.detail).trim();
      return detail ? `${name}:${detail}` : name;
    })
    .filter(Boolean)
    .join("；");
}

export function summarizeToolSelectionMaterials(selectionBreakdown = {}) {
  const scene = asString(selectionBreakdown.scene);
  const calls = Array.isArray(selectionBreakdown.calls)
    ? selectionBreakdown.calls.map((call, index) => ({
        index: index + 1,
        name: asString(call.name).trim() || "未命名",
        lane: call.lane || "direct",
        ...sourceOrigin(call),
        fieldOrigins: callFieldOrigins(call),
        argsText: asString(call.argsText),
      }))
    : [];
  const tools = Array.isArray(selectionBreakdown.tools)
    ? selectionBreakdown.tools
        .filter((item) => item && !item.empty)
        .map((item) => {
          const label = asString(item.label).trim();
          return {
            kind: item.kind === "skill" ? "skill" : "tool",
            label,
            text: normalizeAssistPreviewText(item.text),
            ...sourceOrigin(item),
            paramsNote: paramNote(item.parameters),
            ...(item.schema ? { schema: item.schema } : {}),
            usedInStep: !!item.usedInStep,
            usedInRound: !!item.usedInRound,
          };
        })
    : [];
  tools.sort(
    (left, right) =>
      Number(!!right.usedInStep) - Number(!!left.usedInStep) ||
      Number(!!right.usedInRound) - Number(!!left.usedInRound),
  );
  const stepUsedTools = [
    ...new Set([
      ...calls.map((item) => item.name).filter(Boolean),
      ...tools.filter((item) => item.usedInStep).map((item) => item.label),
    ]),
  ];
  return {
    selection: {
      scene: scene || "",
      hasSkill: !!selectionBreakdown.hasSkill,
      calls,
      empty: !calls.length,
    },
    tools,
    stepUsedTools,
  };
}

export function buildToolSelectionPrompt({
  issueBrief,
  sessionId = "",
  traceId = "",
  stepLabel = "",
  stepIndex = "",
  stepCount = "",
  observationName = "",
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
  criteriaText = DEFAULT_TOOL_SELECTION_CRITERIA_TEXT,
  materials,
  selectionBreakdown,
  inputBreakdown,
  stepOutput,
  stepBackground,
  system = DEFAULT_TOOL_SELECTION_SYSTEM,
  userTemplate = DEFAULT_TOOL_SELECTION_USER_TEMPLATE,
} = {}) {
  const background =
    stepBackground ||
    materials?.stepBackground ||
    summarizeStepBackground({ inputBreakdown, stepOutput });
  const summary = withStepBackground(
    materials || summarizeToolSelectionMaterials(selectionBreakdown || {}),
    background,
  );
  const context = buildContextVars({
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    traceStepsJson,
    sessionNeighborsJson,
    cascadePriorJson,
    criteriaText:
      asString(criteriaText).trim() || DEFAULT_TOOL_SELECTION_CRITERIA_TEXT,
  });
  const selectionJson = JSON.stringify(summary.selection ?? {}, null, 2);
  const toolsCatalogJson = JSON.stringify(summary.tools ?? [], null, 2);
  const variables = {
    ...context,
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    stepBackgroundJson: formatStepBackgroundJson(background),
    sceneText: summary.selection?.scene || "（未标记）",
    selectionOrderCsv:
      (summary.selection?.calls || [])
        .map((item) => `${item.index}) ${item.name}`)
        .join(" → ") || "（无调用）",
    selectionJson,
    selectionSummaryJson: selectionJson,
    directToolSelectionSummaryJson: selectionJson,
    stepUsedToolsCsv: (summary.stepUsedTools || []).join("、") || "（无）",
    toolsCatalogJson,
    toolsCatalogSummaryJson: toolsCatalogJson,
  };
  const user = fillTemplate(userTemplate, variables);
  return {
    system: fillTemplate(
      asString(system).trim() || DEFAULT_TOOL_SELECTION_SYSTEM,
      variables,
    ),
    user,
    variables,
  };
}

export function parseToolSelectionResult(raw) {
  return parseAssistVerdict(raw, {
    nodeId: "HT",
    allowNa: false,
    requireSelectionFault: false,
    schemaVersion: ASSIST_TOOL_SELECTION_SCHEMA_VERSION,
  });
}

export function applyToolSelectionAssistToForm(result) {
  if (!result || result.askUser) {
    return {
      draft: "",
      note: result?.askUser ? `需要补充：${result.askUser}` : "",
      applied: false,
    };
  }
  return {
    draft: result.decision,
    note: result.reason || "",
    applied: true,
  };
}

export function readToolSelectionPromptConfig(storage) {
  return readVersionedPromptConfig(storage, ASSIST_TOOL_SELECTION_PROMPT_KEY, {
    system: DEFAULT_TOOL_SELECTION_SYSTEM,
    userTemplate: DEFAULT_TOOL_SELECTION_USER_TEMPLATE,
    schemaVersion: ASSIST_TOOL_SELECTION_SCHEMA_VERSION,
  });
}

export function writeToolSelectionPromptConfig(storage, input) {
  writeVersionedPromptConfig(storage, ASSIST_TOOL_SELECTION_PROMPT_KEY, {
    system: input.system,
    userTemplate: input.userTemplate,
    schemaVersion: ASSIST_TOOL_SELECTION_SCHEMA_VERSION,
  });
}

export function restoreToolSelectionPromptConfig(storage) {
  storage.removeItem(ASSIST_TOOL_SELECTION_PROMPT_KEY);
  return readToolSelectionPromptConfig(storage);
}
