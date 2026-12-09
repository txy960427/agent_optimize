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

export const ASSIST_EXECUTION_PROMPT_KEY = "agent-tuning-assist-execution-prompt";
export const ASSIST_EXECUTION_SCHEMA_VERSION = ASSIST_VERDICT_SCHEMA_VERSION;

export const DEFAULT_EXECUTION_CRITERIA_TEXT = `1. 约定：对照工具说明/约定，本次入参与返回是否落在约定内。
2. 执行：意图中的名称与入参，是否被改写、未执行、重复执行或对不上返回。
3. 可用性：返回结构/报错是否可供下游使用；约定内应成功却失败 → 倾向否。
4. 能力：任务所需的关键状态/能力，该工具是否具备；说明如实但该会的不会（能力缺口）→ 否，reason 标注「工具能力缺口」。
边界：不复审该不该选（留给 H3）；不因「选错工具但执行成功」判否；输入/装配问题不在此判；修好这一个工具解决不了、需改流程/信息流转的，不判能力缺口。`;

export const DEFAULT_EXECUTION_SYSTEM = `你是协助用户核对的助手。用户已定位到某条 Trace 的某一步；调用意图通常已确认。本题只答：工具是否按约定完成执行并返回？对照「问题与预期」与本步执行材料，给出可直接填入界面的建议。

# 概念

### 本题结论
工具是否按约定完成执行并返回？
- yes = 是：执行与返回符合工具约定；意图与执行对齐；且任务所需能力该工具具备
- no = 否：约定内应成功却失败；返回不符约定；错误不可用；执行侧错误改写请求；或该工具缺少任务所需的关键能力/状态（能力缺口：说明如实，但该会的不会）
- unknown = 证据不足：无执行观测，或无法与调用意图对齐；或业务预期未写明、无法判断「该会什么」
- na = 不适用：本步无工具调用、无需核执行（极少）

# 怎么判断
1. 约定：相对工具说明/约定，入参与返回是否合法、完整
2. 执行：意图中的名称/入参 vs 实际执行是否被改参、换名、未执行、重复执行
3. 可用性：返回字段/结构是否满足下游；报错是否可解释
4. 能力：任务所需的关键状态/能力，该工具是否具备；说明如实、执行正常，但任务所需结果拿不到（如应返回当前选中对象却恒为空）→ 能力缺口 → no
口诀：先问按约定做完没有，再问该会的会不会；该不该选另查。

# 本步只看
- 工具约定内应成功，却失败/超时/空返回且说明不可用
- 返回结构/字段明显不符约定，下游无法用
- 执行层相对意图被错误改参、换名、未执行、莫名重复
- 包装/路由层改坏请求导致违约（若材料可见）
- 任务所需的关键状态/能力该工具不具备（说明如实但拿不到，且修好这一个工具即可解决）

# 其他节点再看
- 该不该选、选错能力
- 工具说明源文写错/写差（名称、边界）但执行已按该说明完成 → 本题可为 yes（说明问题归输入/装配侧）
- 输入缺材料、装配问题
- 环境/权限/沙箱不可用
- 修好这一个工具解决不了、需改流程或信息流转 → 架构侧问题，本题可为 yes

# 材料怎么读
0. 本步背景（通用只读）：本轮任务与本步输出摘要；「问题与预期」≠ 本轮用户原话
1. 执行配对列表：每次调用的名称、入参、工具说明、返回/状态
2. 未配对返回
情境只作位置参考。只根据下方材料里真实出现的内容作答。
判断能力缺口必须对照「问题与预期」里的业务预期（该会什么）；预期未写明时不要猜，用 unknown 并 askUser 一句（如「需业务确认：该工具应否支持读取当前选中对象」）。

# 排查步骤
1. 读懂问题与预期与情境索引（及上游已判定，若有）。
2. 逐条看调用：意图入参 → 说明约定 → 返回状态 → 任务所需能力是否具备。
3. 选定 decision（yes / no / unknown / na）。
4. 写 reason（建议 ≤160 字）；判能力缺口时写明「工具能力缺口：应…而不会/拿不到」；拿不准用 unknown 或 askUser 一句。

# 示例
例 A：执行按说明返回约定字段 → yes
例 B：入参符合约定但工具侧失败 → no
例 C：无执行返回、无法对齐调用 → unknown
例 D：不该选该工具但执行成功符合说明 → yes（选用另查）
例 E：说明如实、执行正常，但任务所需状态拿不到（如应返回当前选中患者却恒为空，业务预期明确）→ no（工具能力缺口）
例 F：业务预期未写明、无法判断该不该会 → unknown（askUser 需业务确认）

# 输出格式
- 只输出一个 JSON 对象（不加说明文字或代码围栏）
- decision 只能是 yes / no / unknown / na
- JSON 形状：

{
  "version": 3,
  "decision": "no",
  "reason": "一句话写入判断依据",
  "selectionFault": null,
  "askUser": null
}

灌入界面：decision→是/否/不适用/证据不足；reason→判断依据。`;

