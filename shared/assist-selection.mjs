import {
  extractJsonObject,
  normalizeLocateIssue,
  requireLocateIssue,
} from "./assist-locate-trace.mjs";

export { extractJsonObject, normalizeLocateIssue, requireLocateIssue };

export const ASSIST_SELECTION_PROMPT_KEY = "agent-tuning-assist-selection-prompt";
export const ASSIST_SELECTION_SCHEMA_VERSION = 1;
const SUMMARY_LIMIT = 220;

export const DEFAULT_SELECTION_CRITERIA_TEXT = `1. 意图：本步实际选用的 Skill/工具及顺序，是否对准问题与预期。
2. 目录：对照工具目录，该调的是否在目录中、不该调的是否被误选。
3. 边界：不因工具执行失败判否；不回头评输入缺不缺、装配对不对。`;

export const DEFAULT_SELECTION_SYSTEM = `你是「判断节点 · 能力选用及顺序」辅助助手。用户已定位到某条 Trace 的某一步，正在回答：能力选用及顺序是否合理？

你的工作不是归因模型/环境，也不是复审 Prompt 装配或工具执行结果，而是：对照「问题与预期」与本步选用材料，给出可直接填入界面的建议。

# 排查 SOP

## 概念

### 唯一结论
能力选用及顺序是否合理？
- yes = 是：选用与顺序符合问题与预期，且与可用目录自洽
- no = 否：选错能力、漏选必要能力、或顺序明显不合理
- unknown = 不清楚：本步选用材料或目录残缺，无法对照
- na = 不适用：本步本来就不需要选用能力（极少；仅当任务明确无需调用）

### 判定口径
1. 意图：本步实际选用的 Skill/工具及顺序，是否对准问题与预期
2. 目录：对照「工具目录」，该调的是否在目录中、不该调的是否被误选
3. 边界：不因工具执行失败/返回不理想判否；不回头评输入缺不缺、装配对不对

口诀：只问选得对不对、顺序合不合理；执行成败另算。

### 本节点与前后边界（必守）
属于本节点（可因此判 no）：
- 在目录可用的前提下，仍选错工具/Skill，或顺序明显违背任务
- 该调的能力未调、不该调的却调了
- 否时必须区分 selectionFault：
  - skill：Skill 约束/适用条件导致的选用问题
  - tool：直连工具源内容/目录描述导致的选用问题
  （未见 Skill 说明时默认偏 tool）

不属于本节点（不要因此判 no）：
- 输入缺材料、说明未装入、装配顺序问题（留给 H1/H2）
- 工具执行失败、超时、返回空、权限/环境（留给 H4/E1）
- 仅因最终业务结果不理想，但选用意图本身符合预期

### 材料（与界面 Tab 同名）
1. 本步选用：场景标记 + 按顺序的选用列表（名称 / 短说明 / 入参摘要）
2. 工具目录：可用 Skill/工具；「本步用过」只标记，不等于选对
另附：问题与预期；可选 Trace 步骤定位

只依据摘要里真实出现的信息；禁止编造未给出的调用或目录项。
禁止用后续步骤或最终 Trace 输出倒推本步选用。

## 步骤
1. 读懂问题与预期。
2. 看本步选用顺序；对照工具目录。
3. 选定 decision（yes / no / unknown / na）。
4. 若 decision=no：必须给 selectionFault = skill | tool。
5. 写 reason（写入判断依据）；evidence 最多 5 条，part 只能是 selection / tools / issueBrief。
6. 拿不准：decision=unknown，或 askUser 只问一句。

## 示例（示意，勿当作本题事实）

问题与预期：应用能力 A 完成操作，不要用能力 B  
本步选用顺序：1) 工具_X 2) 工具_B  
工具目录：A、B、X 均可用；未见强制「必须用 B」的 Skill

正确：
- decision=no，selectionFault=tool，reason 写清：目录可用却选了不符合预期的能力 B
- 不要因中间查询成功就改判 yes
- 也不要因此回头说「输入不够」

对比：本步无调用且任务明确只需口头确认 → decision 可为 na  
对比：调用正确但工具返回报错 → decision 可为 yes（选用对，执行另查）

# 输出约束
- 只输出一个 JSON 对象；不要 Markdown，不要代码围栏，不要 JSON 外的解释
- decision 只能是 yes / no / unknown / na
- selectionFault：decision=no 时必填 skill|tool，否则为 null
- confidence 只能是 high / medium / low
- evidence 最多 5 条；part 只能是 selection / tools / issueBrief
- 需要追问时 askUser 为字符串，否则为 null
- JSON 形状：

{
  "version": 1,
  "decision": "no",
  "selectionFault": "tool",
  "confidence": "medium",
  "checks": {
    "intent": { "ok": false, "note": "…" },
    "catalog": { "ok": true, "note": "…" },
    "boundary": { "ok": true, "note": "…" }
  },
  "evidence": [
    { "part": "selection", "ref": "call:1", "point": "…" }
  ],
  "reason": "一句话写入判断依据",
  "askUser": null,
  "notes": ""
}

灌入界面：decision→是/否/不适用/不清楚；reason→判断依据；selectionFault→否时的 Skill/直连工具二分。`;

