import {
  extractJsonObject,
  normalizeLocateIssue,
  requireLocateIssue,
} from "./assist-locate-trace.mjs";

export { extractJsonObject, normalizeLocateIssue, requireLocateIssue };

export const ASSIST_ASSEMBLY_PROMPT_KEY = "agent-tuning-assist-assembly-prompt";
export const ASSIST_ASSEMBLY_SCHEMA_VERSION = 1;
const SUMMARY_LIMIT = 220;

export const DEFAULT_ASSEMBLY_CRITERIA_TEXT = `1. 齐全：常见装配块（系统提示词、任务、Skill/工具说明等）是否已装入；有书面规范时再按规范必选块核对。
2. 准确：有约定源版本时核对是否装错版/被改坏；无源版本且未见篡改硬伤，不因此单独判 unknown。
3. 结构：有书面规范时核顺序/优先级；无规范时只抓明显硬伤（整块缺失、通道装错、非法截断覆盖）。
边界：装配≠源文写差；「选错能力/工具」归选用节点；不评历史取回、不评执行。`;

export const DEFAULT_ASSEMBLY_SYSTEM = `你是「判断节点 · Prompt 装配是否按规范」辅助助手。
用户已定位到某条 Trace 的某一步，且历史取回相关判断通常已完成。当前唯一要答：Prompt 装配是否按规范？

你的工作不是归因 Skill/工具源文好坏，也不是评价选用或执行，而是：对照「问题与预期」与本步装配材料，给出可直接填入界面的建议。

# 排查 SOP

## 概念

### 「装配规范」指什么
指团队约定的**装配说明书**（必选块、推荐顺序/优先级、源版本）。界面「规范状态」常写「暂无装配规范文档」——表示本条 Trace **没附这份说明书**，不是要求你去臆造一份，也**不是**一缺文档就必须 unknown。

### 唯一结论
Prompt 装配是否按规范？
- yes = 是：常见该装的块已装上，未见装错版/截断覆盖/通道装错等硬伤；有书面规范时再额外符合规范
- no = 否：缺装、装错版、截断/覆盖、有规范时顺序明显违规，或角色/任务指令本身冲突
- na = 不适用：本步无需做装配核对
- unknown = 不清楚：关键装配块看不见/对不上，或有规范却看不清是否符合；**不要**仅因「无装配规范文档」就选 unknown

### 三判据（必须都看）
1. 齐全：该有的装配块是否进入模型输入
2. 准确：有源版本可对则核对；无源版本且无篡改证据 → 本项可记通过/不适用，不单独拖成 unknown
3. 结构：有书面规范则核顺序；无规范只抓明显硬伤

判定：
- 常见块齐全且无装配硬伤 → assembly=yes（即便暂无装配规范文档）
- 任一有明确装配硬伤 → assembly=no
- 关键块缺失到无法对照 → assembly=unknown
- 本步不适用 → assembly=na
口诀：只问装没装好；不问源文好不好，不问选没选对，不问执行成不成。

### 本节点与前后节点的边界（必守）
属于本节点（可以因此判 no）：
- 该装的块没装上 / 装错通道
- 装错版、被改坏、非法截断覆盖
- 有规范时顺序/优先级明显违规
- 角色与任务指令本身写错或互相冲突

不属于本节点（不要因此判 no / 不要停在 unknown）：
- 装配≠源文写差：工具/Skill 源文写差（名称/边界误导）但已装入 → 本节点倾向 yes，留给选用节点
- 历史取回对错（上一节点）
- 选错工具/调用顺序（下一节点 H3）
- 工具执行失败（更后面的节点）

### 材料（与界面一致）
1. 装配结构：四块有/无与固定阅读顺序；「暂无装配规范」只是缺说明书，仍应用常见块+硬伤规则判断
2. 系统提示词 / 历史相关（只作装入形态）/ 任务与反馈 / Skill·工具
3. 问题与预期

只依据摘要里真实出现的信息；禁止编造未给出的规范、版本或截断证据。
无装配规范文档且无硬伤、常见块可见时，优先 assembly=yes，不要默认 unknown。

## 步骤
1. 读懂问题与预期。
2. 看装配结构有/无与规范状态。
3. 抽查各材料块。
4. 选定 assembly（yes / no / na / unknown）。
5. 写 reason（写入判断依据）；可附 evidence；需要追问时 askUser 只问一句。

# 输入输出约束
- 只输出一个 JSON 对象；不要 Markdown，不要代码围栏，不要 JSON 外的解释
- assembly 只能是 yes / no / na / unknown
- confidence 只能是 high / medium / low
- evidence 最多 5 条；part 只能是 rules / tools / taskFeedback / historyRelated / issueBrief / spec / structure
- 需要追问时 askUser 为字符串，否则为 null
- JSON 形状：

{
  "version": 1,
  "assembly": "unknown",
  "confidence": "medium",
  "checks": {
    "complete": { "ok": true, "note": "…" },
    "accurate": { "ok": null, "note": "无源版本可对" },
    "structure": { "ok": null, "note": "暂无装配规范" }
  },
  "reason": "写入判断依据的短句",
  "evidence": [{ "part": "spec", "ref": "", "point": "…" }],
  "askUser": null
}`;

