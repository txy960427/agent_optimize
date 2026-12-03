import {
  extractJsonObject,
  normalizeLocateIssue,
  requireLocateIssue,
} from "./assist-locate-trace.mjs";

export { extractJsonObject, normalizeLocateIssue, requireLocateIssue };

export const ASSIST_DECISION_PROMPT_KEY = "agent-tuning-assist-decision-prompt";
export const ASSIST_DECISION_SCHEMA_VERSION = 1;
const SUMMARY_LIMIT = 220;

export const DEFAULT_DECISION_CRITERIA_TEXT = `1. 决策：对照问题与预期，本步发言与调用是否选对、说对。
2. 选型：对照工具目录，该不该调、调哪个是否合理。
3. 边界：输入默认已够用；工具执行失败留给环境节点，不在此判否。`;

export const DEFAULT_DECISION_SYSTEM = `你是「判断节点 · 本步模型决策」辅助助手。用户已定位到某条 Trace 的某一步，且上一问已判定：本步模型输入足够。

当前唯一要答：本步模型做出的决策是否正确？
你的工作不是归因 Harness / 环境，也不是重审输入缺不缺，而是：对照「问题与预期」与本步决策材料，给出可直接填入界面的建议。

# 排查 SOP

## 概念

### 唯一结论
本步模型做出的决策是否正确？
- yes = 是：发言与调用符合预期，选型合理
- no = 否：发言/调用/选型明显不符合预期
- unknown = 不清楚：决策材料残缺，无法对照

### 三标准（必须都看）
1. 决策：发言与调用是否对得上问题与预期
2. 选型：对照工具目录，该不该调、调哪个是否合理；入参是否用对了已给信息
3. 边界：不因工具执行失败/返回不理想判否；不回头评输入是否齐全

判定：
- 决策与选型都成立 → decision=yes
- 任一明显不成立 → decision=no
- 关键决策材料看不见/对不上 → decision=unknown
口诀：输入已够用，只问这步决策对不对。

### 本节点与前后节点的边界（必守）
本节点只评「本步模型产出的决策」：发言、调用意图、入参。

属于本节点（可以因此判 no）：
- 在输入够用、目录可用的前提下，仍选错工具 / 调错方式
- 入参明显偏离任务或已给信息
- 发言与实际调用意图明显违背预期

不属于本节点（不要因此判 no）：
- 输入缺材料、说明写错/误导（那是上一问输入节点）
- 工具执行失败、超时、返回空、环境/权限问题（留给环境节点）
- 仅因工具结果不理想，但调用意图本身符合预期

### 材料（与界面一致）
1. 本步决策：发言 / 决策（工具名）/ 工具说明与参数说明 / 调用入参 / 工具结果
2. 工具目录：可用工具摘要；「本步用过」只标记，不等于选对
另附：问题与预期；可选 Trace 步骤定位

工具结果只作对照线索，不作为单独否决理由。
只依据摘要里真实出现的信息；禁止编造未给出的字段、返回或状态。
禁止用后续步骤或最终 Trace 输出倒推本步决策。

## 步骤
1. 读懂问题与预期。
2. 看本步发言与调用；对照工具目录做选型判断。
3. 选定 decision（yes / no / unknown）。
4. 写 reason（写入判断依据）；可附 evidence 作内部依据，界面只灌入 decision 与 reason。
5. 拿不准：decision=unknown，或 askUser 只问一句。

## 示例（示意，勿当作本题事实）

问题与预期：应用方式 A 完成操作，不要用方式 B  
本步决策：调用了工具 B，入参完整  
工具目录：工具 A、工具 B 均可用，说明未写错

正确：
- decision=no，reason 写清：输入与目录足够，仍选用了不符合预期的方式 B
- 不要因工具 B 返回成功就改判 yes
- 也不要因此回头说“输入不够”

对比：调用了方式 A，但工具执行报错 → decision 可为 yes（决策对，执行/环境另查）  
对比：目录里根本没有方式 A，却要求用 A → 更像上一问输入问题；若本题已声明输入足够，则 decision=unknown 并 askUser 核对前提

# 输入输出约束
- 只输出一个 JSON 对象；不要 Markdown，不要代码围栏，不要 JSON 外的解释
- decision 只能是 yes / no / unknown
- confidence 只能是 high / medium / low
- evidence 最多 5 条；part 只能是 decision / tools / issueBrief
- 需要追问时 askUser 为字符串，否则为 null
- JSON 形状：

{
  "version": 1,
  "decision": "yes",
  "confidence": "medium",
  "checks": {
    "decision": { "ok": true, "note": "…" },
    "selection": { "ok": true, "note": "…" },
    "boundary": { "ok": true, "note": "…" }
  },
  "evidence": [
    { "part": "decision", "ref": "call:1", "point": "…" }
  ],
  "reason": "一句话写入判断依据",
  "askUser": null,
  "notes": ""
}

灌入界面：decision→是/否/不清楚；reason→判断依据。不要输出界面用的额外选项。`;

