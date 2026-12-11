import {locateEnvelopeError} from "./assist-locator-contract.mjs";
import { parseSourceReferences } from "./assist-sources.mjs";
import {
  extractJsonObject,
  normalizeLocateIssue,
  requireLocateIssue,
} from "./assist-locate-trace.mjs";
import { normalizeAssistPreviewText } from "./assist-preview-text.mjs";

export { normalizeAssistPreviewText } from "./assist-preview-text.mjs";

export { normalizeLocateIssue, requireLocateIssue, extractJsonObject };

export const ASSIST_LOCATE_STEP_PROMPT_KEY = "agent-tuning-assist-locate-step-prompt";
export const ASSIST_ISSUE_STORAGE_KEY = "agent-tuning-assist-issue";
export const ASSIST_LOCATE_STEP_SCHEMA_VERSION = 2;
const SUMMARY_LIMIT = 160;

export const DEFAULT_LOCATE_STEP_SYSTEM = `你是协助用户排查的助手：根据「要查的问题」（哪里不对、期望怎样），在同一条 Trace 内按时间阅读步骤摘要，标出「关键异常起点」那一步。本步只做步骤定位；最终归因到装配、模型或环境留给后续判断。

材料里形如 [R…_0001] 的标记是「材料编号」，引用依据时填进 references.sourceId。

# 概念

### 关键步骤（first_fault）
相对「要查的问题」：输入还正常，但从这一步起处理或输出开始不对。取最早的那一步。

### 跟着错的步骤（later_cascade）
这一步基本是在接着用上游已经错的输入/状态，所以结果也不对；根因不在本步。

### 相关步骤（related）
同主题、可参考，但不是第一处偏离。

# 怎么判断

先按「要查的问题」与步骤摘要选一种入口，写入 entryUsed；再按方向规则判定 first_fault。

### 按线索找（keyword）
问题点名了工具名、字段、报错原文、界面文案等时用。
在 name、toolNames、textPreview、handoffPreview 里找命中步作锚点；锚点只是起点，还要用方向规则判定。

### 从报错倒查（status）
摘要里已有 errorCount>0 或明显失败/空返回，且问题在谈失败、报错时用。
以异常步为锚点：若该步输入已异常 → 沿上游倒查；若输入可接受而本步处理/输出坏 → 可能是 first_fault。

### 从头逐步比（compare）
没有强关键词、也没有可靠异常锚点，或问题是「结果不对/行为不符合期望」时用。
从 stepIndex=1 严格向后，逐步对照期望，找第一处偏离。

两种入口都像时，优先更能回答「要查的问题」的那一个；仍冲突则 askUser 问一句。

方向规则（三种入口共用）：
1. 本步相对期望仍可接受 → 继续向后。
2. 本步只是忠实处理了已异常的输入 → 沿上游回查更早的 first_fault。
3. 本步输入符合要求，而处理或输出异常 → 标为 first_fault；其后连锁问题最多再附 1–2 条 later_cascade/related。

# 排查步骤

1. 读懂要查的问题（期望与现象）。
2. 选入口并写入 entryUsed（keyword / status / compare）。
3. 按该入口找锚点，再用方向规则确定 first_fault。
4. 依据只能来自步骤摘要真实出现的信息。
5. 能定位则输出 focus + candidates；不能定位则 askUser 问一句，focus=null。

# 示例

要查的问题：希望用方式 A 完成，不要只用方式 B

步骤摘要（示意）：
- #1 工具_X → 查到目标，无异常
- #2 工具_B → 文本写「已按方式 B 处理」
- #3 模型回复「已完成」但用户侧仍看不到方式 A 的效果

正确：
- entryUsed=compare（或 keyword，若问题强调「方式 A/B」且摘要命中工具_B）
- first_fault=#2
- #3 可为 later_cascade / related

# 易错点
- 选报错次数最多或最晚的一步当关键起点
- 线索命中后直接当 first_fault，未再套方向规则

# 输出格式

- 只输出一个 JSON 对象（不加说明文字或代码围栏）
- stepIndex 从 1 开始，与摘要 index 一致；positionKey 原样回传
- candidates 最多 3 条；至多一条 role=first_fault
- entryUsed 只能是 keyword / status / compare
- role 只能是 first_fault / later_cascade / related
- 需要澄清时：askUser 为字符串，focus 为 null
- 不需要澄清时：askUser 为 null，focus 指向 first_fault
- JSON 形状：

{
  "version": 2,
  "entryUsed": "compare",
  "candidates": [
    {
      "rank": 1,
      "stepIndex": 2,
      "positionKey": "…",
      "role": "first_fault",
      "confidence": "high|medium|low",
      "reason": "为什么它是关键起点",
      "evidence": ["摘要里可核对的依据1", "依据2"]
    }
  ],
  "focus": { "stepIndex": 2, "positionKey": "…", "action": "select_and_scroll" },
  "askUser": null,
  "notes": "可选补充"
}`;

