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

export const ASSIST_HISTORY_PROMPT_KEY = "agent-tuning-assist-history-prompt";
export const ASSIST_HISTORY_SCHEMA_VERSION = ASSIST_VERDICT_SCHEMA_VERSION;

export const DEFAULT_HISTORY_CRITERIA_TEXT = `1. 依赖：对照问题与预期及本步背景，本步是否需要历史对话 / 记忆 / 任务状态。
2. 取回：若需要，对照取回侧旁证（取回/检索类调用的返回）核有无漏取、错取、过期；取回对了但没装进输入不算本题问题。
3. 边界：只评「历史相关是否正确取回」；不评装配、选用、执行。不需要历史且三块皆空 → 通过。`;

export const DEFAULT_HISTORY_SYSTEM = `你是协助用户核对的助手。用户已定位到某条 Trace 的某一步。本题只答：历史相关信息是否正确取回？对照「问题与预期」与本步历史材料，给出可直接填入界面的建议。

# 概念

### 本题结论
历史相关信息是否正确取回？
- yes = 是：① 本步需要的历史已正确取回（取回侧返回对题；装没装进输入不在此题）；或 ② 本步并不依赖历史，三块为空/无可取回也不构成问题
- no = 否：本步依赖历史，取回侧却漏取（未见发起）、错取、过期/无关，或取回内容与问题与预期明显冲突（否 → 下一题核是否已发起取回）
- unknown = 证据不足：仅当「本步到底要不要历史」本身说不清，或关键对照材料残缺到无法作是/否判断

# 怎么判断
1. 读「问题与预期」与情境：本步是否依赖更早对话、记忆/检索或任务状态？先给出依赖判断，再谈材料有无。
2. 若不依赖历史：三块皆空或仅有无关噪音 → decision=yes（空不是问题）。
3. 若依赖历史：对照取回侧旁证核取没取对——未见发起或返回不对题 → no；返回对题但未进输入 → 仍 yes（装配问题留给下一题）。
4. 只有依赖关系本身无法从「问题与预期 + 可见材料」判断时，才用 unknown。
空只在「需要却没有」时才是问题；不得仅因三块皆空就选 unknown。
口诀：先问要不要历史；不需要则空也算过；需要则问取没取对，装没装进不问；说不清要不要才证据不足。

# 本步只看
- 取回侧：漏取（需要却未见发起）、错取、过期/无关
- 历史材料与「问题与预期」在事实层面明显冲突

# 其他节点再看
- 系统提示词/工具说明装配顺序
- 取回对了但没装进输入 → 装配（本题仍算通过）
- 选错能力/工具
- 工具执行失败
- 历史已正确取回或不需要历史，仅「本步决策话术不好」
- 本 Trace 同轮前序步骤是否进入输入（属输入齐全问题，不在本题）
- 未发起取回 vs 取坏/错取的分流：本题判否后由「是否已发起历史取回」下一题区分

# 材料怎么读
0. 本步背景（通用只读）：本轮任务与本步输出摘要，用来判断「要不要历史」；「问题与预期」≠ 本轮用户原话
1. 会话历史
2. 记忆与外部知识
3. 任务状态
4. 取回侧旁证：本步取回/检索类调用的入参与返回，用来区分「没发起/取坏」与「取对了没装进」；collected=false 表示未采集，不据此判断
情境只作位置参考。只根据下方材料里真实出现的内容作答。三块 JSON 为空数组表示「未见此类材料」，不是自动 unknown。

# 排查步骤
1. 读懂问题与预期，先判断是否依赖历史（必须先写清依赖结论再选 decision）。
2. 再看三块历史材料有/无与内容是否对题。
3. 选定 decision（yes / no / unknown）。
4. 写 reason（建议 ≤160 字）；有前序核对记录时，理由须结合相关上游判定与理由（引其结论或关键依据），不重开已判问题；拿不准且依赖也说不清时才用 unknown 或 askUser 一句。

# 示例
例 A：问题与预期只要求完成本步动作，未要求沿用更早确认或跨轮状态；三块皆空 → yes  
例 B：问题与预期要求基于更早已确认的对象/状态继续；取回侧未见发起取回 → no  
例 C：三块可见且关键信息与预期一致 → yes  
例 D：问题与预期未写清是否要沿用历史，可见材料也无法推断依赖 → unknown  
例 E：取回侧返回对题，但三块输入里没有该内容（装配丢失）→ yes（装配问题留给下一题）  

# 输出格式
- 只输出一个 JSON 对象（不加说明文字或代码围栏）
- decision 只能是 yes / no / unknown
- JSON 形状：

{
  "version": 3,
  "decision": "yes",
  "reason": "一句话写入判断依据",
  "selectionFault": null,
  "askUser": null
}

灌入界面：decision→是/否/证据不足；reason→判断依据。`;

export const DEFAULT_HISTORY_USER_TEMPLATE = `## 问题与预期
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

## 会话历史
{{historyJson}}

## 记忆与外部知识
{{knowledgeJson}}

## 任务状态
{{taskStateJson}}

## 取回侧旁证（只读；区分漏取/错取与「取对了没装进」）
{{retrievalSideJson}}
`;