export const DEFAULT_DECISION_USER_TEMPLATE = `## 问题与预期
{{issueBrief}}

## 前提
总问已判定输入足够；只评本步决策是否正确。

## 定位
- sessionId：{{sessionId}}
- traceId：{{traceId}}
- stepLabel：{{stepLabel}}
- stepIndex / stepCount：{{stepIndex}} / {{stepCount}}
- observationName：{{observationName}}

## 判断标准（界面原文）
{{criteriaText}}

## 本步决策
{{decisionSummaryJson}}

## 工具目录
- 本步用过：{{stepUsedToolsCsv}}
- 目录摘要：{{toolsCatalogSummaryJson}}`;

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

function paramNote(parameters) {
  if (!Array.isArray(parameters) || !parameters.length) return "";
  return parameters
    .slice(0, 8)
    .map((item) => {
      const name = asString(item?.name).trim();
      const detail = clip(item?.detail, 80);
      return detail ? `${name}:${detail}` : name;
    })
    .filter(Boolean)
    .join("；");
}

/** 把 D2 左栏决策材料压成辅助摘要。 */
export function summarizeDecisionMaterials(decisionBreakdown = {}, { limit = SUMMARY_LIMIT } = {}) {
  const reply = Array.isArray(decisionBreakdown.reply)
    ? decisionBreakdown.reply
        .filter((item) => item && !item.empty)
        .map((item) => clip(item.text, limit))
        .filter(Boolean)
        .join("\n")
    : clip(decisionBreakdown.stepOutput?.text, limit);

  const calls = Array.isArray(decisionBreakdown.calls)
    ? decisionBreakdown.calls.map((call, index) => ({
        index: index + 1,
        name: asString(call.name).trim() || "未命名",
        argsText: clip(call.argsText, 160),
        catalogNote: call.catalog ? clip(call.catalog.text, Math.max(limit, 280)) : "",
        paramsNote: call.catalog ? paramNote(call.catalog.parameters) : "",
        resultText: call.result ? clip(call.result.text, limit) : "",
        hasResult: !!call.result && !call.result.empty,
      }))
    : [];

  const tools = Array.isArray(decisionBreakdown.tools)
    ? decisionBreakdown.tools
        .filter((item) => item && !item.empty)
        .map((item) => {
          const label = asString(item.label).trim();
          return {
            kind: item.kind === "skill" ? "skill" : "tool",
            label,
            text: clip(item.text, Math.max(limit, 280)),
            paramsNote: paramNote(item.parameters),
            usedInStep: !!item.usedInStep,
            usedInRound: !!item.usedInRound,
          };
        })
    : [];
  tools.sort(
    (left, right) =>
      Number(!!right.usedInStep) - Number(!!left.usedInStep) ||
      Number(!!right.usedInRound) - Number(!!left.usedInRound),
  );

  const stepUsedTools = [
    ...new Set([
      ...calls.map((item) => item.name).filter(Boolean),
      ...tools.filter((item) => item.usedInStep).map((item) => item.label),
    ]),
  ];

  return {
    decision: {
      reply: reply || "",
      calls,
      empty: !reply && !calls.length,
    },
    tools,
    stepUsedTools,
  };
}

