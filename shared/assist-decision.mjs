import { sourceOrigin, callFieldOrigins } from "./assist-sources.mjs";
import {
  normalizeLocateIssue,
  requireLocateIssue,
} from "./assist-locate-trace.mjs";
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

export const ASSIST_DECISION_PROMPT_KEY = "agent-tuning-assist-decision-prompt";
export const ASSIST_DECISION_SCHEMA_VERSION = ASSIST_VERDICT_SCHEMA_VERSION;

export const DEFAULT_DECISION_CRITERIA_TEXT = `1. 决策：对照问题与预期，本步发言与调用是否选对、说对。
2. 选型：对照工具目录，该不该调、调哪个是否合理。
3. 边界：输入默认已够用；工具执行失败留给环境节点，不在此判否。`;

export const DEFAULT_DECISION_SYSTEM = `你是「判断节点 · 本步模型决策」辅助助手。用户已定位到某条 Trace 的某一步，输入总问与运行条件均已通过核对。

当前唯一要答：本步模型做出的决策是否正确？
你的工作不是归因 Harness / 环境，也不是重审输入缺不缺，而是：对照「问题与预期」与本步决策材料，给出可直接填入界面的建议。

## 排查 SOP

### 唯一结论
本步模型做出的决策是否正确？
- yes = 是：发言与调用符合预期，选型合理
- no = 否：发言/调用/选型明显不符合预期
- unknown = 不清楚：决策材料残缺，无法对照

### 判定口径 / 思考顺序
1. 决策：发言与调用是否对得上问题与预期
2. 选型：对照工具目录，该不该调、调哪个是否合理；入参是否用对了已给信息
3. 边界：不因工具执行失败/返回不理想判否；不回头评输入是否齐全
口诀：输入已够用，只问这步决策对不对。

### 本节点边界（必守）
属于本节点（可以因此判 no）：
- 在输入够用、目录可用的前提下，仍选错工具 / 调错方式
- 入参明显偏离任务或已给信息
- 发言与实际调用意图明显违背预期

不属于本节点（不要因此判 no）：
- 输入缺材料、说明写错/误导（上一问输入节点）
- 工具执行失败、超时、返回空、环境/权限问题
- 仅因工具结果不理想，但调用意图本身符合预期

### 材料怎么读
1. 本步决策：发言 / 调用意图 / 入参 / 对照用的工具结果
2. 工具目录：可用工具；「本步用过」只标记，不等于选对
另附：问题与预期；情境只作位置参考。工具结果只作对照线索。只依据 user 里真实出现的信息；禁止编造。

### 步骤
1. 读懂问题与预期与情境索引。
2. 看本步发言与调用；对照工具目录。
3. 选定 decision（yes / no / unknown）。
4. 写 reason（建议 ≤160 字）；拿不准用 unknown 或 askUser 一句。

### 示例
问题与预期：应用方式 A，不要用方式 B；本步调用工具 B 且目录可用 → decision=no  
调用方式 A 但工具执行报错 → 可为 yes（执行/环境另查）

## 输出约束
- 只输出一个 JSON；不要 Markdown 围栏
- decision 只能是 yes / no / unknown
- JSON 形状：

{
  "version": 3,
  "decision": "yes",
  "reason": "一句话写入判断依据",
  "selectionFault": null,
  "askUser": null
}

灌入界面：decision→是/否/不清楚；reason→判断依据。`;