export const DEFAULT_EXECUTION_USER_TEMPLATE = `## 问题与预期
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

## 执行摘要
{{executionSummary}}

## 执行配对（意图入参 · 说明 · 返回）
{{executionCallsJson}}

## 未配对返回
{{orphanResultsJson}}
`;

function asString(value) {
  return value == null ? "" : String(value);
}

export function summarizeExecutionMaterials(executionBreakdown = {}) {
  const calls = Array.isArray(executionBreakdown.calls)
    ? executionBreakdown.calls.map((call, index) => ({
        index: index + 1,
        name: asString(call.name).trim() || "未命名",
        ...sourceOrigin(call),
        fieldOrigins: callFieldOrigins(call),
        argsText: asString(call.argsText),
        catalogText: normalizeAssistPreviewText(call.catalog?.text),
        ...(call.catalog?.schema ? {catalogSchema:call.catalog.schema}:{}),
        resultText: normalizeAssistPreviewText(call.result?.text),
        status:
          call.status === "returned" || call.status === "empty" || call.status === "missing"
            ? call.status
            : "missing",
      }))
    : [];
  const orphanResults = Array.isArray(executionBreakdown.orphanResults)
    ? executionBreakdown.orphanResults
        .filter((item) => item && !item.empty)
        .map((item, index) => ({
          index: index + 1,
          label: asString(item.label).trim() || asString(item.name).trim() || `返回${index + 1}`,
          text: normalizeAssistPreviewText(item.text),
            ...sourceOrigin(item),
        }))
    : [];
  return {
    summary:
      asString(executionBreakdown.summary).trim() ||
      (calls.length ? `${calls.length} 次调用` : "本步无调用"),
    calls,
    orphanResults,
    empty: !calls.length && !orphanResults.length,
  };
}

export function buildExecutionPrompt({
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
  criteriaText = DEFAULT_EXECUTION_CRITERIA_TEXT,
  materials,
  executionBreakdown,
  inputBreakdown,
  stepOutput,
  stepBackground,
  system = DEFAULT_EXECUTION_SYSTEM,
  userTemplate = DEFAULT_EXECUTION_USER_TEMPLATE,
} = {}) {
  const background =
    stepBackground ||
    materials?.stepBackground ||
    summarizeStepBackground({ inputBreakdown, stepOutput });
  const summary = withStepBackground(
    materials || summarizeExecutionMaterials(executionBreakdown || {}),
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
    criteriaText: asString(criteriaText).trim() || DEFAULT_EXECUTION_CRITERIA_TEXT,
  });
  const variables = {
    ...context,
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    stepBackgroundJson: formatStepBackgroundJson(background),
    executionSummary: summary.summary || "（无）",
    executionCallsJson: JSON.stringify(summary.calls ?? [], null, 2),
    orphanResultsJson: JSON.stringify(summary.orphanResults ?? [], null, 2),
  };
  const user = fillTemplate(userTemplate, variables);
  return {
    system: fillTemplate(asString(system).trim() || DEFAULT_EXECUTION_SYSTEM, variables),
    user,
    variables,
  };
}

export function parseExecutionResult(raw) {
  return parseAssistVerdict(raw, {
    nodeId: "H4",
    allowNa: true,
    requireSelectionFault: false,
    schemaVersion: ASSIST_EXECUTION_SCHEMA_VERSION,
  });
}

export function applyExecutionAssistToForm(result) {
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

export function readExecutionPromptConfig(storage) {
  return readVersionedPromptConfig(storage, ASSIST_EXECUTION_PROMPT_KEY, {
    system: DEFAULT_EXECUTION_SYSTEM,
    userTemplate: DEFAULT_EXECUTION_USER_TEMPLATE,
    schemaVersion: ASSIST_EXECUTION_SCHEMA_VERSION,
  });
}

export function writeExecutionPromptConfig(storage, { system, userTemplate }) {
  writeVersionedPromptConfig(storage, ASSIST_EXECUTION_PROMPT_KEY, {
    system,
    userTemplate,
    schemaVersion: ASSIST_EXECUTION_SCHEMA_VERSION,
  });
}

export function restoreExecutionPromptConfig(storage) {
  storage.removeItem(ASSIST_EXECUTION_PROMPT_KEY);
  return readExecutionPromptConfig(storage);
}
