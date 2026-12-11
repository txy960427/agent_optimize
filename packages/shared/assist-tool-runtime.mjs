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

export const ASSIST_TOOL_RUNTIME_PROMPT_KEY =
  "agent-tuning-assist-tool-runtime-prompt";
/** v4：判是的 reason 合同变更（第一句先引上游否因，再写归因），旧存量提示词回退默认。 */
export const ASSIST_TOOL_RUNTIME_SCHEMA_VERSION = 4;

export const DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT = `1. 前提：上游「工具侧」已否；本题不再重判选用对错与约定内业务细账。
2. 运行类：权限、超时、沙箱、网络、资源、安全拦截等是否主导本次失败。
3. 出口：有运行类主导 → 否（转环境）；无或明显业务/约定内失败 → 是（归工具）。`;

export const DEFAULT_TOOL_RUNTIME_SYSTEM = `你是协助用户核对的助手。用户已定位到某条 Trace 的某一步。上游「工具侧」已判定为否。本题只答：工具的运行条件是否支撑本次调用？不再重判选用对不对、约定内业务失败细账。

# 概念

### 本题结论
工具的运行条件是否支撑本次调用？
- yes = 是：未见运行类阻碍，或失败更像工具约定内/能力/返回问题 → 归工具
- no = 否：权限/超时/沙箱/网络/资源等运行类迹象主导 → 转环境
- unknown = 证据不足：报错两可、材料矛盾，无法区分运行类与工具业务类

口诀：是 → 工具；否 → 环境（题名是「运行条件是否支撑」，不支撑=否=环境）。

# 怎么判断
1. 先抓运行类关键词/迹象：权限、配额、沙箱、超时、连接、OOM、安全拦截。
2. 有且主导本次失败 → no。
3. 无运行类迹象，或明显是参数非法、业务空结果、约定内失败 → yes。
4. 两可矛盾 → unknown。

# 本步只看
- 权限拒绝、配额耗尽、沙箱不可用、关键配置缺失
- 环境侧超时/不可达、资源耗尽、安全监督拦截
- 与本次工具失败直接相关的返回/报错原文

# 其他节点再看
- 选错工具、约定内业务失败细节 → 上游工具侧（已否）
- 模型决策对错 → 模型判断
- 整题总环境巡检（与本次调用无关）→ 环境总问；本题只收在本次失败线索

# 材料怎么读
0. 本步背景（通用只读）：本轮任务与本步输出摘要；「问题与预期」≠ 本轮用户原话
1. 本次失败线索：工具侧判定理由（prior）+ 配对调用返回/报错 + 同 Trace 运行/错误线索
范围收在「本次工具失败」，不要整题重做一遍总环境巡检。
前序若环境已是，仅当本次线索更像漏判运行类才否。

# 排查步骤
1. 读工具侧否因（前序核对）。
2. 扫失败线索里的运行类迹象。
3. 主导 → no；否则 yes；两可 → unknown。
4. 写 reason（建议 ≤160 字）；判否写清运行类迹象；判是第一句先引上游「工具侧」否的问题（从前序核对记录取），第二句写为何归工具。

# 示例
例 A：403 / sandbox denied / permission denied → no（转环境）
例 B：「参数非法」/业务空结果、无运行类迹象 → yes（归工具；reason 第一句引工具侧否因，第二句写无运行类迹象）
例 C：无返回且无运行线索 → unknown
例 D：超时文案指向基础设施不可达 → no

# 输出格式
- 只输出一个 JSON 对象（不加说明文字或代码围栏）
- decision 只能是 yes / no / unknown
- 判是时 reason 固定两句：第一句引上游「工具侧」否的问题（前序核对记录里取），第二句写为何归工具
- JSON 形状：

{
  "version": 4,
  "decision": "no",
  "reason": "一句话写入判断依据",
  "selectionFault": null,
  "askUser": null
}

灌入界面：decision→是/否/证据不足；reason→判断依据。`;

export const DEFAULT_TOOL_RUNTIME_USER_TEMPLATE = `## 问题与预期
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

## 本次失败线索
工具侧判定理由：{{priorReason}}

### 配对调用返回/报错
{{failureCluesJson}}

### 同 Trace 运行/错误线索
{{environmentCluesJson}}
`;

function asString(value) {
  return value == null ? "" : String(value);
}

const RUNTIME_HINT_RE =
  /permission|denied|forbidden|unauthorized|timeout|timed?\s*out|sandbox|quota|oom|out of memory|network|ECONN|ENOTFOUND|403|401|429|503|安全拦截|权限|超时|沙箱|配额|资源/i;

export function looksLikeRuntimeFailure(text = "") {
  return RUNTIME_HINT_RE.test(asString(text));
}