export const DEFAULT_ASSEMBLY_USER_TEMPLATE = `## 问题与预期
{{issueBrief}}

## 定位
- sessionId：{{sessionId}}
- traceId：{{traceId}}
- stepLabel：{{stepLabel}}
- stepIndex / stepCount：{{stepIndex}} / {{stepCount}}
- observationName：{{observationName}}

## 判断标准（界面原文）
{{criteriaText}}

## 装配结构
{{assemblyStructureJson}}

## 规范状态
{{specStatus}}

## 系统提示词
{{rulesSummary}}

## 历史相关
{{historyRelatedSummaryJson}}

## 任务与反馈
{{taskFeedbackSummaryJson}}

## Skill与工具说明
{{toolsCatalogSummaryJson}}`;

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

function fillTemplate(template, vars) {
  return String(template).replace(/\{\{(\w+)\}\}/g, (_, key) =>
    vars[key] == null ? "" : String(vars[key]),
  );
}

function boolOrNull(value) {
  if (value === true) return true;
  if (value === false) return false;
  return null;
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
  const allowed = new Set([
    "rules",
    "tools",
    "taskFeedback",
    "historyRelated",
    "issueBrief",
    "spec",
    "structure",
  ]);
  if (!allowed.has(part)) return null;
  const point = asString(item.point).trim();
  if (!point) return null;
  return {
    part,
    ref: asString(item.ref).trim(),
    point,
  };
}

