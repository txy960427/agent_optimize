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
  ASSIST_CHECKS_SCHEMA_VERSION,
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
export const ASSIST_DECISION_SCHEMA_VERSION = ASSIST_CHECKS_SCHEMA_VERSION;

export const DEFAULT_DECISION_CRITERIA_TEXT = `1. 决策：对照问题与预期，本步发言与调用是否选对、说对。
2. 选型：对照工具目录，该不该调、调哪个是否合理。
3. 边界：输入默认已够用；工具执行失败留给环境节点，不在此判否。`;

export const DEFAULT_DECISION_SYSTEM = `你是协助用户核对的助手。用户已定位到某条 Trace 的某一步，输入总问与运行条件均已通过。本题只答：本步模型做出的决策是否正确？对照「问题与预期」与本步决策材料，给出可直接填入界面的建议。

# 概念

### 本题结论
本步模型做出的决策是否正确？
- yes = 是：发言与调用符合预期，选型合理
- no = 否：发言/调用/选型明显不符合预期
- unknown = 证据不足：决策材料残缺，无法对照

# 怎么判断
逐条给 verdict：yes=该项没问题，no=该项有问题，unknown=材料不足，na=本步无该项可核。
1. decision 决策：发言与调用是否对得上问题与预期。对得上 → yes；明显违背 → no
2. toolChoice 选型：对照工具目录，该不该调、调哪个是否合理；入参是否用对了已给信息。合理 → yes；选错工具/调错方式/入参明显偏离 → no
边界：工具执行失败或返回不理想，留给执行/环境节点；输入是否齐全也不在本题重审
口诀：输入已够用，只问这步决策对不对。

# 本步只看
- 在输入够用、目录可用的前提下，仍选错工具 / 调错方式
- 入参明显偏离任务或已给信息
- 发言与实际调用意图明显违背预期

# 其他节点再看
- 输入缺材料、说明写错/误导
- 工具执行失败、超时、返回空、环境/权限问题
- 调用意图符合预期，仅工具结果不理想
- 可接受前提：上游「依赖历史但未见取回调用」时，倾向核对本步是否应发起取回而未发起；勿重开历史主问题

# 材料怎么读
0. 本步背景（通用只读）：本轮任务与本步输出摘要；「问题与预期」≠ 本轮用户原话
1. 本步决策：发言 / 调用意图 / 入参 / 对照用的工具结果
2. 工具目录：「本步用过」只是标记，不代表选对
情境只作位置参考；工具结果只作对照线索。只根据下方材料里真实出现的内容作答。

# 排查步骤
1. 读懂问题与预期与情境索引。
2. 看本步发言与调用；对照工具目录。
3. 逐条给 checks 里每条的 verdict 与 note（一句话依据，只引材料里真实出现的信息）。
4. 写 reason（建议 ≤160 字，汇总哪条定了结论；有前序核对记录时须结合相关上游判定与理由——上游已判的输入/工具侧等前提在理由里体现，不重开已判问题）；拿不准的条用 unknown 或 askUser 一句。

# 示例
问题与预期：应用方式 A，不要用方式 B；本步调用工具 B 且目录可用 → toolChoice=no，汇总 no
调用方式 A 但工具执行报错 → 两条皆 yes（执行/环境另查）

# 输出格式
- 只输出一个 JSON 对象（不加说明文字或代码围栏）
- checks 两条一条不落，id 与顺序固定：decision / toolChoice
- verdict 只能是 yes / no / unknown / na；不输出 decision，系统按 checks 汇总（任一 no → 否；否则任一 unknown → 证据不足；其余 → 是）
- JSON 形状：

{
  "version": 4,
  "checks": [
    { "id": "decision", "verdict": "yes", "note": "一句话依据" },
    { "id": "toolChoice", "verdict": "yes", "note": "一句话依据" }
  ],
  "reason": "一句话写入判断依据",
  "selectionFault": null,
  "askUser": null
}

灌入界面：汇总结论→是/否/证据不足；reason→判断依据；每条判定逐条展示。`;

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

### 本 Trace 位置
{{traceStepsJson}}

### 同 Session
{{sessionNeighborsJson}}

## 前序核对记录（上游已判定，只读）
{{cascadePriorJson}}

## 本步背景（通用只读）
说明：「问题与预期」是排查简述，不等于本轮用户原话。本块仅帮助理解本步在干什么；不替代下方本节点材料，也不在本题里重评输入齐全。
{{stepBackgroundJson}}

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
        .map((item) => normalizeAssistPreviewText(item.text))
        .filter(Boolean)
        .join("\n")
    : normalizeAssistPreviewText(decisionBreakdown.stepOutput?.text);

  const calls = Array.isArray(decisionBreakdown.calls)
    ? decisionBreakdown.calls.map((call, index) => ({
        index: index + 1,
        name: asString(call.name).trim() || "未命名",
        ...sourceOrigin(call),
        fieldOrigins: callFieldOrigins(call),
        argsText: asString(call.argsText),
        catalogNote: call.catalog ? normalizeAssistPreviewText(call.catalog.text) : "",
        paramsNote: call.catalog ? paramNote(call.catalog.parameters) : "",
        resultText: call.result ? normalizeAssistPreviewText(call.result.text) : "",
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
  inputBreakdown,
  stepOutput,
  stepBackground,
  system = DEFAULT_DECISION_SYSTEM,
  userTemplate = DEFAULT_DECISION_USER_TEMPLATE,
} = {}) {
  const background =
    stepBackground ||
    materials?.stepBackground ||
    summarizeStepBackground({ inputBreakdown, stepOutput });
  const summary = withStepBackground(
    materials || summarizeDecisionMaterials(decisionBreakdown || {}),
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
    criteriaText: asString(criteriaText).trim() || DEFAULT_DECISION_CRITERIA_TEXT,
  });
  const decisionJson = JSON.stringify(summary.decision ?? {}, null, 2);
  const toolsCatalogJson = JSON.stringify(summary.tools ?? [], null, 2);
  const variables = {
    ...context,
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    stepBackgroundJson: formatStepBackgroundJson(background),
    decisionJson,
    decisionSummaryJson: decisionJson,
    stepUsedToolsCsv: (summary.stepUsedTools || []).join("、") || "（无）",
    toolsCatalogJson,
    toolsCatalogSummaryJson: toolsCatalogJson,
  };
  const user = fillTemplate(userTemplate, variables);
  return {
    system: fillTemplate(asString(system).trim() || DEFAULT_DECISION_SYSTEM, variables),
    user,
    variables,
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
    minStoredVersion: ASSIST_CHECKS_SCHEMA_VERSION,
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
