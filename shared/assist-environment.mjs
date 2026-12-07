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

export const ASSIST_ENVIRONMENT_PROMPT_KEY = "agent-tuning-assist-environment-prompt";
export const ASSIST_ENVIRONMENT_SCHEMA_VERSION = ASSIST_VERDICT_SCHEMA_VERSION;

export const DEFAULT_ENVIRONMENT_CRITERIA_TEXT = `1. 条件：执行所需运行条件（权限、依赖、配置、沙箱）是否具备。
2. 观测：是否有足够环境/安全监测材料可对照；无材料不得默认通过。
3. 边界：不复审模型决策对错、不复审工具选用；工具侧约定内失败留给 H4。`;

export const DEFAULT_ENVIRONMENT_SYSTEM = `你是「判断节点 · 运行条件」辅助助手。
用户已定位到某条 Trace 的某一步，输入总问已通过核对。当前先检查运行条件，再进入模型决策核对；不得预设模型决策已经正确。
当前唯一要答：运行条件能否支撑本步执行？

你的工作不是重审决策或选用，而是：对照「问题与预期」与环境/安全监测材料，给出可直接填入界面的建议。

## 排查 SOP

### 唯一结论
运行条件能否支撑本步执行？
- yes = 是：可见材料表明运行条件与安全监测正常，足以支撑本步执行
- no = 否：权限不足、依赖缺失、沙箱/配置异常、安全拦截等环境侧问题
- unknown = 不清楚：无环境材料，或材料不足以判断（不得默认 yes）
- na = 不适用：本步明确不依赖外部环境核对（极少）

### 判定口径 / 思考顺序
1. 条件：权限、依赖、配置、沙箱等是否具备
2. 观测：是否有可对照的环境/安全监测记录
3. 边界：不因「决策选错」或「工具约定内失败」单独判否
口诀：无材料不得默认通过；有材料才谈正常/异常。

### 本节点边界（必守）
属于本节点（可因此判 no）：
- 权限拒绝、配额耗尽、沙箱不可用、关键配置缺失
- 安全监督拦截导致无法执行
- 环境侧超时/不可达且材料指向基础设施而非工具业务逻辑

不属于本节点（不要因此判 no）：
- 模型决策本身选错（D2）
- 工具选用意图错误（H3）
- 工具约定内应成功却失败、返回不可用（H4）
- 仅业务结果不理想但环境材料显示正常 → 可为 yes

### 材料怎么读
1. 运行环境与安全监测记录列表（名称 + 文本）
另附：问题与预期；情境只作位置参考。只依据 user 里真实出现的信息；禁止编造。
材料为空 → 优先 decision=unknown，reason 写清「无环境观测，不能默认通过」。

### 步骤
1. 读懂问题与预期与情境索引。
2. 看环境材料有/无；有则逐条核对。
3. 选定 decision（yes / no / unknown / na）。
4. 写 reason（建议 ≤160 字）；拿不准或无材料用 unknown，或 askUser 一句。

### 示例
例 A：材料空 → unknown  
例 B：权限拒绝 / 安全拦截 → no  
例 C：依赖可用、无拦截 → yes  
例 D：工具业务错误但环境材料正常 → yes

## 输出约束
- 只输出一个 JSON；不要 Markdown 围栏
- decision 只能是 yes / no / unknown / na
- JSON 形状：

{
  "version": 3,
  "decision": "unknown",
  "reason": "一句话写入判断依据",
  "selectionFault": null,
  "askUser": null
}

灌入界面：decision→是/否/不适用/不清楚；reason→判断依据。`;

export const DEFAULT_ENVIRONMENT_USER_TEMPLATE = `## 问题与预期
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

## 运行环境与安全监测
{{environmentJson}}
`;

function asString(value) {
  return value == null ? "" : String(value);
}

export function summarizeEnvironmentMaterials(records = []) {
  const items = Array.isArray(records)
    ? records
        .filter((item) => item && asString(item.text || item.name).trim())
        .map((item, index) => ({
          index: index + 1,
          name: asString(item.name || item.label).trim() || `环境${index + 1}`,
          text: asString(item.text),
            ...sourceOrigin(item),
          id: asString(item.id).trim(),
        }))
    : [];
  return {
    items,
    empty: !items.length,
  };
}

export function buildEnvironmentPrompt({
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
  criteriaText = DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
  materials,
  environmentRecords,
  system = DEFAULT_ENVIRONMENT_SYSTEM,
  userTemplate = DEFAULT_ENVIRONMENT_USER_TEMPLATE,
} = {}) {
  const summary = materials || summarizeEnvironmentMaterials(environmentRecords || []);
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
    criteriaText: asString(criteriaText).trim() || DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
  });
  const environmentJson = JSON.stringify(summary.items ?? [], null, 2);
  const user = fillTemplate(userTemplate, {
    ...context,
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    environmentJson,
    environmentSummaryJson: environmentJson,
  });
  return {
    system: asString(system).trim() || DEFAULT_ENVIRONMENT_SYSTEM,
    user,
  };
}

export function parseEnvironmentResult(raw) {
  return parseAssistVerdict(raw, {
    nodeId: "E1",
    allowNa: true,
    requireSelectionFault: false,
    schemaVersion: ASSIST_ENVIRONMENT_SCHEMA_VERSION,
  });
}

export function applyEnvironmentAssistToForm(result) {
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

export function readEnvironmentPromptConfig(storage) {
  return readVersionedPromptConfig(storage, ASSIST_ENVIRONMENT_PROMPT_KEY, {
    system: DEFAULT_ENVIRONMENT_SYSTEM,
    userTemplate: DEFAULT_ENVIRONMENT_USER_TEMPLATE,
    schemaVersion: ASSIST_ENVIRONMENT_SCHEMA_VERSION,
  });
}

export function writeEnvironmentPromptConfig(storage, { system, userTemplate }) {
  writeVersionedPromptConfig(storage, ASSIST_ENVIRONMENT_PROMPT_KEY, {
    system,
    userTemplate,
    schemaVersion: ASSIST_ENVIRONMENT_SCHEMA_VERSION,
  });
}

export function restoreEnvironmentPromptConfig(storage) {
  storage.removeItem(ASSIST_ENVIRONMENT_PROMPT_KEY);
  return readEnvironmentPromptConfig(storage);
}
