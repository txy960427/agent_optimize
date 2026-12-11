import { sourceOrigin, callFieldOrigins } from "./assist-sources.mjs";
import { normalizeAssistEvidenceText as normalizeAssistPreviewText } from "./assist-preview-text.mjs";
import {
  extractJsonObject,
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
import { summarizeDecisionMaterials } from "./assist-decision.mjs";

export {
  extractJsonObject,
  normalizeLocateIssue,
  requireLocateIssue,
} from "./assist-locate-trace.mjs";

export const ASSIST_HARNESS_SPACE_PROMPT_KEY = "agent-tuning-assist-harness-space-prompt";
export const ASSIST_HARNESS_SPACE_SCHEMA_VERSION = ASSIST_VERDICT_SCHEMA_VERSION;

/** 次优化对象只落在 harness 侧四对象之一 */
export const HARNESS_SPACE_OBJECTS = ["prompt", "skill", "tool", "memory"];

export const DEFAULT_HARNESS_SPACE_CRITERIA_TEXT = `1. 锚定：改动必须对着本次模型出错的方式（反事实：改了可能避免这次这种错）；泛泛的「输入还能更好」不算。
2. 具体：一句话说不出「改什么、为什么可能管用」→ 否；默认否，宁可漏报不误报。
3. 半径：只算文本/配置级改动（输入重排、精简、补示例、改 Skill/工具说明措辞、调取回触发）；造新工具、新 Skill、改流程不算。
边界：本题不改主因归属（主因仍是模型）；最多记一个次优化对象；unknown 仅表示证据不足。`;

export const DEFAULT_HARNESS_SPACE_SYSTEM = `你是协助用户核对的助手。主路「模型判断」已判否，主因已落「模型」。本题只答：动手改模型前，harness 侧是否还有低成本改进可试？对照「问题与预期」与本步材料，给出可直接填入界面的建议。

# 概念

### 本题结论
动手改模型前，harness 侧是否还有低成本改进可试？
- yes = 是：存在一条锚定本次错误、说得清改什么的文本/配置级改动 → 同时给出 secondary（次优化对象）
- no = 否：找不到满足口径的改动（输入已精简、说明已清楚、取回已触发，或要解决须超出文本/配置级）
- unknown = 证据不足：材料残缺到看不出模型这次错在哪，无从锚定

### 次优化对象（secondary，仅 decision=yes 时填，四选一）
- prompt：系统提示词/任务/反馈等输入文本可改（重排、精简、补示例、改措辞）
- skill：Skill 说明/适用条件/步骤措辞可改
- tool：工具说明/入参描述措辞可改
- memory：取回触发配置可调（该取没取、触发词不匹配本次需要）

# 怎么判断
判「是」须三条全过，任一条不过 → 否：
1. 锚定本次错误：改动对着模型这次错的方式（反事实：改了可能避免这次这种错）；泛泛的「输入还能更好」不算
2. 说得出具体改动：一句话说不出「改什么、为什么可能管用」→ 否；默认否，宁可漏报不误报
3. 只算文本/配置级：重排、精简、补示例、改说明措辞、调取回触发；造新工具、新 Skill、改流程不算
口诀：锚定本次错误；说得出具体改动；只算文本配置级；默认否。
边界：本题不改主因归属（主因仍是模型）；最多记一个次对象。

# 本步只看
- 输入里埋着与本次错误直接相关的坑（超长、关键约束被淹没、示例缺失、措辞误导）
- Skill/工具说明与本次误用直接相关（适用条件含糊、入参描述误导）
- 依赖历史但取回触发配置没对上本次需要

# 其他节点再看
- 模型本身能力/决策问题（主因，本题不动）
- 输入是否齐全（总问已判过，不重审）
- 工具执行失败、环境问题
- 需要造新工具/新 Skill/改流程才能解决 → 超出本题半径，判否

# 材料怎么读
0. 本步背景（通用只读）：本轮任务与本步输出摘要；「问题与预期」≠ 本轮用户原话
1. 本步决策：模型这次怎么错的（发言/调用/入参）
2. 输入预览：任务/系统提示词/工具说明的裁剪预览（找可改的文本点）
3. 工具目录：「本步用过」只是标记，不代表选对
情境只作位置参考。只根据下方材料里真实出现的内容作答。

# 排查步骤
1. 读懂问题与预期；先弄清模型这次错在哪。
2. 对照输入预览与工具目录，找与这次错误直接相关的文本/配置点。
3. 三条口径逐条过；任一条不过 → 否。
4. 写 reason（建议 ≤160 字，说清「改什么、为什么可能管用」；须结合前序核对记录——模型判断的否因就是本次错误，理由锚定它）；拿不准用 unknown 或 askUser 一句。

# 示例
输入超长、关键约束被淹没，模型漏了该约束 → yes + secondary=prompt（精简/置顶该约束）
工具入参描述含糊，模型填错入参 → yes + secondary=tool（改描述措辞）
依赖历史但取回触发词不匹配本次任务 → yes + secondary=memory（调触发配置）
输入已精简、说明清楚，模型仍选错 → no（改模型）
要解决得造新工具/新 Skill → no（超半径）
看不出模型这次错在哪 → unknown

# 输出格式
- 只输出一个 JSON 对象（不加说明文字或代码围栏）
- decision 只能是 yes / no / unknown（本题无 na）
- secondary 只在 decision=yes 时填，四选一：prompt / skill / tool / memory；其余情况恒为 null
- JSON 形状：

{
  "version": 3,
  "decision": "no",
  "secondary": null,
  "reason": "一句话写入判断依据",
  "selectionFault": null,
  "askUser": null
}

灌入界面：decision→是/否/证据不足；secondary→次优化对象；reason→依据。`;

export const DEFAULT_HARNESS_SPACE_USER_TEMPLATE = `## 问题与预期
{{issueBrief}}

## 前提
主路「模型判断」已判否，主因已落「模型」；本题只找动手改模型前的低成本 harness 改进，不改主因归属。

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
说明：「问题与预期」是排查简述，不等于本轮用户原话。本块仅帮助理解本步在干什么；不替代下方本节点材料。
{{stepBackgroundJson}}

## 本步决策（模型这次怎么错的）
{{decisionJson}}

## 输入预览（可改的文本点）
{{inputPreviewJson}}

## 工具目录
- 本步用过：{{stepUsedToolsCsv}}
- 目录：
{{toolsCatalogJson}}`;

function asString(value) {
  return value == null ? "" : String(value);
}

/**
 * 旁挂节点材料：复用模型判断的决策/目录摘要 + 输入侧裁剪预览（找可改的文本点）。
 */
export function summarizeHarnessSpaceMaterials({
  decisionBreakdown = {},
  inputBreakdown = {},
} = {}) {
  const decision = summarizeDecisionMaterials(decisionBreakdown || {});
  const input = {
    task: inputBreakdown?.task
      ? { text: normalizeAssistPreviewText(inputBreakdown.task.text) }
      : null,
    rules: (Array.isArray(inputBreakdown?.rules) ? inputBreakdown.rules : [])
      .filter((item) => item && !item.empty)
      .map((item) => ({ text: normalizeAssistPreviewText(item.text) })),
    tools: (Array.isArray(inputBreakdown?.tools) ? inputBreakdown.tools : [])
      .filter((item) => item && !item.empty)
      .map((item) => ({ text: normalizeAssistPreviewText(item.text) })),
    priorSteps: Array.isArray(inputBreakdown?.priorSteps)
      ? inputBreakdown.priorSteps.length
      : 0,
    earlierTurns: Array.isArray(inputBreakdown?.earlierTurns)
      ? inputBreakdown.earlierTurns.length
      : 0,
  };
  return {
    decision: decision.decision,
    tools: decision.tools,
    stepUsedTools: decision.stepUsedTools,
    input,
  };
}

export function buildHarnessSpacePrompt({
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
  criteriaText = DEFAULT_HARNESS_SPACE_CRITERIA_TEXT,
  materials,
  decisionBreakdown,
  inputBreakdown,
  stepOutput,
  stepBackground,
  system = DEFAULT_HARNESS_SPACE_SYSTEM,
  userTemplate = DEFAULT_HARNESS_SPACE_USER_TEMPLATE,
} = {}) {
  const background =
    stepBackground ||
    materials?.stepBackground ||
    summarizeStepBackground({ inputBreakdown, stepOutput });
  const summary = withStepBackground(
    materials || summarizeHarnessSpaceMaterials({ decisionBreakdown, inputBreakdown }),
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
      asString(criteriaText).trim() || DEFAULT_HARNESS_SPACE_CRITERIA_TEXT,
  });
  const decisionJson = JSON.stringify(summary.decision ?? {}, null, 2);
  const inputPreviewJson = JSON.stringify(summary.input ?? {}, null, 2);
  const toolsCatalogJson = JSON.stringify(summary.tools ?? [], null, 2);
  const variables = {
    ...context,
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    stepBackgroundJson: formatStepBackgroundJson(background),
    decisionJson,
    decisionSummaryJson: decisionJson,
    inputPreviewJson,
    stepUsedToolsCsv: (summary.stepUsedTools || []).join("、") || "（无）",
    toolsCatalogJson,
    toolsCatalogSummaryJson: toolsCatalogJson,
  };
  const user = fillTemplate(userTemplate, variables);
  return {
    system: fillTemplate(
      asString(system).trim() || DEFAULT_HARNESS_SPACE_SYSTEM,
      variables,
    ),
    user,
    variables,
  };
}

