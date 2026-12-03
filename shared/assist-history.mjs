import {
  extractJsonObject,
  normalizeLocateIssue,
  requireLocateIssue,
} from "./assist-locate-trace.mjs";

export { extractJsonObject, normalizeLocateIssue, requireLocateIssue };

export const ASSIST_HISTORY_PROMPT_KEY = "agent-tuning-assist-history-prompt";
export const ASSIST_HISTORY_SCHEMA_VERSION = 1;
const SUMMARY_LIMIT = 220;

export const DEFAULT_HISTORY_CRITERIA_TEXT = `1. 依赖：对照问题与预期及本步背景，本步是否需要历史对话 / 记忆 / 任务状态。
2. 取回：若需要，该取回的是否已进入本步输入；有无漏取、错取、过期。
3. 边界：只评「历史相关是否正确取回」；不评装配、选用、执行。不需要历史且三块皆空 → 通过。`;

export const DEFAULT_HISTORY_SYSTEM = `你是「判断节点 · 历史相关信息是否正确取回」辅助助手。
用户已定位到某条 Trace 的某一步。当前唯一要答：历史相关信息是否正确取回？

你的工作不是评 Prompt 装配、能力选用或工具执行，而是：对照「问题与预期」与本步历史材料，给出可直接填入界面的建议。

# 排查 SOP

## 概念

### 唯一结论
历史相关信息是否正确取回？
- yes = 是：① 本步需要的历史已正确取回；或 ② 本步并不依赖历史，三块为空/无可取回也不构成问题
- no = 否：本步依赖历史，却漏取、错取、过期/无关，或取回内容与问题与预期明显冲突
- unknown = 不清楚：是否依赖历史说不清，或关键材料残缺到无法对照
- na = 不适用：界面明确标注本步无需核历史（极少；多数「不需要」用 yes 即可）

### 先判依赖，再判取回（必守顺序）
1. 读「问题与预期」与定位背景：本步要完成的事是否依赖更早对话、记忆/检索或任务状态？
2. 若不依赖历史：三块皆空或仅有无关噪音 → decision=yes，reason 写清「本步不依赖历史取回」
3. 若依赖历史：再核对是否已取回且对题；缺失/错取 → no（或证据不足 → unknown）
4. 禁止「三块为空就一律 unknown/no」——空只在「需要却没有」时才是问题

### 三判据
1. 依赖：本步是否需要历史相关
2. 取回：需要时是否正确进入输入
3. 边界：不评装配块顺序、不评选错工具、不评执行失败

口诀：先问要不要历史；不要则空也算过；要则再问取没取对。

### 本节点与前后边界（必守）
属于本节点（可因此判 no）：
- 本步任务依赖的历史对话/记忆/状态缺失
- 取回了错误会话、错误实体、过期状态
- 历史材料与「问题与预期」在事实层面明显冲突

不属于本节点（不要因此判 no）：
- 系统提示词/工具说明装配顺序（下一节点）
- 选错能力/工具
- 工具执行失败
- 仅「本步决策话术不好」但历史已正确取回或不需要历史

### 材料（与界面 Tab 同名）
1. 会话历史
2. 记忆与外部知识
3. 任务状态
另附：问题与预期；定位信息（步骤名等）作背景

只依据摘要里真实出现的信息；禁止编造未给出的历史或状态。

## 步骤
1. 读懂问题与预期，先判断是否依赖历史。
2. 再看三块历史材料有/无与内容是否对题。
3. 选定 decision（yes / no / unknown / na）。
4. 写 reason；evidence 最多 5 条，part 只能是 history / knowledge / taskState / issueBrief。
5. 拿不准：decision=unknown，或 askUser 只问一句。

## 示例（示意，勿当作本题事实）

例 A：问题与预期只要求「调用能力 A 完成操作」，未提及需沿用更早确认；三块皆空  
→ decision=yes，reason：本步不依赖历史取回，材料空不构成问题

例 B：问题与预期要求「基于上一轮已确认的对象 ID 继续」；三块皆空或未见该 ID  
→ decision=no（或 unknown），reason：依赖的历史确认未取回

例 C：三块均可见且关键 ID 与预期一致 → decision=yes

# 输出约束
- 只输出一个 JSON 对象；不要 Markdown，不要代码围栏，不要 JSON 外的解释
- decision 只能是 yes / no / unknown / na
- confidence 只能是 high / medium / low
- evidence 最多 5 条；part 只能是 history / knowledge / taskState / issueBrief
- 需要追问时 askUser 为字符串，否则为 null
- JSON 形状：

{
  "version": 1,
  "decision": "yes",
  "confidence": "medium",
  "checks": {
    "relevance": { "ok": true, "note": "…" },
    "retrieval": { "ok": true, "note": "…" },
    "boundary": { "ok": true, "note": "…" }
  },
  "evidence": [
    { "part": "issueBrief", "ref": "issueBrief", "point": "…" }
  ],
  "reason": "一句话写入判断依据",
  "askUser": null,
  "notes": ""
}

灌入界面：decision→是/否/不适用/不清楚；reason→判断依据。`;