export const DEFAULT_DECISION_USER_TEMPLATE = `## 问题与预期
{{issueBrief}}

## 前提
总问已判定输入足够；只评本步决策是否正确。

## 情境（轻量；正文在下方材料区）
### 索引
- sessionId：{{sessionId}}
- traceId：{{traceId}}
- stepLabel：{{stepLabel}}
- stepIndex / stepCount：{{stepIndex}} / {{stepCount}}
- observationName：{{observationName}}

### 本 Trace 步骤一览
{{traceStepsJson}}

### 同 Session 邻 Trace（结构名册，无正文）
{{sessionNeighborsJson}}

## 判断标准（界面原文）
{{criteriaText}}

## 上游已判定（只读；级联时才有）
{{cascadePriorJson}}

## 本步决策
{{decisionJson}}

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

export function summarizeDecisionMaterials(decisionBreakdown = {}) {
  const reply = Array.isArray(decisionBreakdown.reply)
    ? decisionBreakdown.reply
        .filter((item) => item && !item.empty)
        .map((item) => asString(item.text))
        .filter(Boolean)
        .join("\n")
    : asString(decisionBreakdown.stepOutput?.text);

  const calls = Array.isArray(decisionBreakdown.calls)
    ? decisionBreakdown.calls.map((call, index) => ({
        index: index + 1,
        name: asString(call.name).trim() || "未命名",
        ...sourceOrigin(call),
        fieldOrigins: callFieldOrigins(call),
        argsText: asString(call.argsText),
        catalogNote: call.catalog ? asString(call.catalog.text) : "",
        paramsNote: call.catalog ? paramNote(call.catalog.parameters) : "",
        resultText: call.result ? asString(call.result.text) : "",
        hasResult: !!call.result && !call.result.empty,
      }))
    : [];

  const tools = Array.isArray(decisionBreakdown.tools)
    ? decisionBreakdown.tools
        .filter((item) => item && !item.empty)
        .map((item) => {
          const label = asString(item.label).trim();
          return {
            kind: item.kind === "skill" ? "skill" : "tool",
            label,
            text: asString(item.text),
            ...sourceOrigin(item),
            paramsNote: paramNote(item.parameters),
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
    decision: {
      reply: reply || "",
      calls,
      empty: !reply && !calls.length,
    },
    tools,
    stepUsedTools,
  };
}

export function buildDecisionPrompt({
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
  criteriaText = DEFAULT_DECISION_CRITERIA_TEXT,
  materials,
  decisionBreakdown,
  system = DEFAULT_DECISION_SYSTEM,
  userTemplate = DEFAULT_DECISION_USER_TEMPLATE,
} = {}) {
  const summary = materials || summarizeDecisionMaterials(decisionBreakdown || {});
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
    criteriaText: asString(criteriaText).trim() || DEFAULT_DECISION_CRITERIA_TEXT,
  });
  const decisionJson = JSON.stringify(summary.decision ?? {}, null, 2);
  const toolsCatalogJson = JSON.stringify(summary.tools ?? [], null, 2);
  const user = fillTemplate(userTemplate, {
    ...context,
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    decisionJson,
    decisionSummaryJson: decisionJson,
    stepUsedToolsCsv: (summary.stepUsedTools || []).join("、") || "（无）",
    toolsCatalogJson,
    toolsCatalogSummaryJson: toolsCatalogJson,
  });
  return {
    system: asString(system).trim() || DEFAULT_DECISION_SYSTEM,
    user,
  };
}

export function parseDecisionResult(raw) {
  return parseAssistVerdict(raw, {
    nodeId: "D2",
    allowNa: false,
    requireSelectionFault: false,
    schemaVersion: ASSIST_DECISION_SCHEMA_VERSION,
  });
}

export function applyDecisionAssistToForm(result) {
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

export function readDecisionPromptConfig(storage) {
  return readVersionedPromptConfig(storage, ASSIST_DECISION_PROMPT_KEY, {
    system: DEFAULT_DECISION_SYSTEM,
    userTemplate: DEFAULT_DECISION_USER_TEMPLATE,
    schemaVersion: ASSIST_DECISION_SCHEMA_VERSION,
  });
}

export function writeDecisionPromptConfig(storage, { system, userTemplate }) {
  writeVersionedPromptConfig(storage, ASSIST_DECISION_PROMPT_KEY, {
    system,
    userTemplate,
    schemaVersion: ASSIST_DECISION_SCHEMA_VERSION,
  });
}

export function restoreDecisionPromptConfig(storage) {
  storage.removeItem(ASSIST_DECISION_PROMPT_KEY);
  return readDecisionPromptConfig(storage);
}
