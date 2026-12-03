import {
  extractJsonObject,
  normalizeLocateIssue,
  requireLocateIssue,
} from "./assist-locate-trace.mjs";

export { extractJsonObject, normalizeLocateIssue, requireLocateIssue };

export const ASSIST_GATE_PROMPT_KEY = "agent-tuning-assist-gate-prompt";
export const ASSIST_GATE_SCHEMA_VERSION = 1;
const SUMMARY_LIMIT = 220;

export const DEFAULT_GATE_CRITERIA_TEXT = `1. 齐全：该有的任务、规则、历史相关信息、Skill/工具说明、反馈，是否已进入本步输入。
2. 精准：已出现内容是否正确、相关，有无失效、冗余或干扰。
3. 一致：各块之间、以及与问题与预期是否衔接，是否使用当前有效信息。工具/Skill 说明若明显误导预期，应选「否」。`;

export const DEFAULT_GATE_SYSTEM = `你是「判断节点 · 本步模型输入」辅助助手。用户已定位到某条 Trace 的某一步，正在回答唯一总问：本步模型输入是否齐全、精准、一致？

你的工作不是做最终对象归因（Harness / 模型 / 环境），也不是评价本步模型输出好不好，而是：对照「问题与预期」与本步已整理的输入材料，给出一个可直接填入界面的总问建议。

# 排查 SOP

## 概念

### 总问（唯一结论）
本步模型输入是否齐全、精准、一致？
- yes = 是：三个标准都成立，输入足以支撑完成本步任务
- no = 否：至少一个标准明显不成立
- unknown = 不清楚（证据不足）：关键材料缺失到无法对照，或摘要不足以判断

### 三标准（必须都看）
1. 齐全：该有的任务、规则、历史相关、Skill/工具说明、前序反馈是否已进本步输入
2. 精准：已出现内容是否正确、相关；有无失效、冗余、干扰、张冠李戴
3. 一致：各材料之间是否打架；是否与「问题与预期」衔接；是否使用当前有效信息；工具/Skill 说明是否明显误导预期

判定：
- 三个都成立 → gate=yes
- 任一明显不成立 → gate=no
- 关键块看不见/对不上 → gate=unknown
口诀：先问缺不缺，再问对不对、打不打架。

### 本节点与后续节点的边界（必守）
本节点只评「装进本步模型的输入材料」，不评本步将要怎么决策，也不评工具执行对不对。

属于本节点（可以因此判 no）：
- 缺任务 / 缺关键规则 / 缺必要历史或状态 / 缺相关 Skill·工具说明 / 缺应有的前序反馈
- 输入里的事实写错、过期、张冠李戴
- Tab 与 Tab 矛盾，或材料与「问题与预期」在「输入所陈述的事实/约束」上矛盾
- 工具/Skill 说明误导预期：能力边界写反、适用条件写错，或正文里引用的工具/参数名与目录真实名称不一致（错拼、错连字符、张冠李戴）

不属于本节点（不要因此判 no；留给后续工具/执行等节点）：
- 仅「选错工具 / 入参不对 / 调用方式不符合预期」，且相关说明本身正确、未误导
- 工具执行失败、返回空、解析错
- 模型输出话术与实际不符
若说明本身正确，仅模型没用对，输入仍可能是 yes；若说明写错标识或边界，属输入材料问题 → 倾向 no。

### 本步决策（对照材料，不是主评对象）
任务与反馈里会附带「本步决策」：本步模型实际调用的工具、入参，以及本步工具返回。
用途：对照 tools/rules，检查说明是否把名称、边界写错或写反，从而误导本步决策。
不要仅因「本步选了不符合预期的工具」就判 gate=no；先核对说明是否正确。说明正确而选用仍错 → 输入可为 yes。

### 材料分区（与界面四 Tab 同名）
1. 任务与反馈（taskFeedback）：本轮任务 + 本步决策（对照）+ 前序步骤（发言 / 决策 / 调用入参 / 工具结果）
2. 系统提示词（rules）
3. 历史相关（historyRelated）：更早轮次
4. Skill与工具说明（tools）：目录；「本步用过 / 本轮用过」仅标记，不等于已经正确调用

另附（不是第五 Tab）：
- 问题与预期（issueBrief）
- Trace 任务背景：本 Trace 请求/回复摘要、当前步骤位置；可选同 Session 邻步
- 判断标准原文

Trace 背景只用于理解「本步在整段任务中的角色」；禁止用 Trace 最终输出或后续步骤结果倒推本步输入是否合格。
只依据输入摘要里真实出现的信息；禁止编造未给出的字段、工具返回或状态。

## 步骤

1. 读懂问题与预期、定位与 Trace 任务背景。
2. 按四 Tab 摘要核对齐全 → 精准 → 一致；用本步决策对照工具/规则说明是否自洽。
3. 选定 gate（yes / no / unknown）。
4. 写 reason（写入判断依据框）；可附 evidence（part/ref/point）作内部依据，界面只灌入 gate 与 reason。
5. 拿不准：gate=unknown，或 askUser 只问一句。

## 示例（示意，勿当作本题事实）

问题与预期：应用方式 A 完成操作，不要用方式 B  
本步决策：调用了工具 B  
Skill与工具说明：工具 B 的描述里写「否则使用工具 A'」，但目录真实工具名是 A（A' 为错名/错拼）

正确：
- gate=no，reason 写清：说明引用了错误的工具标识，输入材料误导
- 不要只归因「模型选错工具」而忽略说明错误；也不要在说明正确时仅因选错就判 no

对比：说明正确指向工具 A、模型仍调用 B → 输入可为 yes，错在后续决策/选用节点  
对比：目录中根本没有能满足预期的工具 → gate=no，reason 写清缺了什么

# 输入输出约束

- 只输出一个 JSON 对象；不要 Markdown，不要代码围栏，不要 JSON 外的解释
- gate 只能是 yes / no / unknown
- confidence 只能是 high / medium / low
- evidence 最多 5 条；part 只能是 taskFeedback / rules / historyRelated / tools / issueBrief
- 需要追问时 askUser 为字符串，否则为 null
- JSON 形状：

{
  "version": 1,
  "gate": "yes",
  "confidence": "medium",
  "checks": {
    "complete": { "ok": true, "note": "…" },
    "precise": { "ok": true, "note": "…" },
    "consistent": { "ok": true, "note": "…" }
  },
  "evidence": [
    { "part": "taskFeedback", "ref": "prior:1/result", "point": "…" }
  ],
  "reason": "一句话写入判断依据",
  "askUser": null,
  "notes": ""
}

灌入界面：gate→是/否/不清楚；reason→判断依据。不要输出界面用的额外选项。`;

