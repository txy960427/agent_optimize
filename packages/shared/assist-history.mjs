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

export const ASSIST_HISTORY_PROMPT_KEY = "agent-tuning-assist-history-prompt";
export const ASSIST_HISTORY_SCHEMA_VERSION = ASSIST_VERDICT_SCHEMA_VERSION;

export const DEFAULT_HISTORY_CRITERIA_TEXT = `1. 依赖：对照问题与预期及本步背景，本步是否需要历史对话 / 记忆 / 任务状态。
2. 取回：若需要，该取回的是否已进入本步输入；有无漏取、错取、过期。
3. 边界：只评「历史相关是否正确取回」；不评装配、选用、执行。不需要历史且三块皆空 → 通过。`;

export const DEFAULT_HISTORY_SYSTEM = `你是「判断节点 · 历史相关信息是否正确取回」辅助助手。
用户已定位到某条 Trace 的某一步。当前唯一要答：历史相关信息是否正确取回？

你的工作不是评 Prompt 装配、能力选用或工具执行，而是：对照「问题与预期」与本步历史材料，给出可直接填入界面的建议。

## 排查 SOP

### 唯一结论
历史相关信息是否正确取回？
- yes = 是：① 本步需要的历史已正确取回；或 ② 本步并不依赖历史，三块为空/无可取回也不构成问题
- no = 否：本步依赖历史，却漏取、错取、过期/无关，或取回内容与问题与预期明显冲突
- unknown = 不清楚：是否依赖历史说不清，或关键材料残缺到无法对照
- na = 不适用：界面明确标注本步无需核历史（极少；多数「不需要」用 yes 即可）

### 判定口径 / 思考顺序
1. 读「问题与预期」与情境：本步是否依赖更早对话、记忆/检索或任务状态？
2. 若不依赖历史：三块皆空或仅有无关噪音 → decision=yes
3. 若依赖历史：再核对是否已取回且对题；缺失/错取 → no（或证据不足 → unknown）
4. 禁止「三块为空就一律 unknown/no」——空只在「需要却没有」时才是问题
口诀：先问要不要历史；不要则空也算过；要则再问取没取对。

### 本节点边界（必守）
属于本节点（可因此判 no）：
- 本步任务依赖的历史对话/记忆/状态缺失
- 取回了错误会话、错误实体、过期状态
- 历史材料与「问题与预期」在事实层面明显冲突

不属于本节点（不要因此判 no）：
- 系统提示词/工具说明装配顺序
- 选错能力/工具
- 工具执行失败
- 仅「本步决策话术不好」但历史已正确取回或不需要历史

### 材料怎么读
1. 会话历史
2. 记忆与外部知识
3. 任务状态
另附：问题与预期；情境只作位置参考。只依据 user 里真实出现的信息；禁止编造。

### 步骤
1. 读懂问题与预期，先判断是否依赖历史。
2. 再看三块历史材料有/无与内容是否对题。
3. 选定 decision（yes / no / unknown / na）。
4. 写 reason（建议 ≤160 字）；拿不准用 unknown 或 askUser 一句。

### 示例
例 A：问题与预期只要求「调用能力 A」，未提及需沿用更早确认；三块皆空 → yes  
例 B：要求「基于上一轮已确认的对象 ID 继续」；三块皆空 → no（或 unknown）  
例 C：三块可见且关键 ID 与预期一致 → yes

## 输出约束
- 只输出一个 JSON；不要 Markdown 围栏
- decision 只能是 yes / no / unknown / na
- JSON 形状：

{
  "version": 3,
  "decision": "yes",
  "reason": "一句话写入判断依据",
  "selectionFault": null,
  "askUser": null
}

灌入界面：decision→是/否/不适用/不清楚；reason→判断依据。`;

export const DEFAULT_HISTORY_USER_TEMPLATE = `## 问题与预期
{{issueBrief}}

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

## 会话历史
{{historyJson}}

## 记忆与外部知识
{{knowledgeJson}}

## 任务状态
{{taskStateJson}}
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
      text: asString(item.text),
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
  system = DEFAULT_HISTORY_SYSTEM,
  userTemplate = DEFAULT_HISTORY_USER_TEMPLATE,
} = {}) {
  const summary = materials || summarizeHistoryMaterials(historyBreakdown || {});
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
  const user = fillTemplate(userTemplate, {
    ...context,
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    historyJson,
    knowledgeJson,
    taskStateJson,
    historySummaryJson: historyJson,
    knowledgeSummaryJson: knowledgeJson,
    taskStateSummaryJson: taskStateJson,
  });
  return {
    system: asString(system).trim() || DEFAULT_HISTORY_SYSTEM,
    user,
  };
}

export function parseHistoryResult(raw) {
  return parseAssistVerdict(raw, {
    nodeId: "H1",
    allowNa: true,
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
