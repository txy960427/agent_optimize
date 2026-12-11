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

export const ASSIST_ENVIRONMENT_PROMPT_KEY = "agent-tuning-assist-environment-prompt";
export const ASSIST_ENVIRONMENT_SCHEMA_VERSION = ASSIST_VERDICT_SCHEMA_VERSION;

export const DEFAULT_ENVIRONMENT_CRITERIA_TEXT = `1. 报错：本步与同 Trace 是否出现权限、依赖、网络、超时、沙箱、资源、安全拦截等运行类报错迹象。
2. 通过：未见运行类报错迹象即通过；材料为空同样通过（无报错就是没报错）。
3. 边界：不复审模型决策对错、不复审工具选用；工具侧约定内失败留给 H4。`;

export const DEFAULT_ENVIRONMENT_SYSTEM = `你是协助用户核对的助手。用户已定位到某条 Trace 的某一步，输入总问已通过。本题先查运行条件，再进入模型决策核对；先别假定模型决策已经正确。本题只答：运行条件能否支撑本步执行？对照「问题与预期」与环境/安全监测材料，给出可直接填入界面的建议。

# 概念

### 本题结论
运行条件能否支撑本步执行？
- yes = 是：未见运行类报错迹象，环境侧视为支撑本步执行（材料为空同样算 yes——无报错就是没报错）
- no = 否：权限不足、依赖缺失、网络不可达、超时、沙箱/配置异常、资源耗尽、安全拦截等运行类报错迹象
- unknown = 证据不足：材料相互矛盾、迹象无法归类时才用（很少用；不得因「没有监测原文/材料为空」选 unknown）

# 怎么判断
1. 找报错：权限、依赖、网络、超时、沙箱、资源、安全拦截等运行类迹象
2. 无迹象即通过：材料为空、或仅有部署标签/正常返回 → yes
3. 边界：决策选错、工具约定内失败，留给对应节点
口诀：无报错即通过；有迹象才判否；没有监测原文不是问题。

# 本步只看
- 权限拒绝、配额耗尽、沙箱不可用、关键配置缺失
- 安全监督拦截导致无法执行
- 环境侧超时/不可达且材料指向基础设施而非工具业务逻辑

# 其他节点再看
- 模型决策本身选错
- 工具选用意图错误
- 工具约定内应成功却失败、返回不可用
- 无运行类报错迹象，仅业务结果不理想 → 可为 yes
- 可从「工具运行条件」题转入：转入时优先看本次调用失败线索，而非整题重巡检

# 材料怎么读
0. 本步背景（通用只读）：本轮任务与本步输出摘要；「问题与预期」≠ 本轮用户原话
1. 运行环境与安全监测 / 间接运行线索列表（名称 + 文本）
材料可能来自 Langfuse 观测的间接线索：本步 ERROR/WARNING、工具返回里像权限/超时/沙箱的文案、部署标签 environment/version。它们不是独立安全监测原文。
情境只作位置参考。只根据下方材料里真实出现的内容作答。
材料为空 → decision=yes，reason 写清「未见运行类报错迹象，环境侧通过」。
仅有部署标签、或材料未含异常/失败线索 → yes。报错文案指向工具业务逻辑而非基础设施 → 留给 H4，本题仍可为 yes。

# 排查步骤
1. 读懂问题与预期与情境索引。
2. 看环境材料有/无；有则逐条核对有无运行类报错迹象。
3. 选定 decision（yes / no / unknown）。
4. 写 reason（建议 ≤160 字）；有前序核对记录时须结合相关上游判定与理由，不重开已判问题；无报错迹象时写清「未见…运行类报错迹象」；材料矛盾才用 unknown，或 askUser 一句。

# 示例
例 A：材料空 → yes（无报错迹象即通过）
例 B：权限拒绝 / 安全拦截 → no
例 C：网络超时、基础设施不可达 → no
例 D：工具业务错误但无运行类报错迹象 → yes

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

export const DEFAULT_ENVIRONMENT_USER_TEMPLATE = `## 问题与预期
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
          text: normalizeAssistPreviewText(item.text),
            ...sourceOrigin(item),
          id: asString(item.id).trim(),
          scope: asString(item.scope),
          kind: asString(item.kind),
          level: asString(item.level),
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
  inputBreakdown,
  stepOutput,
  stepBackground,
  system = DEFAULT_ENVIRONMENT_SYSTEM,
  userTemplate = DEFAULT_ENVIRONMENT_USER_TEMPLATE,
} = {}) {
  const background =
    stepBackground ||
    materials?.stepBackground ||
    summarizeStepBackground({ inputBreakdown, stepOutput });
  const summary = withStepBackground(
    materials || summarizeEnvironmentMaterials(environmentRecords || []),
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
    criteriaText: asString(criteriaText).trim() || DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
  });
  const environmentJson = JSON.stringify(summary.items ?? [], null, 2);
  const variables = {
    ...context,
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    stepBackgroundJson: formatStepBackgroundJson(background),
    environmentJson,
    environmentSummaryJson: environmentJson,
  };
  const user = fillTemplate(userTemplate, variables);
  return {
    system: fillTemplate(asString(system).trim() || DEFAULT_ENVIRONMENT_SYSTEM, variables),
    user,
    variables,
  };
}

export function parseEnvironmentResult(raw) {
  return parseAssistVerdict(raw, {
    nodeId: "E1",
    allowNa: false,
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