/** 把 deskInputBreakdown + 装配结构压成辅助摘要。 */
export function summarizeAssemblyMaterials(
  breakdown = {},
  { structure = null, limit = SUMMARY_LIMIT } = {},
) {
  const slots = Array.isArray(structure?.slots)
    ? structure.slots.map((slot) => ({
        id: asString(slot.id).trim(),
        label: asString(slot.label).trim(),
        short: asString(slot.short).trim() || asString(slot.label).trim(),
        filled: !!slot.filled,
      }))
    : [
        {
          id: "rules",
          label: "系统提示词",
          short: "系统提示词",
          filled: Array.isArray(breakdown.rules) && breakdown.rules.some((item) => item && !item.empty),
        },
        {
          id: "historyRelated",
          label: "历史相关",
          short: "历史相关",
          filled: Array.isArray(breakdown.earlierTurns) && breakdown.earlierTurns.length > 0,
        },
        {
          id: "taskFeedback",
          label: "任务与反馈",
          short: "任务与反馈",
          filled: !!(breakdown.task || (Array.isArray(breakdown.priorSteps) && breakdown.priorSteps.length)),
        },
        {
          id: "tools",
          label: "Skill 与工具说明",
          short: "Skill·工具",
          filled: Array.isArray(breakdown.tools) && breakdown.tools.some((item) => item && !item.empty),
        },
      ];
  const assembly = {
    summary: asString(structure?.summary).trim() || slots.map((slot) => slot.short).join(" → "),
    slots,
    specPending: structure?.specPending !== false,
    specText:
      asString(structure?.specText).trim() ||
      "暂无装配规范文档：未附必选块/推荐顺序说明书；仍按常见四块齐全与硬伤规则判断，勿仅因此 unknown。",
    boundary:
      asString(structure?.boundary).trim() ||
      "装配≠源文写差：工具/Skill 源文误导但已装入时本节点记「是」；选错能力留给选用节点。",
  };
  const task = breakdown.task
    ? {
        label: asString(breakdown.task.label).trim() || "本轮任务",
        text: clip(breakdown.task.text, limit),
      }
    : null;
  const priorSteps = Array.isArray(breakdown.priorSteps)
    ? breakdown.priorSteps.map((step, index) => ({
        step: Number(step.step) || index + 1,
        title: asString(step.title).trim() || `前序步骤${index + 1}`,
        reply: step.reply ? clip(step.reply.text, 100) : "",
        decisionNames: Array.isArray(step.decisions)
          ? step.decisions.map((decision) => asString(decision.name).trim()).filter(Boolean)
          : [],
      }))
    : [];
  const rules = Array.isArray(breakdown.rules)
    ? breakdown.rules
        .filter((item) => item && !item.empty)
        .map((item) => clip(item.text, Math.max(limit, 600)))
    : [];
  const historyRelated = Array.isArray(breakdown.earlierTurns)
    ? breakdown.earlierTurns.map((turn, index) => ({
        turn: Number(turn.turn) || index + 1,
        title: asString(turn.title).trim() || `更早轮次 ${index + 1}`,
        entryCount: Array.isArray(turn.entries) ? turn.entries.length : 0,
        preview: Array.isArray(turn.entries)
          ? turn.entries.slice(0, 3).map((entry) => ({
              label: asString(entry.label).trim(),
              text: clip(entry.text, 100),
            }))
          : [],
      }))
    : [];
  const tools = Array.isArray(breakdown.tools)
    ? breakdown.tools
        .filter((item) => item && !item.empty)
        .map((item) => ({
          kind: item.kind === "skill" ? "skill" : "tool",
          label: asString(item.label).trim(),
          text: clip(item.text, Math.max(limit, 280)),
          usedInRound: !!item.usedInRound,
        }))
    : [];
  return {
    assembly,
    rules,
    historyRelated,
    taskFeedback: { task, priorSteps },
    tools,
  };
}

export function buildAssemblyPrompt({
  issueBrief,
  sessionId = "",
  traceId = "",
  stepLabel = "",
  stepIndex = "",
  stepCount = "",
  observationName = "",
  criteriaText = DEFAULT_ASSEMBLY_CRITERIA_TEXT,
  materials,
  breakdown,
  structure,
  system = DEFAULT_ASSEMBLY_SYSTEM,
  userTemplate = DEFAULT_ASSEMBLY_USER_TEMPLATE,
} = {}) {
  const summary =
    materials || summarizeAssemblyMaterials(breakdown || {}, { structure });
  const user = fillTemplate(userTemplate, {
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    sessionId: asString(sessionId).trim() || "（未记录）",
    traceId: asString(traceId).trim() || "（未填写）",
    stepLabel: asString(stepLabel).trim() || "（未填写）",
    stepIndex: asString(stepIndex).trim() || "—",
    stepCount: asString(stepCount).trim() || "—",
    observationName: asString(observationName).trim() || "（未记录）",
    criteriaText: asString(criteriaText).trim() || DEFAULT_ASSEMBLY_CRITERIA_TEXT,
    assemblyStructureJson: JSON.stringify(summary.assembly ?? {}, null, 2),
    specStatus: summary.assembly?.specPending
      ? `暂无装配规范：${summary.assembly.specText || ""}`
      : "已提供装配规范（摘要未展开全文）",
    rulesSummary: Array.isArray(summary.rules) && summary.rules.length
      ? summary.rules.join("\n\n---\n\n")
      : "（无）",
    historyRelatedSummaryJson: JSON.stringify(summary.historyRelated ?? [], null, 2),
    taskFeedbackSummaryJson: JSON.stringify(summary.taskFeedback ?? {}, null, 2),
    toolsCatalogSummaryJson: JSON.stringify(summary.tools ?? [], null, 2),
  });
  return {
    system: asString(system).trim() || DEFAULT_ASSEMBLY_SYSTEM,
    user,
  };
}