export const DEFAULT_HISTORY_USER_TEMPLATE = `## 问题与预期
{{issueBrief}}

## 定位
- sessionId：{{sessionId}}
- traceId：{{traceId}}
- stepLabel：{{stepLabel}}
- stepIndex / stepCount：{{stepIndex}} / {{stepCount}}
- observationName：{{observationName}}

## 判断标准（界面原文）
{{criteriaText}}

## 会话历史
{{historySummaryJson}}

## 记忆与外部知识
{{knowledgeSummaryJson}}

## 任务状态
{{taskStateSummaryJson}}
`;

function asString(value) {
  return value == null ? "" : String(value);
}

function clip(text, limit = SUMMARY_LIMIT) {
  const value = asString(text).trim();
  if (value.length <= limit) return value;
  return `${value.slice(0, Math.max(0, limit - 1))}…`;
}

function fillTemplate(template, values) {
  return asString(template).replace(/\{\{(\w+)\}\}/g, (_, key) =>
    values[key] == null ? "" : String(values[key]),
  );
}

function boolOrNull(value) {
  if (value === true) return true;
  if (value === false) return false;
  return null;
}

function summarizeItems(items, { limit = SUMMARY_LIMIT } = {}) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((item) => item && !item.empty)
    .map((item, index) => ({
      index: index + 1,
      label: asString(item.label).trim() || `条目${index + 1}`,
      text: clip(item.text, Math.max(limit, 200)),
      sourcePath: asString(item.sourcePath).trim(),
    }));
}

/** 把 H1 左栏三块压成辅助摘要。 */
export function summarizeHistoryMaterials(historyBreakdown = {}, { limit = SUMMARY_LIMIT } = {}) {
  const history = summarizeItems(historyBreakdown.history, { limit });
  const knowledge = summarizeItems(historyBreakdown.knowledge, { limit });
  const taskState = summarizeItems(historyBreakdown.taskState, { limit });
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
  criteriaText = DEFAULT_HISTORY_CRITERIA_TEXT,
  materials,
  historyBreakdown,
  system = DEFAULT_HISTORY_SYSTEM,
  userTemplate = DEFAULT_HISTORY_USER_TEMPLATE,
} = {}) {
  const summary = materials || summarizeHistoryMaterials(historyBreakdown || {});
  const user = fillTemplate(userTemplate, {
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    sessionId: asString(sessionId).trim() || "（未记录）",
    traceId: asString(traceId).trim() || "（未填写）",
    stepLabel: asString(stepLabel).trim() || "（未填写）",
    stepIndex: asString(stepIndex).trim() || "—",
    stepCount: asString(stepCount).trim() || "—",
    observationName: asString(observationName).trim() || "（未记录）",
    criteriaText: asString(criteriaText).trim() || DEFAULT_HISTORY_CRITERIA_TEXT,
    historySummaryJson: JSON.stringify(summary.history ?? [], null, 2),
    knowledgeSummaryJson: JSON.stringify(summary.knowledge ?? [], null, 2),
    taskStateSummaryJson: JSON.stringify(summary.taskState ?? [], null, 2),
  });
  return {
    system: asString(system).trim() || DEFAULT_HISTORY_SYSTEM,
    user,
  };
}