/**
 * 单判定解析 + secondary 扩展：decision=yes 且未追问时 secondary 必填且四选一；
 * 其余情况必须为空。askUser 暂停时先放行（secondary 待补）。
 */
export function parseHarnessSpaceResult(raw) {
  const parsed = parseAssistVerdict(raw, {
    nodeId: "D2S",
    allowNa: false,
    requireSelectionFault: false,
    schemaVersion: ASSIST_HARNESS_SPACE_SCHEMA_VERSION,
  });
  if (!parsed.ok) return parsed;
  const data = typeof raw === "string" ? extractJsonObject(raw) : raw;
  if (!data || typeof data !== "object" || Array.isArray(data)) return parsed;
  const secondaryRaw =
    data.secondary == null ? "" : String(data.secondary).trim();
  if (parsed.value.decision === "yes" && !parsed.value.askUser) {
    if (!HARNESS_SPACE_OBJECTS.includes(secondaryRaw)) {
      return {
        ok: false,
        error: "decision=yes 时必须给出 secondary（prompt / skill / tool / memory 四选一）。",
      };
    }
    return { ok: true, value: { ...parsed.value, secondary: secondaryRaw } };
  }
  if (secondaryRaw) {
    return {
      ok: false,
      error: "secondary 只在 decision=yes 时填写，其余情况必须为 null。",
    };
  }
  return { ok: true, value: { ...parsed.value, secondary: null } };
}

