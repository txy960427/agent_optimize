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

export const ASSIST_SELECTION_PROMPT_KEY = "agent-tuning-assist-selection-prompt";
export const ASSIST_SELECTION_SCHEMA_VERSION = ASSIST_VERDICT_SCHEMA_VERSION;

export const DEFAULT_SELECTION_CRITERIA_TEXT = `1. 意图：本步实际选用的 Skill/工具及顺序，是否对准问题与预期。
2. 来源：出现偏差时，核对是否由 Skill 约束或工具源说明的错误引起，不能仅凭选错就归到工具。
3. 边界：说明正确而模型仍选错时，暂停并回查模型决策；不因工具执行失败判否，不复审装配。`;

export const DEFAULT_SELECTION_SYSTEM = `你是协助用户核对的助手。用户已定位到某条 Trace 的某一步。本题只答：能力选用及顺序是否合理？对照「问题与预期」与本步选用材料，给出可直接填入界面的建议。

# 概念

### 本题结论
能力选用及顺序是否合理？
- yes = 是：选用与顺序符合问题与预期，且与可用目录自洽
- no = 否：已看到 Skill 约束/适用条件或工具源说明存在错误，并导致选错、漏选或顺序不合理
- unknown = 证据不足：材料不足以确认偏差来源；或说明正确而模型仍选错，应暂停并回查模型决策
- na = 不适用：本步本来就不需要选用能力（极少；仅当任务明确无需调用）

# 怎么判断
1. 意图：本步实际选用的 Skill/工具及顺序，是否对准问题与预期
2. 来源：对照 Skill 约束与工具目录，确认选用偏差是否由说明写错、适用条件错误或步骤约束错误引起
3. 边界：说明正确而模型仍选错 → unknown + askUser，提示回查模型决策；工具执行失败另查
口诀：先看选用，再核来源；说明正确仍选错，回查模型决策。

# 本步只看
- Skill 适用条件、步骤或顺序约束写错，导致选用偏差
- 直连工具源说明的用途、边界或标识写错，导致选用偏差
- 否时必须区分 selectionFault：
  - skill：Skill 约束/适用条件导致的选用问题
  - tool：直连工具源内容/目录描述导致的选用问题
  只有材料能支持具体来源时才选对应类别。

# 其他节点再看
- 输入缺材料、说明未装入、装配顺序问题
- 说明充分且正确，模型仍选错工具或参数（回查模型决策）；本题不硬判 no，也不默认 selectionFault=tool
- 工具执行失败、超时、返回空、权限/环境
- 选用意图符合预期，仅最终业务结果不理想

# 材料怎么读
0. 本步背景（通用只读）：本轮任务与本步输出摘要；「问题与预期」≠ 本轮用户原话
1. 本步选用：场景标记 + 按顺序的选用列表（名称 / 短说明 / 入参）
2. 工具目录：「本步用过」只是标记，不代表选对
情境只作位置参考。只根据下方材料里真实出现的内容作答。

# 排查步骤
1. 读懂问题与预期与情境索引。
2. 看本步选用顺序；对照 Skill 约束与工具目录，区分说明有错与模型未遵循正确说明。
3. 选定 decision（yes / no / unknown / na）；说明正确仍选错时用 unknown + askUser。
4. 若 decision=no：必须给 selectionFault = skill | tool。
5. 写 reason（建议 ≤160 字）；拿不准用 unknown 或 askUser 一句。

# 示例
工具源说明把能力 A 的适用条件写反，实际选用了不符合任务的能力 → no，selectionFault=tool。
说明充分且正确，模型仍选错 → unknown，selectionFault=null，askUser 提示回查模型决策。
对比：本步无调用且任务明确只需口头确认 → na  
对比：调用正确但工具返回报错 → yes（选用对，执行另查）

# 输出格式
- 只输出一个 JSON 对象（不加说明文字或代码围栏）
- decision 只能是 yes / no / unknown / na
- selectionFault：decision=no 时必填 skill|tool，否则为 null
- JSON 形状：

{
  "version": 3,
  "decision": "no",
  "reason": "一句话写入判断依据",
  "selectionFault": "tool",
  "askUser": null
}

灌入界面：decision→是/否/不适用/证据不足；reason→判断依据；selectionFault→否时的 Skill/直连工具二分。`;

export const DEFAULT_SELECTION_USER_TEMPLATE = `## 问题与预期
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

## 本步选用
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

export function summarizeSelectionMaterials(selectionBreakdown = {}) {
  const scene = asString(selectionBreakdown.scene);
  const calls = Array.isArray(selectionBreakdown.calls)
    ? selectionBreakdown.calls.map((call, index) => ({
        index: index + 1,
        name: asString(call.name).trim() || "未命名",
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

export function buildSelectionPrompt({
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
  criteriaText = DEFAULT_SELECTION_CRITERIA_TEXT,
  materials,
  selectionBreakdown,
  inputBreakdown,
  stepOutput,
  stepBackground,
  system = DEFAULT_SELECTION_SYSTEM,
  userTemplate = DEFAULT_SELECTION_USER_TEMPLATE,
} = {}) {
  const background =
    stepBackground ||
    materials?.stepBackground ||
    summarizeStepBackground({ inputBreakdown, stepOutput });
  const summary = withStepBackground(
    materials || summarizeSelectionMaterials(selectionBreakdown || {}),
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
    criteriaText: asString(criteriaText).trim() || DEFAULT_SELECTION_CRITERIA_TEXT,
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
    stepUsedToolsCsv: (summary.stepUsedTools || []).join("、") || "（无）",
    toolsCatalogJson,
    toolsCatalogSummaryJson: toolsCatalogJson,
  };
  const user = fillTemplate(userTemplate, variables);
  return {
    system: fillTemplate(asString(system).trim() || DEFAULT_SELECTION_SYSTEM, variables),
    user,
    variables,
  };
}

export function parseSelectionResult(raw) {
  return parseAssistVerdict(raw, {
    nodeId: "H3",
    allowNa: true,
    requireSelectionFault: true,
    schemaVersion: ASSIST_SELECTION_SCHEMA_VERSION,
  });
}

export function applySelectionAssistToForm(result) {
  if (!result || result.askUser) {
    return {
      draft: "",
      note: result?.askUser ? `需要补充：${result.askUser}` : "",
      selectionFault: "",
      applied: false,
    };
  }
  return {
    draft: result.decision,
    note: result.reason || "",
    selectionFault: result.decision === "no" ? result.selectionFault || "" : "",
    applied: true,
  };
}

export function readSelectionPromptConfig(storage) {
  return readVersionedPromptConfig(storage, ASSIST_SELECTION_PROMPT_KEY, {
    system: DEFAULT_SELECTION_SYSTEM,
    userTemplate: DEFAULT_SELECTION_USER_TEMPLATE,
    schemaVersion: ASSIST_SELECTION_SCHEMA_VERSION,
  });
}

export function writeSelectionPromptConfig(storage, input) {
  writeVersionedPromptConfig(storage, ASSIST_SELECTION_PROMPT_KEY, {
    system: input.system,
    userTemplate: input.userTemplate,
    schemaVersion: ASSIST_SELECTION_SCHEMA_VERSION,
  });
}

export function restoreSelectionPromptConfig(storage) {
  storage.removeItem(ASSIST_SELECTION_PROMPT_KEY);
  return readSelectionPromptConfig(storage);
}