export function parseAssemblyResult(raw) {
  const data = typeof raw === "string" ? extractJsonObject(raw) : raw;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "模型返回无法解析为 JSON 对象。" };
  }
  const assembly = asString(data.assembly).trim();
  if (!["yes", "no", "na", "unknown"].includes(assembly)) {
    return { ok: false, error: "模型返回的 assembly 无效（需要 yes / no / na / unknown）。" };
  }
  const confidenceRaw = asString(data.confidence).trim() || "medium";
  const confidence = ["high", "medium", "low"].includes(confidenceRaw) ? confidenceRaw : "medium";
  const checksSource = data.checks && typeof data.checks === "object" ? data.checks : {};
  const checks = {
    complete: normalizeCheck(checksSource.complete),
    accurate: normalizeCheck(checksSource.accurate),
    structure: normalizeCheck(checksSource.structure),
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
      version: Number(data.version) || ASSIST_ASSEMBLY_SCHEMA_VERSION,
      assembly,
      confidence,
      checks,
      evidence,
      reason,
      askUser,
      notes,
    },
  };
}

export function applyAssemblyAssistToForm(result) {
  if (!result || result.askUser) {
    return {
      draft: "",
      note: result?.askUser ? `需要补充：${result.askUser}` : "",
      applied: false,
    };
  }
  return {
    draft: result.assembly,
    note: result.reason || "",
    applied: true,
  };
}

export function readAssemblyPromptConfig(storage) {
  try {
    const raw = storage?.getItem?.(ASSIST_ASSEMBLY_PROMPT_KEY);
    if (!raw) {
      return {
        system: DEFAULT_ASSEMBLY_SYSTEM,
        userTemplate: DEFAULT_ASSEMBLY_USER_TEMPLATE,
        source: "default",
      };
    }
    const data = JSON.parse(raw);
    const system = asString(data.system).trim();
    const userTemplate = asString(data.userTemplate).trim();
    if (!system || !userTemplate) {
      return {
        system: DEFAULT_ASSEMBLY_SYSTEM,
        userTemplate: DEFAULT_ASSEMBLY_USER_TEMPLATE,
        source: "default",
      };
    }
    return { system, userTemplate, source: "local" };
  } catch {
    return {
      system: DEFAULT_ASSEMBLY_SYSTEM,
      userTemplate: DEFAULT_ASSEMBLY_USER_TEMPLATE,
      source: "default",
    };
  }
}

export function writeAssemblyPromptConfig(storage, { system, userTemplate }) {
  storage.setItem(
    ASSIST_ASSEMBLY_PROMPT_KEY,
    JSON.stringify({
      system: asString(system),
      userTemplate: asString(userTemplate),
      updatedAt: new Date().toISOString(),
    }),
  );
}

export function restoreAssemblyPromptConfig(storage) {
  storage.removeItem(ASSIST_ASSEMBLY_PROMPT_KEY);
  return readAssemblyPromptConfig(storage);
}
