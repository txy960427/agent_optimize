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

export const ASSIST_HISTORY_ACTION_PROMPT_KEY =
  "agent-tuning-assist-history-action-prompt";
/** v4：判是的 reason 合同变更（第一句先引上游否因，再写归因），旧存量提示词回退默认。 */
export const ASSIST_HISTORY_ACTION_SCHEMA_VERSION = 4;

export const DEFAULT_HISTORY_ACTION_CRITERIA_TEXT = `1. 前提：上游「历史相关」已否；本题不再判要不要历史。
2. 发起：本步/同轮是否出现取回、记忆、检索类调用（不论返回好坏）。
3. 边界：返回对不对留给记忆；没装进 Prompt 留给装配；调用列表采不到才证据不足。`;

export const DEFAULT_HISTORY_ACTION_SYSTEM = `你是协助用户核对的助手。用户已定位到某条 Trace 的某一步。上游「历史相关」已判定为否（依赖历史但结果侧不对/缺失）。本题只答：本步是否已发起历史取回？不再重判要不要历史。

# 概念

### 本题结论
本步是否已发起历史取回？
- yes = 是：已见到取回 / 记忆 / 检索类调用（不论返回空、错、过期）→ 归记忆
- no = 否：需要历史，但本步及相关处未见取回类调用 → 转模型判断（prior 写清「未见取回」）
- unknown = 证据不足：调用列表缺失、截断或无法确认有没有调；不得把「历史三块为空」单独当成未发起

# 怎么判断
1. 只扫调用名/类型是否像取回、记忆、检索。
2. 有此类调用 → yes（返回空也算已发起）。
3. 材料足以证明全程无取回调用 → no。
4. 调用列表不可见或残缺到无法确认 → unknown。
口诀：有取回调用即已发起；明确无调用才未发起；采不到列表才证据不足。

# 本步只看
- 取回类 tool_calls / 检索 SPAN / memory_search 等调用是否存在
- 与取回相关的入参摘要（用于确认是取回动作，不评判返回质量）

# 其他节点再看
- 返回对不对、漏取错取 → 记忆（上游已否后的对象）
- 取回了却没装进 Prompt → 装配
- 要不要历史 → 上游历史相关（本题禁止重开）
- 未见取回却依赖历史 → 模型判断承接

# 材料怎么读
0. 本步背景（通用只读）：本轮任务与本步输出摘要；「问题与预期」≠ 本轮用户原话
1. 取回动作：本步及同轮相关调用（名称/入参摘要）与相关返回（若有）
2. 结果旁证：历史三块是否仍空——仅旁证，不能单凭此项判否
情境只作位置参考。只根据下方材料里真实出现的内容作答。
空数组在「取回动作」里若因未采集调用列表，倾向 unknown，不要直接 no。

# 排查步骤
1. 确认上游历史相关已否（见前序核对）。
2. 在取回动作里搜取回/记忆/检索类调用。
3. 有 → yes；明确无 → no；采不到 → unknown。
4. 写 reason（建议 ≤160 字）；判否时写清「未见取回调用」；判是第一句先引上游「历史相关」否的问题（从前序核对记录取），第二句写已见取回类调用、归记忆。

# 示例
例 A：可见 memory_search，哪怕返回 [] → yes（归记忆；reason 第一句引历史相关否因，第二句写已见取回调用）
例 B：依赖历史且全程无检索/记忆调用 → no
例 C：调用列表缺失或截断，无法确认 → unknown
例 D：仅历史三块为空、无调用观测 → unknown（不要仅凭空结果判否）

# 输出格式
- 只输出一个 JSON 对象（不加说明文字或代码围栏）
- decision 只能是 yes / no / unknown
- 判是时 reason 固定两句：第一句引上游「历史相关」否的问题（前序核对记录里取），第二句写已见取回类调用、归记忆
- JSON 形状：

{
  "version": 4,
  "decision": "yes",
  "reason": "一句话写入判断依据",
  "selectionFault": null,
  "askUser": null
}

灌入界面：decision→是/否/证据不足；reason→判断依据。`;

export const DEFAULT_HISTORY_ACTION_USER_TEMPLATE = `## 问题与预期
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
说明：「问题与预期」是排查简述，不等于本轮用户原话。本块仅帮助理解本步在干什么；不替代下方本节点材料。
{{stepBackgroundJson}}

## 取回动作
{{retrievalCallsJson}}

## 结果旁证（只读；不能单凭此项判否）
历史材料是否仍空：{{historyEmpty}}
{{historySideJson}}
`;

function asString(value) {
  return value == null ? "" : String(value);
}

const RETRIEVAL_NAME_RE =
  /memory|retriev|search|recall|history|知识|记忆|检索|取回/i;

export function looksLikeRetrievalCall(name = "") {
  return RETRIEVAL_NAME_RE.test(asString(name));
}