function normalizeCheck(value) {
  if (!value || typeof value !== "object") return { ok: null, note: "" };
  return {
    ok: boolOrNull(value.ok),
    note: asString(value.note).trim(),
  };
}

function normalizeEvidence(item) {
  if (!item || typeof item !== "object") return null;
  const part = asString(item.part).trim();
  const allowed = new Set(["history", "knowledge", "taskState", "issueBrief"]);
  if (!allowed.has(part)) return null;
  const point = asString(item.point).trim();
  if (!point) return null;
  return {
    part,
    ref: asString(item.ref).trim(),
    point,
  };
}

export function parseHistoryResult(raw) {
  const data = typeof raw === "string" ? extractJsonObject(raw) : raw;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "模型返回无法解析为 JSON 对象。" };
  }
  const decision = asString(data.decision ?? data.history).trim();
  if (!["yes", "no", "unknown", "na"].includes(decision)) {
    return { ok: false, error: "模型返回的 decision 无效（需要 yes / no / unknown / na）。" };
  }
  const confidenceRaw = asString(data.confidence).trim() || "medium";
  const confidence = ["high", "medium", "low"].includes(confidenceRaw) ? confidenceRaw : "medium";
  const checksSource = data.checks && typeof data.checks === "object" ? data.checks : {};
  const checks = {
    relevance: normalizeCheck(checksSource.relevance ?? checksSource.相关),
    retrieval: normalizeCheck(checksSource.retrieval ?? checksSource.取回),
    boundary: normalizeCheck(checksSource.boundary ?? checksSource.边界),
  };
  const evidence = Array.isArray(data.evidence)
    ? data.evidence.map(normalizeEvidence).filter(Boolean).slice(0, 5)
    : [];
  const askUser =
    data.askUser == null || data.askUser === "" ? null : asString(data.askUser).trim();
  const reason = asString(data.reason).trim();
  const notes = asString(data.notes).trim();
  if (!askUser && !reason) {
    return { ok: false, error: "模型未给出 reason，无法写入判断依据。" };
  }
  return {
    ok: true,
    value: {
      version: Number(data.version) || ASSIST_HISTORY_SCHEMA_VERSION,
      decision,
      confidence,
      checks,
      evidence,
      reason,
      askUser,
      notes,
    },
  };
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
  try {
    const raw = storage?.getItem?.(ASSIST_HISTORY_PROMPT_KEY);
    if (!raw) {
      return {
        system: DEFAULT_HISTORY_SYSTEM,
        userTemplate: DEFAULT_HISTORY_USER_TEMPLATE,
        source: "default",
      };
    }
    const data = JSON.parse(raw);
    const system = asString(data.system).trim();
    const userTemplate = asString(data.userTemplate).trim();
    if (!system || !userTemplate) {
      return {
        system: DEFAULT_HISTORY_SYSTEM,
        userTemplate: DEFAULT_HISTORY_USER_TEMPLATE,
        source: "default",
      };
    }
    return { system, userTemplate, source: "local" };
  } catch {
    return {
      system: DEFAULT_HISTORY_SYSTEM,
      userTemplate: DEFAULT_HISTORY_USER_TEMPLATE,
      source: "default",
    };
  }
}

export function writeHistoryPromptConfig(storage, { system, userTemplate }) {
  storage.setItem(
    ASSIST_HISTORY_PROMPT_KEY,
    JSON.stringify({
      system: asString(system).trim(),
      userTemplate: asString(userTemplate).trim(),
    }),
  );
}

export function restoreHistoryPromptConfig(storage) {
  storage.removeItem(ASSIST_HISTORY_PROMPT_KEY);
  return {
    system: DEFAULT_HISTORY_SYSTEM,
    userTemplate: DEFAULT_HISTORY_USER_TEMPLATE,
    source: "default",
  };
}