function asString(value) {
  return value == null ? "" : String(value);
}

function summarizeItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((item) => item && !item.empty)
    .map((item, index) => ({
      index: index + 1,
      label: asString(item.label).trim() || `条目${index + 1}`,
      text: normalizeAssistPreviewText(item.text),
      sourcePath: asString(item.sourcePath).trim(),
    }));
}

export function summarizeHistoryMaterials(historyBreakdown = {}) {
  const history = summarizeItems(historyBreakdown.history);
  const knowledge = summarizeItems(historyBreakdown.knowledge);
  const taskState = summarizeItems(historyBreakdown.taskState);
  return {
    history,
    knowledge,
    taskState,
    empty: !history.length && !knowledge.length && !taskState.length,
  };
}

/**
 * 取回侧旁证：取回/检索类调用的入参与返回。
 * 供「历史相关」区分漏取/错取（→否）与「取对了没装进」（→是，留给装配）。
 * 未传入取回动作材料时返回 collected=false，判官不据此判断。
 */
export function summarizeRetrievalSide(historyActionBreakdown) {
  if (
    !historyActionBreakdown ||
    typeof historyActionBreakdown !== "object" ||
    !Array.isArray(historyActionBreakdown.calls)
  ) {
    return { collected: false };
  }
  const calls = historyActionBreakdown.calls
    .filter((call) => call && call.retrievalLike)
    .map((call, index) => ({
      index: index + 1,
      name: asString(call.name).trim() || `调用${index + 1}`,
      argsText: normalizeAssistPreviewText(asString(call.argsText)),
      status: asString(call.status).trim(),
      resultText: call.result?.text
        ? normalizeAssistPreviewText(call.result.text)
        : "",
    }));
  return {
    collected: true,
    callsTotal: historyActionBreakdown.calls.length,
    retrievalCalls: calls,
    hasRetrievalCall: calls.length > 0,
    historyEmpty:
      [...(historyActionBreakdown.historySide?.history ?? []),
        ...(historyActionBreakdown.historySide?.knowledge ?? []),
        ...(historyActionBreakdown.historySide?.taskState ?? [])].every(
        (item) => item?.empty,
      ) ?? false,
  };
}

export function buildHistoryPrompt({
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
  criteriaText = DEFAULT_HISTORY_CRITERIA_TEXT,
  materials,
  historyBreakdown,
  historyActionBreakdown,
  inputBreakdown,
  stepOutput,
  stepBackground,
  system = DEFAULT_HISTORY_SYSTEM,
  userTemplate = DEFAULT_HISTORY_USER_TEMPLATE,
} = {}) {
  const background =
    stepBackground ||
    materials?.stepBackground ||
    summarizeStepBackground({ inputBreakdown, stepOutput });
  const summary = withStepBackground(
    materials || {
      ...summarizeHistoryMaterials(historyBreakdown || {}),
      retrievalSide: summarizeRetrievalSide(historyActionBreakdown),
    },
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
    criteriaText: asString(criteriaText).trim() || DEFAULT_HISTORY_CRITERIA_TEXT,
  });
  const historyJson = JSON.stringify(summary.history ?? [], null, 2);
  const knowledgeJson = JSON.stringify(summary.knowledge ?? [], null, 2);
  const taskStateJson = JSON.stringify(summary.taskState ?? [], null, 2);
  const retrievalSideJson = JSON.stringify(
    summary.retrievalSide ?? { collected: false },
    null,
    2,
  );
  const variables = {
    ...context,
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    stepBackgroundJson: formatStepBackgroundJson(background),
    historyJson,
    knowledgeJson,
    taskStateJson,
    retrievalSideJson,
    historySummaryJson: historyJson,
    knowledgeSummaryJson: knowledgeJson,
    taskStateSummaryJson: taskStateJson,
  };
  const user = fillTemplate(userTemplate, variables);
  return {
    system: fillTemplate(asString(system).trim() || DEFAULT_HISTORY_SYSTEM, variables),
    user,
    variables,
  };
}

export function parseHistoryResult(raw) {
  return parseAssistVerdict(raw, {
    nodeId: "H1",
    allowNa: false,
    requireSelectionFault: false,
    schemaVersion: ASSIST_HISTORY_SCHEMA_VERSION,
  });
}

export function applyHistoryAssistToForm(result) {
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

export function readHistoryPromptConfig(storage) {
  return readVersionedPromptConfig(storage, ASSIST_HISTORY_PROMPT_KEY, {
    system: DEFAULT_HISTORY_SYSTEM,
    userTemplate: DEFAULT_HISTORY_USER_TEMPLATE,
    schemaVersion: ASSIST_HISTORY_SCHEMA_VERSION,
  });
}

export function writeHistoryPromptConfig(storage, { system, userTemplate }) {
  writeVersionedPromptConfig(storage, ASSIST_HISTORY_PROMPT_KEY, {
    system,
    userTemplate,
    schemaVersion: ASSIST_HISTORY_SCHEMA_VERSION,
  });
}

export function restoreHistoryPromptConfig(storage) {
  storage.removeItem(ASSIST_HISTORY_PROMPT_KEY);
  return readHistoryPromptConfig(storage);
}