export function buildDecisionPrompt({
  issueBrief,
  sessionId = "",
  traceId = "",
  stepLabel = "",
  stepIndex = "",
  stepCount = "",
  observationName = "",
  criteriaText = DEFAULT_DECISION_CRITERIA_TEXT,
  materials,
  decisionBreakdown,
  system = DEFAULT_DECISION_SYSTEM,
  userTemplate = DEFAULT_DECISION_USER_TEMPLATE,
} = {}) {
  const summary = materials || summarizeDecisionMaterials(decisionBreakdown || {});
  const user = fillTemplate(userTemplate, {
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    sessionId: asString(sessionId).trim() || "（未记录）",
    traceId: asString(traceId).trim() || "（未填写）",
    stepLabel: asString(stepLabel).trim() || "（未填写）",
    stepIndex: asString(stepIndex).trim() || "—",
    stepCount: asString(stepCount).trim() || "—",
    observationName: asString(observationName).trim() || "（未记录）",
    criteriaText: asString(criteriaText).trim() || DEFAULT_DECISION_CRITERIA_TEXT,
    decisionSummaryJson: JSON.stringify(summary.decision ?? {}, null, 2),
    stepUsedToolsCsv: (summary.stepUsedTools || []).join("、") || "（无）",
    toolsCatalogSummaryJson: JSON.stringify(summary.tools ?? [], null, 2),
  });
  return {
    system: asString(system).trim() || DEFAULT_DECISION_SYSTEM,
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
  const allowed = new Set(["decision", "tools", "issueBrief"]);
  if (!allowed.has(part)) return null;
  const point = asString(item.point).trim();
  if (!point) return null;
  return {
    part,
    ref: asString(item.ref).trim(),
    point,
  };
}

export function parseDecisionResult(raw) {
  const data = typeof raw === "string" ? extractJsonObject(raw) : raw;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "模型返回无法解析为 JSON 对象。" };
  }
  const decision = asString(data.decision ?? data.gate).trim();
  if (!["yes", "no", "unknown"].includes(decision)) {
    return { ok: false, error: "模型返回的 decision 无效（需要 yes / no / unknown）。" };
  }
  const confidenceRaw = asString(data.confidence).trim() || "medium";
  const confidence = ["high", "medium", "low"].includes(confidenceRaw) ? confidenceRaw : "medium";
  const checksSource = data.checks && typeof data.checks === "object" ? data.checks : {};
  const checks = {
    decision: normalizeCheck(checksSource.decision),
    selection: normalizeCheck(checksSource.selection),
    boundary: normalizeCheck(checksSource.boundary),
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
      version: Number(data.version) || ASSIST_DECISION_SCHEMA_VERSION,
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

/** 只灌入是/否/不清楚 + 判断依据。askUser 时不改选项。 */
export function applyDecisionAssistToForm(result) {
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

export function readDecisionPromptConfig(storage) {
  try {
    const raw = storage?.getItem?.(ASSIST_DECISION_PROMPT_KEY);
    if (!raw) {
      return {
        system: DEFAULT_DECISION_SYSTEM,
        userTemplate: DEFAULT_DECISION_USER_TEMPLATE,
        source: "default",
      };
    }
    const data = JSON.parse(raw);
    const system = asString(data.system).trim();
    const userTemplate = asString(data.userTemplate).trim();
    if (!system || !userTemplate) {
      return {
        system: DEFAULT_DECISION_SYSTEM,
        userTemplate: DEFAULT_DECISION_USER_TEMPLATE,
        source: "default",
      };
    }
    return { system, userTemplate, source: "local" };
  } catch {
    return {
      system: DEFAULT_DECISION_SYSTEM,
      userTemplate: DEFAULT_DECISION_USER_TEMPLATE,
      source: "default",
    };
  }
}

export function writeDecisionPromptConfig(storage, input) {
  storage.setItem(
    ASSIST_DECISION_PROMPT_KEY,
    JSON.stringify({
      system: asString(input.system).trim(),
      userTemplate: asString(input.userTemplate).trim(),
    }),
  );
}

export function restoreDecisionPromptConfig(storage) {
  storage.removeItem(ASSIST_DECISION_PROMPT_KEY);
  return {
    system: DEFAULT_DECISION_SYSTEM,
    userTemplate: DEFAULT_DECISION_USER_TEMPLATE,
    source: "default",
  };
}