export const DEFAULT_LOCATE_STEP_USER_TEMPLATE = `## 要查的问题
{{issue}}

## Trace
- traceId：{{traceId}}
- stepCount：{{n}}
- requestPreview：{{request_preview}}
- outputPreview：{{output_preview}}

## 步骤摘要（时间序）
{{steps_summary_json}}`;

function asString(value) {
  return value == null ? "" : String(value);
}

function clip(value, limit = SUMMARY_LIMIT) {
  const text = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  return text.length > limit ? text.slice(0, limit) + "…" : text;
}

export function summarizeStepsForAssist(steps = [], limit = SUMMARY_LIMIT) {
  // 定位需要：工具名、模型回复、报错信号、可读工具结果；耗时对本步帮助小，不进摘要
  return (Array.isArray(steps) ? steps : []).map((step, index) => {
    const toolNames = Array.isArray(step.toolNames)
      ? step.toolNames.map((name) => asString(name).trim()).filter(Boolean)
      : [];
    const name =
      asString(step.name).trim() || toolNames[0] || `步骤 ${Number(step.index) || index + 1}`;
    return {
      index: Number(step.index) || index + 1,
      positionKey: asString(step.positionKey).trim(),
      ...(step.sourceId ? { sourceId: step.sourceId } : {}),
      kind: asString(step.kind).trim(),
      name,
      errorCount: Number(step.errorCount ?? 0),
      toolNames,
      textPreview: clip(normalizeAssistPreviewText(step.textPreview), limit),
      handoffPreview: clip(normalizeAssistPreviewText(step.handoffPreview), limit),
      coverage:'summary',
      truncation:{textPreview:!!step.truncation?.textPreview||normalizeAssistPreviewText(step.textPreview).length>limit,handoffPreview:!!step.truncation?.handoffPreview||normalizeAssistPreviewText(step.handoffPreview).length>limit,limit},
    };
  });
}

function normalizeCandidate(candidate) {
  if (!candidate || typeof candidate !== "object") return null;
  const stepIndex = Number(candidate.stepIndex);
  if (!Number.isInteger(stepIndex) || stepIndex < 1) return null;
  return {
    rank: Number(candidate.rank) || 99,
    stepIndex,
    positionKey: asString(candidate.positionKey).trim(),
    role: asString(candidate.role).trim() || "related",
    confidence: asString(candidate.confidence).trim() || "medium",
    reason: asString(candidate.reason).trim(),
    ...(candidate.references === undefined ? {} : { references: parseSourceReferences(candidate.references) }),
    evidence: Array.isArray(candidate.evidence)
      ? candidate.evidence.map((item) => asString(item).trim()).filter(Boolean)
      : [],
  };
}

function matchStep(steps, positionKey, stepIndex) {
  if (positionKey) {
    const byKey = steps.find((step) => step.positionKey === positionKey);
    if (byKey) {
      return {
        positionKey: byKey.positionKey,
        stepIndex: Number(byKey.index) || steps.findIndex((step) => step === byKey) + 1,
      };
    }
  }
  if (Number.isInteger(stepIndex) && stepIndex >= 1 && stepIndex <= steps.length) {
    const row = steps[stepIndex - 1];
    return {
      positionKey: row.positionKey,
      stepIndex: Number(row.index) || stepIndex,
    };
  }
  return null;
}

export function parseLocateStepResult(raw, steps = []) {
  const data = typeof raw === "string" ? extractJsonObject(raw) : raw;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "模型返回无法解析为 JSON 对象。" };
  }
  const envelopeError=locateEnvelopeError(data,steps,"step");
  if(envelopeError)return {ok:false,error:envelopeError};
  const summary = summarizeStepsForAssist(steps);
  const version = Number(data.version) || ASSIST_LOCATE_STEP_SCHEMA_VERSION;
  const entryUsed = asString(data.entryUsed).trim() || "compare";
  const candidates = Array.isArray(data.candidates)
    ? data.candidates.map(normalizeCandidate).filter(Boolean).sort((a, b) => a.rank - b.rank)
    : [];
  const askUser = data.askUser == null || data.askUser === "" ? null : asString(data.askUser).trim();
  const notes = asString(data.notes).trim();

  let focus = null;
  if (data.focus && typeof data.focus === "object") {
    const matched = matchStep(
      summary,
      asString(data.focus.positionKey).trim(),
      Number(data.focus.stepIndex),
    );
    if (!matched) {
      return { ok: false, error: "模型返回的 focus 无法对应到当前 Trace 的步骤列表。" };
    }
    focus = {
      ...matched,
      action: asString(data.focus.action).trim() || "select_and_scroll",
    };
  } else if (!askUser && candidates[0]) {
    const matched = matchStep(summary, candidates[0].positionKey, candidates[0].stepIndex);
    if (!matched) {
      return { ok: false, error: "模型返回的候选步骤无法对应到当前 Trace 的步骤列表。" };
    }
    focus = { ...matched, action: "select_and_scroll" };
  }

  const resolvedCandidates = [];
  for (const candidate of candidates) {
    const matched = matchStep(summary, candidate.positionKey, candidate.stepIndex);
    if (!matched) {
      return { ok: false, error: "模型返回的候选步骤无法对应到当前 Trace 的步骤列表。" };
    }
    resolvedCandidates.push({ ...candidate, ...matched });
  }

  return {
    ok: true,
    value: {
      version,
      entryUsed,
      candidates: resolvedCandidates,
      focus,
      askUser,
      notes,
    },
  };
}