export function summarizeToolRuntimeMaterials(input = {}) {
  const calls = Array.isArray(input.calls)
    ? input.calls.map((call, index) => ({
        index: index + 1,
        name: asString(call.name).trim() || `调用${index + 1}`,
        ...sourceOrigin(call),
        fieldOrigins: callFieldOrigins(call),
        argsText: asString(call.argsText),
        resultText: normalizeAssistPreviewText(
          call.resultText ?? call.result?.text,
        ),
        status: asString(call.status),
        runtimeLike: looksLikeRuntimeFailure(
          `${call.resultText ?? call.result?.text ?? ""} ${call.status ?? ""}`,
        ),
      }))
    : [];
  const environmentClues = Array.isArray(input.environmentClues)
    ? input.environmentClues
        .filter((item) => item && asString(item.text || item.label).trim())
        .map((item, index) => ({
          index: index + 1,
          label: asString(item.label || item.name).trim() || `线索${index + 1}`,
          text: normalizeAssistPreviewText(item.text),
          runtimeLike: looksLikeRuntimeFailure(item.text),
        }))
    : [];
  const priorReason = asString(input.priorReason).trim();
  const hasRuntimeHint =
    looksLikeRuntimeFailure(priorReason) ||
    calls.some((call) => call.runtimeLike) ||
    environmentClues.some((item) => item.runtimeLike);
  return {
    priorReason,
    calls,
    environmentClues,
    hasRuntimeHint,
    empty: !priorReason && !calls.length && !environmentClues.length,
  };
}

export function buildToolRuntimePrompt({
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
  criteriaText = DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT,
  materials,
  toolRuntimeBreakdown,
  inputBreakdown,
  stepOutput,
  stepBackground,
  system = DEFAULT_TOOL_RUNTIME_SYSTEM,
  userTemplate = DEFAULT_TOOL_RUNTIME_USER_TEMPLATE,
} = {}) {
  const background =
    stepBackground ||
    materials?.stepBackground ||
    summarizeStepBackground({ inputBreakdown, stepOutput });
  const summary = withStepBackground(
    materials || summarizeToolRuntimeMaterials(toolRuntimeBreakdown || {}),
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
      asString(criteriaText).trim() || DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT,
  });
  const variables = {
    ...context,
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    stepBackgroundJson: formatStepBackgroundJson(background),
    priorReason: summary.priorReason || "（无）",
    failureCluesJson: JSON.stringify(summary.calls ?? [], null, 2),
    environmentCluesJson: JSON.stringify(
      summary.environmentClues ?? [],
      null,
      2,
    ),
  };
  const user = fillTemplate(userTemplate, variables);
  return {
    system: fillTemplate(
      asString(system).trim() || DEFAULT_TOOL_RUNTIME_SYSTEM,
      variables,
    ),
    user,
    variables,
  };
}

export function parseToolRuntimeResult(raw) {
  return parseAssistVerdict(raw, {
    nodeId: "H4E",
    allowNa: false,
    requireSelectionFault: false,
    schemaVersion: ASSIST_TOOL_RUNTIME_SCHEMA_VERSION,
  });
}

export function applyToolRuntimeAssistToForm(result) {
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

export function readToolRuntimePromptConfig(storage) {
  return readVersionedPromptConfig(storage, ASSIST_TOOL_RUNTIME_PROMPT_KEY, {
    system: DEFAULT_TOOL_RUNTIME_SYSTEM,
    userTemplate: DEFAULT_TOOL_RUNTIME_USER_TEMPLATE,
    schemaVersion: ASSIST_TOOL_RUNTIME_SCHEMA_VERSION,
    minStoredVersion: ASSIST_TOOL_RUNTIME_SCHEMA_VERSION,
  });
}

export function writeToolRuntimePromptConfig(storage, { system, userTemplate }) {
  writeVersionedPromptConfig(storage, ASSIST_TOOL_RUNTIME_PROMPT_KEY, {
    system,
    userTemplate,
    schemaVersion: ASSIST_TOOL_RUNTIME_SCHEMA_VERSION,
  });
}

export function restoreToolRuntimePromptConfig(storage) {
  storage.removeItem(ASSIST_TOOL_RUNTIME_PROMPT_KEY);
  return readToolRuntimePromptConfig(storage);
}

export function mockToolRuntimeCompletion({ materials = null } = {}) {
  const summary =
    materials && typeof materials === "object"
      ? materials
      : summarizeToolRuntimeMaterials({});
  if (summary.hasRuntimeHint) {
    return JSON.stringify({
      version: 4,
      decision: "no",
      reason: "mock：可见权限/超时/沙箱等运行类迹象，运行条件不支撑。",
      selectionFault: null,
      askUser: null,
    });
  }
  if (summary.empty) {
    return JSON.stringify({
      version: 4,
      decision: "unknown",
      reason: "mock：失败线索不足，无法区分运行类与工具业务类。",
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 4,
    decision: "yes",
    reason: "mock：上游工具侧判否（见前序核对）；未见运行类阻碍，归工具。",
    selectionFault: null,
    askUser: null,
  });
}