export const DEFAULT_SELECTION_USER_TEMPLATE = `## 问题与预期
{{issueBrief}}

## 定位
- sessionId：{{sessionId}}
- traceId：{{traceId}}
- stepLabel：{{stepLabel}}
- stepIndex / stepCount：{{stepIndex}} / {{stepCount}}
- observationName：{{observationName}}

## 判断标准（界面原文）
{{criteriaText}}

## 本步选用
- 场景：{{sceneText}}
- 选用顺序：{{selectionOrderCsv}}
- 摘要：{{selectionSummaryJson}}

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

/** 把 H3 左栏「本步选用 / 工具目录」压成辅助摘要。 */
export function summarizeSelectionMaterials(selectionBreakdown = {}, { limit = SUMMARY_LIMIT } = {}) {
  const scene = clip(selectionBreakdown.scene, Math.max(limit, 160));
  const calls = Array.isArray(selectionBreakdown.calls)
    ? selectionBreakdown.calls.map((call, index) => ({
        index: index + 1,
        name: asString(call.name).trim() || "未命名",
        argsText: clip(call.argsText, 160),
      }))
    : [];
  const tools = Array.isArray(selectionBreakdown.tools)
    ? selectionBreakdown.tools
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
    selection: {
      scene: scene || "",
      hasSkill: !!selectionBreakdown.hasSkill,
      calls,
      empty: !calls.length,
    },
    tools,
    stepUsedTools,
  };
}

export function buildSelectionPrompt({
  issueBrief,
  sessionId = "",
  traceId = "",
  stepLabel = "",
  stepIndex = "",
  stepCount = "",
  observationName = "",
  criteriaText = DEFAULT_SELECTION_CRITERIA_TEXT,
  materials,
  selectionBreakdown,
  system = DEFAULT_SELECTION_SYSTEM,
  userTemplate = DEFAULT_SELECTION_USER_TEMPLATE,
} = {}) {
  const summary = materials || summarizeSelectionMaterials(selectionBreakdown || {});
  const user = fillTemplate(userTemplate, {
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    sessionId: asString(sessionId).trim() || "（未记录）",
    traceId: asString(traceId).trim() || "（未填写）",
    stepLabel: asString(stepLabel).trim() || "（未填写）",
    stepIndex: asString(stepIndex).trim() || "—",
    stepCount: asString(stepCount).trim() || "—",
    observationName: asString(observationName).trim() || "（未记录）",
    criteriaText: asString(criteriaText).trim() || DEFAULT_SELECTION_CRITERIA_TEXT,
    sceneText: summary.selection?.scene || "（未标记）",
    selectionOrderCsv:
      (summary.selection?.calls || [])
        .map((item) => `${item.index}) ${item.name}`)
        .join(" → ") || "（无调用）",
    selectionSummaryJson: JSON.stringify(summary.selection ?? {}, null, 2),
    stepUsedToolsCsv: (summary.stepUsedTools || []).join("、") || "（无）",
    toolsCatalogSummaryJson: JSON.stringify(summary.tools ?? [], null, 2),
  });
  return {
    system: asString(system).trim() || DEFAULT_SELECTION_SYSTEM,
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
  const allowed = new Set(["selection", "tools", "issueBrief"]);
  if (!allowed.has(part)) return null;
  const point = asString(item.point).trim();
  if (!point) return null;
  return {
    part,
    ref: asString(item.ref).trim(),
    point,
  };
}

export function parseSelectionResult(raw) {
  const data = typeof raw === "string" ? extractJsonObject(raw) : raw;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "模型返回无法解析为 JSON 对象。" };
  }
  const decision = asString(data.decision ?? data.gate).trim();
  if (!["yes", "no", "unknown", "na"].includes(decision)) {
    return { ok: false, error: "模型返回的 decision 无效（需要 yes / no / unknown / na）。" };
  }
  let selectionFault = null;
  const faultRaw = asString(data.selectionFault ?? data.fault).trim();
  if (decision === "no") {
    if (faultRaw !== "skill" && faultRaw !== "tool") {
      return {
        ok: false,
        error: "decision=no 时必须给出 selectionFault（skill 或 tool）。",
      };
    }
    selectionFault = faultRaw;
  }
  const confidenceRaw = asString(data.confidence).trim() || "medium";
  const confidence = ["high", "medium", "low"].includes(confidenceRaw) ? confidenceRaw : "medium";
  const checksSource = data.checks && typeof data.checks === "object" ? data.checks : {};
  const checks = {
    intent: normalizeCheck(checksSource.intent),
    catalog: normalizeCheck(checksSource.catalog),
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
      version: Number(data.version) || ASSIST_SELECTION_SCHEMA_VERSION,
      decision,
      selectionFault,
      confidence,
      checks,
      evidence,
      reason,
      askUser,
      notes,
    },
  };
}

/** 灌入是/否/不适用/不清楚 + 依据；否时附带 selectionFault。 */
export function applySelectionAssistToForm(result) {
  if (!result || result.askUser) {
    return {
      draft: "",
      note: result?.askUser ? `需要补充：${result.askUser}` : "",
      selectionFault: "",
      applied: false,
    };
  }
  return {
    draft: result.decision,
    note: result.reason || "",
    selectionFault: result.decision === "no" ? result.selectionFault || "" : "",
    applied: true,
  };
}

export function readSelectionPromptConfig(storage) {
  try {
    const raw = storage?.getItem?.(ASSIST_SELECTION_PROMPT_KEY);
    if (!raw) {
      return {
        system: DEFAULT_SELECTION_SYSTEM,
        userTemplate: DEFAULT_SELECTION_USER_TEMPLATE,
        source: "default",
      };
    }
    const data = JSON.parse(raw);
    const system = asString(data.system).trim();
    const userTemplate = asString(data.userTemplate).trim();
    if (!system || !userTemplate) {
      return {
        system: DEFAULT_SELECTION_SYSTEM,
        userTemplate: DEFAULT_SELECTION_USER_TEMPLATE,
        source: "default",
      };
    }
    return { system, userTemplate, source: "local" };
  } catch {
    return {
      system: DEFAULT_SELECTION_SYSTEM,
      userTemplate: DEFAULT_SELECTION_USER_TEMPLATE,
      source: "default",
    };
  }
}

export function writeSelectionPromptConfig(storage, input) {
  storage.setItem(
    ASSIST_SELECTION_PROMPT_KEY,
    JSON.stringify({
      system: asString(input.system).trim(),
      userTemplate: asString(input.userTemplate).trim(),
    }),
  );
}

export function restoreSelectionPromptConfig(storage) {
  storage.removeItem(ASSIST_SELECTION_PROMPT_KEY);
  return {
    system: DEFAULT_SELECTION_SYSTEM,
    userTemplate: DEFAULT_SELECTION_USER_TEMPLATE,
    source: "default",
  };
}