export function summarizeHistoryActionMaterials(input = {}) {
  const rawCalls = Array.isArray(input.calls) ? input.calls : [];
  const calls = rawCalls.map((call, index) => ({
    index: index + 1,
    name: asString(call.name).trim() || `调用${index + 1}`,
    argsText: asString(call.argsText),
    resultText: normalizeAssistPreviewText(call.resultText ?? call.result?.text),
    status: asString(call.status),
    retrievalLike: looksLikeRetrievalCall(call.name),
  }));
  const results = Array.isArray(input.results)
    ? input.results
        .filter((item) => item && !item.empty)
        .map((item, index) => ({
          index: index + 1,
          label: asString(item.label || item.name).trim() || `返回${index + 1}`,
          text: normalizeAssistPreviewText(item.text),
        }))
    : [];
  const historyEmpty = input.historyEmpty === true;
  const hasRetrievalCall = calls.some((call) => call.retrievalLike);
  return {
    calls,
    results,
    historyEmpty,
    hasRetrievalCall,
    empty: !calls.length && !results.length,
  };
}

export function buildHistoryActionPrompt({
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
  criteriaText = DEFAULT_HISTORY_ACTION_CRITERIA_TEXT,
  materials,
  historyActionBreakdown,
  inputBreakdown,
  stepOutput,
  stepBackground,
  system = DEFAULT_HISTORY_ACTION_SYSTEM,
  userTemplate = DEFAULT_HISTORY_ACTION_USER_TEMPLATE,
} = {}) {
  const background =
    stepBackground ||
    materials?.stepBackground ||
    summarizeStepBackground({ inputBreakdown, stepOutput });
  const summary = withStepBackground(
    materials ||
      summarizeHistoryActionMaterials(historyActionBreakdown || {}),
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
      asString(criteriaText).trim() || DEFAULT_HISTORY_ACTION_CRITERIA_TEXT,
  });
  const retrievalPayload = {
    calls: summary.calls ?? [],
    results: summary.results ?? [],
  };
  const variables = {
    ...context,
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    stepBackgroundJson: formatStepBackgroundJson(background),
    retrievalCallsJson: JSON.stringify(retrievalPayload, null, 2),
    historyEmpty: summary.historyEmpty ? "是" : "否",
    historySideJson: JSON.stringify(
      { historyEmpty: !!summary.historyEmpty },
      null,
      2,
    ),
  };
  const user = fillTemplate(userTemplate, variables);
  return {
    system: fillTemplate(
      asString(system).trim() || DEFAULT_HISTORY_ACTION_SYSTEM,
      variables,
    ),
    user,
    variables,
  };
}

export function parseHistoryActionResult(raw) {
  return parseAssistVerdict(raw, {
    nodeId: "H1A",
    allowNa: false,
    requireSelectionFault: false,
    schemaVersion: ASSIST_HISTORY_ACTION_SCHEMA_VERSION,
  });
}

export function applyHistoryActionAssistToForm(result) {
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

export function readHistoryActionPromptConfig(storage) {
  return readVersionedPromptConfig(storage, ASSIST_HISTORY_ACTION_PROMPT_KEY, {
    system: DEFAULT_HISTORY_ACTION_SYSTEM,
    userTemplate: DEFAULT_HISTORY_ACTION_USER_TEMPLATE,
    schemaVersion: ASSIST_HISTORY_ACTION_SCHEMA_VERSION,
    minStoredVersion: ASSIST_HISTORY_ACTION_SCHEMA_VERSION,
  });
}

export function writeHistoryActionPromptConfig(storage, { system, userTemplate }) {
  writeVersionedPromptConfig(storage, ASSIST_HISTORY_ACTION_PROMPT_KEY, {
    system,
    userTemplate,
    schemaVersion: ASSIST_HISTORY_ACTION_SCHEMA_VERSION,
  });
}

export function restoreHistoryActionPromptConfig(storage) {
  storage.removeItem(ASSIST_HISTORY_ACTION_PROMPT_KEY);
  return readHistoryActionPromptConfig(storage);
}

export function mockHistoryActionCompletion({ materials = null } = {}) {
  const summary =
    materials && typeof materials === "object"
      ? materials
      : summarizeHistoryActionMaterials({});
  if (summary.hasRetrievalCall) {
    return JSON.stringify({
      version: 4,
      decision: "yes",
      reason: "mock：上游历史相关判否（见前序核对）；可见取回/检索类调用，归记忆。",
      selectionFault: null,
      askUser: null,
    });
  }
  if (summary.empty) {
    return JSON.stringify({
      version: 4,
      decision: "unknown",
      reason: "mock：未见调用列表，无法确认是否已发起取回。",
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 4,
    decision: "no",
    reason: "mock：可见调用但无取回类动作，视为未发起。",
    selectionFault: null,
    askUser: null,
  });
}