export function applyHarnessSpaceAssistToForm(result) {
  if (!result || result.askUser) {
    return {
      draft: "",
      secondary: null,
      note: result?.askUser ? `需要补充：${result.askUser}` : "",
      applied: false,
    };
  }
  return {
    draft: result.decision,
    secondary:
      result.decision === "yes" ? result.secondary || null : null,
    note: result.reason || "",
    applied: true,
  };
}

export function readHarnessSpacePromptConfig(storage) {
  return readVersionedPromptConfig(storage, ASSIST_HARNESS_SPACE_PROMPT_KEY, {
    system: DEFAULT_HARNESS_SPACE_SYSTEM,
    userTemplate: DEFAULT_HARNESS_SPACE_USER_TEMPLATE,
    schemaVersion: ASSIST_HARNESS_SPACE_SCHEMA_VERSION,
    minStoredVersion: ASSIST_VERDICT_SCHEMA_VERSION,
  });
}

export function writeHarnessSpacePromptConfig(storage, { system, userTemplate }) {
  writeVersionedPromptConfig(storage, ASSIST_HARNESS_SPACE_PROMPT_KEY, {
    system,
    userTemplate,
    schemaVersion: ASSIST_HARNESS_SPACE_SCHEMA_VERSION,
  });
}

export function restoreHarnessSpacePromptConfig(storage) {
  storage.removeItem(ASSIST_HARNESS_SPACE_PROMPT_KEY);
  return readHarnessSpacePromptConfig(storage);
}