export function resolveLocateStepFocus(result, steps = []) {
  if (!result || result.askUser) return null;
  const summary = summarizeStepsForAssist(steps);
  if (result.focus?.positionKey || result.focus?.stepIndex) {
    const matched = matchStep(summary, result.focus.positionKey, result.focus.stepIndex);
    if (!matched) return null;
    return {
      ...matched,
      action: result.focus.action || "select_and_scroll",
    };
  }
  const first = result.candidates?.[0];
  if (!first) return null;
  const matched = matchStep(summary, first.positionKey, first.stepIndex);
  if (!matched) return null;
  return { ...matched, action: "select_and_scroll" };
}

function fillTemplate(template, vars) {
  return String(template).replace(/\{\{(\w+)\}\}/g, (_, key) =>
    vars[key] == null ? "" : String(vars[key]),
  );
}

export function buildLocateStepPrompt({
  issue,
  traceId,
  steps = [],
  summaryLimit = SUMMARY_LIMIT,
  requestPreview = "",
  outputPreview = "",
  system = DEFAULT_LOCATE_STEP_SYSTEM,
  userTemplate = DEFAULT_LOCATE_STEP_USER_TEMPLATE,
} = {}) {
  const summary = summarizeStepsForAssist(steps, summaryLimit);
  const variables = {
    issue: normalizeLocateIssue(issue) || "（未填写）",
    traceId: asString(traceId).trim() || "（未填写）",
    n: summary.length,
    request_preview: clip(requestPreview, 180) || "（无）",
    output_preview: clip(outputPreview, 180) || "（无）",
    steps_summary_json: JSON.stringify(summary, null, 2),
  };
  const user = fillTemplate(userTemplate, variables);
  return {
    system: fillTemplate(asString(system).trim() || DEFAULT_LOCATE_STEP_SYSTEM, variables),
    user,
    variables,
  };
}

export function readLocateStepPromptConfig(storage) {
  try {
    const raw = storage?.getItem?.(ASSIST_LOCATE_STEP_PROMPT_KEY);
    if (!raw) {
      return {
        system: DEFAULT_LOCATE_STEP_SYSTEM,
        userTemplate: DEFAULT_LOCATE_STEP_USER_TEMPLATE,
        source: "default",
      };
    }
    const data = JSON.parse(raw);
    const system = asString(data.system).trim();
    const userTemplate = asString(data.userTemplate).trim();
    if (!system || !userTemplate) {
      return {
        system: DEFAULT_LOCATE_STEP_SYSTEM,
        userTemplate: DEFAULT_LOCATE_STEP_USER_TEMPLATE,
        source: "default",
      };
    }
    return { system, userTemplate, source: "local" };
  } catch {
    return {
      system: DEFAULT_LOCATE_STEP_SYSTEM,
      userTemplate: DEFAULT_LOCATE_STEP_USER_TEMPLATE,
      source: "default",
    };
  }
}

export function writeLocateStepPromptConfig(storage, { system, userTemplate }) {
  storage.setItem(
    ASSIST_LOCATE_STEP_PROMPT_KEY,
    JSON.stringify({
      system: asString(system),
      userTemplate: asString(userTemplate),
      updatedAt: new Date().toISOString(),
    }),
  );
}

export function restoreLocateStepPromptConfig(storage) {
  storage.removeItem(ASSIST_LOCATE_STEP_PROMPT_KEY);
  return readLocateStepPromptConfig(storage);
}

export function writeAssistIssue(storage, { sessionId = "", issue }) {
  const text = normalizeLocateIssue(issue);
  if (!text) return;
  storage.setItem(
    ASSIST_ISSUE_STORAGE_KEY,
    JSON.stringify({
      sessionId: asString(sessionId).trim(),
      issue: text,
      updatedAt: new Date().toISOString(),
    }),
  );
}

export function readAssistIssue(storage, sessionId) {
  try {
    const raw = storage?.getItem?.(ASSIST_ISSUE_STORAGE_KEY);
    if (!raw) return "";
    const data = JSON.parse(raw);
    const text = normalizeLocateIssue(data.issue);
    if (!text) return "";
    if (sessionId != null && String(sessionId).trim()) {
      const savedSession = asString(data.sessionId).trim();
      if (savedSession && savedSession !== String(sessionId).trim()) return "";
    }
    return text;
  } catch {
    return "";
  }
}