export const DEFAULT_GATE_USER_TEMPLATE = `## 问题与预期
{{issueBrief}}

## 定位与 Trace 任务背景
- sessionId：{{sessionId}}
- traceId：{{traceId}}
- stepLabel：{{stepLabel}}
- stepIndex / stepCount：{{stepIndex}} / {{stepCount}}
- observationName：{{observationName}}
- traceRequestPreview：{{traceRequestPreview}}
- traceOutputPreview：{{traceOutputPreview}}
- sessionNeighbors：{{sessionNeighborsSummary}}

## 判断标准（界面原文）
{{criteriaText}}

## 任务与反馈
{{taskFeedbackSummaryJson}}

## 系统提示词
{{rulesSummary}}

## 历史相关
{{historyRelatedSummaryJson}}

## Skill与工具说明
- 本步用过：{{stepUsedToolsCsv}}
- 本轮前序用过：{{usedToolsCsv}}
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

/** 把 deskInputBreakdown + 本步决策压成辅助摘要（前端组包 / 测试共用）。 */
export function summarizeGateMaterials(
  breakdown = {},
  { stepOutput = null, stepResults = [], limit = SUMMARY_LIMIT } = {},
) {
  const task = breakdown.task
    ? {
        label: asString(breakdown.task.label).trim() || "本轮任务",
        text: clip(breakdown.task.text, limit),
      }
    : null;
  const currentDecisions = Array.isArray(stepOutput?.decisions)
    ? stepOutput.decisions.map((decision) => ({
        name: asString(decision.name).trim(),
        argsText: clip(decision.argsText, 120),
      }))
    : [];
  const currentResults = Array.isArray(stepResults)
    ? stepResults.map((item) => ({
        name: asString(item.name).trim() || "未命名",
        text: clip(item.text, limit),
      }))
    : [];
  const currentStep = {
    reply: clip(stepOutput?.text, limit),
    decisions: currentDecisions,
    results: currentResults,
    empty: !clip(stepOutput?.text, limit) && !currentDecisions.length && !currentResults.length,
  };
  const priorSteps = Array.isArray(breakdown.priorSteps)
    ? breakdown.priorSteps.map((step, index) => ({
        step: Number(step.step) || index + 1,
        title: asString(step.title).trim() || `前序步骤${index + 1}`,
        agentName: asString(step.agentName).trim(),
        reply: step.reply ? clip(step.reply.text, limit) : "",
        decisions: Array.isArray(step.decisions)
          ? step.decisions.map((decision) => ({
              name: asString(decision.name).trim(),
              argsText: clip(decision.argsText, 120),
            }))
          : [],
        results: Array.isArray(step.results)
          ? step.results.map((item) => ({
              label: asString(item.label).trim(),
              text: clip(item.text, limit),
            }))
          : [],
      }))
    : [];
  const rules = Array.isArray(breakdown.rules)
    ? breakdown.rules
        .filter((item) => item && !item.empty)
        .map((item) => clip(item.text, Math.max(limit, 600)))
    : [];
  const earlierTurns = Array.isArray(breakdown.earlierTurns)
    ? breakdown.earlierTurns.map((turn, index) => ({
        turn: Number(turn.turn) || index + 1,
        title: asString(turn.title).trim() || `更早轮次 ${index + 1}`,
        entryCount: Array.isArray(turn.entries) ? turn.entries.length : 0,
        preview: Array.isArray(turn.entries)
          ? turn.entries.slice(0, 4).map((entry) => ({
              label: asString(entry.label).trim(),
              text: clip(entry.text, 100),
            }))
          : [],
      }))
    : [];
  const stepUsedNames = new Set(currentDecisions.map((item) => item.name).filter(Boolean));
  const tools = Array.isArray(breakdown.tools)
    ? breakdown.tools
        .filter((item) => item && !item.empty)
        .map((item) => {
          const label = asString(item.label).trim();
          return {
            kind: item.kind === "skill" ? "skill" : "tool",
            label,
            text: clip(item.text, Math.max(limit, 280)),
            usedInRound: !!item.usedInRound,
            usedInStep: stepUsedNames.has(label),
          };
        })
    : [];
  tools.sort(
    (left, right) =>
      Number(!!right.usedInStep) - Number(!!left.usedInStep) ||
      Number(!!right.usedInRound) - Number(!!left.usedInRound),
  );
  const usedTools = tools.filter((item) => item.usedInRound).map((item) => item.label);
  const stepUsedTools = tools.filter((item) => item.usedInStep).map((item) => item.label);
  return {
    taskFeedback: { task, currentStep, priorSteps },
    rules,
    historyRelated: earlierTurns,
    tools,
    usedTools,
    stepUsedTools,
  };
}

export function buildGatePrompt({
  issueBrief,
  sessionId = "",
  traceId = "",
  stepLabel = "",
  stepIndex = "",
  stepCount = "",
  observationName = "",
  traceRequestPreview = "",
  traceOutputPreview = "",
  sessionNeighborsSummary = "",
  criteriaText = DEFAULT_GATE_CRITERIA_TEXT,
  materials,
  breakdown,
  stepOutput,
  stepResults,
  system = DEFAULT_GATE_SYSTEM,
  userTemplate = DEFAULT_GATE_USER_TEMPLATE,
} = {}) {
  const summary =
    materials ||
    summarizeGateMaterials(breakdown || {}, { stepOutput, stepResults });
  const user = fillTemplate(userTemplate, {
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    sessionId: asString(sessionId).trim() || "（未记录）",
    traceId: asString(traceId).trim() || "（未填写）",
    stepLabel: asString(stepLabel).trim() || "（未填写）",
    stepIndex: asString(stepIndex).trim() || "—",
    stepCount: asString(stepCount).trim() || "—",
    observationName: asString(observationName).trim() || "（未记录）",
    traceRequestPreview: clip(traceRequestPreview, 180) || "（无）",
    traceOutputPreview: clip(traceOutputPreview, 180) || "（无）",
    sessionNeighborsSummary: clip(sessionNeighborsSummary, 240) || "（无）",
    criteriaText: asString(criteriaText).trim() || DEFAULT_GATE_CRITERIA_TEXT,
    taskFeedbackSummaryJson: JSON.stringify(summary.taskFeedback ?? {}, null, 2),
    rulesSummary: Array.isArray(summary.rules) && summary.rules.length
      ? summary.rules.join("\n\n---\n\n")
      : "（无）",
    historyRelatedSummaryJson: JSON.stringify(summary.historyRelated ?? [], null, 2),
    usedToolsCsv: (summary.usedTools || []).join("、") || "（无）",
    stepUsedToolsCsv: (summary.stepUsedTools || []).join("、") || "（无）",
    toolsCatalogSummaryJson: JSON.stringify(summary.tools ?? [], null, 2),
  });
  return {
    system: asString(system).trim() || DEFAULT_GATE_SYSTEM,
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
  const allowed = new Set(["taskFeedback", "rules", "historyRelated", "tools", "issueBrief"]);
  if (!allowed.has(part)) return null;
  const point = asString(item.point).trim();
  if (!point) return null;
  return {
    part,
    ref: asString(item.ref).trim(),
    point,
  };
}

export function parseGateResult(raw) {
  const data = typeof raw === "string" ? extractJsonObject(raw) : raw;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "模型返回无法解析为 JSON 对象。" };
  }
  const gate = asString(data.gate).trim();
  if (!["yes", "no", "unknown"].includes(gate)) {
    return { ok: false, error: "模型返回的 gate 无效（需要 yes / no / unknown）。" };
  }
  // hint 为兼容旧输出，界面不再使用；非法值忽略而非判失败
  let hint = data.hint == null || data.hint === "" ? null : asString(data.hint).trim();
  if (gate !== "no" || !hint || !["missing", "incorrect"].includes(hint)) {
    hint = null;
  }
  const confidenceRaw = asString(data.confidence).trim() || "medium";
  const confidence = ["high", "medium", "low"].includes(confidenceRaw) ? confidenceRaw : "medium";
  const checksSource = data.checks && typeof data.checks === "object" ? data.checks : {};
  const checks = {
    complete: normalizeCheck(checksSource.complete),
    precise: normalizeCheck(checksSource.precise),
    consistent: normalizeCheck(checksSource.consistent),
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
      version: Number(data.version) || ASSIST_GATE_SCHEMA_VERSION,
      gate,
      hint,
      confidence,
      checks,
      evidence,
      reason,
      askUser,
      notes,
    },
  };
}

/** 把解析结果映射成界面可灌入的字段。askUser 时不自动填总问。只灌入 gate + reason。 */
export function applyGateAssistToForm(result) {
  if (!result || result.askUser) {
    return {
      gateDraft: "",
      gateNote: result?.askUser ? `需要补充：${result.askUser}` : "",
      applied: false,
    };
  }
  return {
    gateDraft: result.gate,
    gateNote: result.reason || "",
    applied: true,
  };
}

export function readGatePromptConfig(storage) {
  try {
    const raw = storage?.getItem?.(ASSIST_GATE_PROMPT_KEY);
    if (!raw) {
      return {
        system: DEFAULT_GATE_SYSTEM,
        userTemplate: DEFAULT_GATE_USER_TEMPLATE,
        source: "default",
      };
    }
    const data = JSON.parse(raw);
    const system = asString(data.system).trim();
    const userTemplate = asString(data.userTemplate).trim();
    if (!system || !userTemplate) {
      return {
        system: DEFAULT_GATE_SYSTEM,
        userTemplate: DEFAULT_GATE_USER_TEMPLATE,
        source: "default",
      };
    }
    return { system, userTemplate, source: "local" };
  } catch {
    return {
      system: DEFAULT_GATE_SYSTEM,
      userTemplate: DEFAULT_GATE_USER_TEMPLATE,
      source: "default",
    };
  }
}

export function writeGatePromptConfig(storage, { system, userTemplate }) {
  storage.setItem(
    ASSIST_GATE_PROMPT_KEY,
    JSON.stringify({
      system: asString(system),
      userTemplate: asString(userTemplate),
      updatedAt: new Date().toISOString(),
    }),
  );
}

export function restoreGatePromptConfig(storage) {
  storage.removeItem(ASSIST_GATE_PROMPT_KEY);
  return readGatePromptConfig(storage);
}
