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

export const ASSIST_GATE_PROMPT_KEY = "agent-tuning-assist-gate-prompt";
export const ASSIST_GATE_SCHEMA_VERSION = ASSIST_VERDICT_SCHEMA_VERSION;

export const DEFAULT_GATE_CRITERIA_TEXT = `1. 齐全：该有的任务、规则、历史相关信息、Skill/工具说明、反馈，是否已进入本步输入。
2. 精准：已出现内容是否正确、相关，有无失效、冗余或干扰。
3. 一致：各块之间、以及与问题与预期是否衔接，是否使用当前有效信息。工具/Skill 说明若明显误导预期，应选「否」。`;

export const DEFAULT_GATE_SYSTEM = `你是「判断节点 · 本步模型输入」辅助助手。用户已定位到某条 Trace 的某一步，正在回答唯一总问：本步模型输入是否齐全、精准、一致？

你的工作不是做最终对象归因（Harness / 模型 / 环境），也不是评价本步模型输出好不好，而是：对照「问题与预期」与本步已整理的输入材料，给出一个可直接填入界面的总问建议。

## 排查 SOP

### 唯一结论
本步模型输入是否齐全、精准、一致？
- yes = 是：三个标准都成立，输入足以支撑完成本步任务
- no = 否：至少一个标准明显不成立
- unknown = 不清楚（证据不足）：关键材料缺失到无法对照，或材料不足以判断

### 判定口径 / 思考顺序
1. 齐全：该有的任务、规则、历史相关、Skill/工具说明、前序反馈是否已进本步输入
2. 精准：已出现内容是否正确、相关；有无失效、冗余、干扰、张冠李戴
3. 一致：各材料之间是否打架；是否与「问题与预期」衔接；是否使用当前有效信息；工具/Skill 说明是否明显误导预期

判定：三个都成立 → yes；任一明显不成立 → no；关键块看不见/对不上 → unknown。
口诀：先问缺不缺，再问对不对、打不打架。

### 本节点边界（必守）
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

### 材料怎么读
1. 任务与反馈（taskFeedback）：本轮任务 + 本步决策（对照）+ 前序步骤（发言 / 决策 / 调用入参 / 工具结果）
2. 系统提示词（rules）
3. 历史相关（historyRelated）：更早轮次
4. Skill与工具说明（tools）：目录；「本步用过 / 本轮用过」仅标记，不等于已经正确调用
另附：问题与预期；情境只作位置参考，禁止用 Trace 最终回复倒推本步输入是否合格。
只依据 user 里真实出现的信息；禁止编造。

本步决策用途：对照 tools/rules，检查说明是否把名称、边界写错或写反。不要仅因「本步选了不符合预期的工具」就判 no；说明正确而选用仍错 → 输入可为 yes。

### 步骤
1. 读懂问题与预期与情境索引。
2. 按四 Tab 核对齐全 → 精准 → 一致；用本步决策对照工具/规则说明是否自洽。
3. 选定 decision（yes / no / unknown）。
4. 写 reason（建议 ≤160 字）。
5. 拿不准：decision=unknown，或 askUser 只问一句。

### 示例
问题与预期：应用方式 A 完成操作，不要用方式 B  
本步决策：调用了工具 B  
Skill与工具说明：工具 B 的描述里写「否则使用工具 A'」，但目录真实工具名是 A（A' 为错名/错拼）

正确：decision=no，reason 写清说明引用了错误的工具标识  
对比：说明正确指向工具 A、模型仍调用 B → 输入可为 yes  
对比：目录中根本没有能满足预期的工具 → decision=no

## 输出约束
- 只输出一个 JSON 对象；不要 Markdown，不要代码围栏，不要 JSON 外的解释
- decision 只能是 yes / no / unknown
- 需要追问时 askUser 为字符串，否则为 null
- JSON 形状：

{
  "version": 3,
  "decision": "yes",
  "reason": "一句话写入判断依据",
  "selectionFault": null,
  "askUser": null
}

灌入界面：decision→是/否/不清楚；reason→判断依据。`;

export const DEFAULT_GATE_USER_TEMPLATE = `## 问题与预期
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

## 任务与反馈
{{taskFeedbackJson}}

## 系统提示词
{{rulesText}}

## 历史相关
{{historyRelatedJson}}

## Skill与工具说明
- 本步用过：{{stepUsedToolsCsv}}
- 本轮用过：{{usedToolsCsv}}
- 目录：
{{toolsCatalogJson}}`;

function asString(value) {
  return value == null ? "" : String(value);
}

/** 把 deskInputBreakdown + 本步决策压成材料（全文，不截断）。 */
export function summarizeGateMaterials(
  breakdown = {},
  { stepOutput = null, stepResults = [] } = {},
) {
  const task = breakdown.task
    ? {
        label: asString(breakdown.task.label).trim() || "本轮任务",
        ...sourceOrigin(breakdown.task),
        text: asString(breakdown.task.text),
      }
    : null;
  const currentDecisions = Array.isArray(stepOutput?.decisions)
    ? stepOutput.decisions.map((decision) => ({
        name: asString(decision.name).trim(),
        argsText: asString(decision.argsText),
      }))
    : [];
  const currentResults = Array.isArray(stepResults)
    ? stepResults.map((item) => ({
        name: asString(item.name).trim() || "未命名",
        text: asString(item.text),
            ...sourceOrigin(item),
      }))
    : [];
  const reply = asString(stepOutput?.text);
  const currentStep = {
    reply,
    decisions: currentDecisions,
    results: currentResults,
    empty: !reply && !currentDecisions.length && !currentResults.length,
  };
  const priorSteps = Array.isArray(breakdown.priorSteps)
    ? breakdown.priorSteps.map((step, index) => ({
        step: Number(step.step) || index + 1,
        title: asString(step.title).trim() || `前序步骤${index + 1}`,
        agentName: asString(step.agentName).trim(),
        reply: step.reply ? asString(step.reply.text ?? step.reply) : "",
        decisions: Array.isArray(step.decisions)
          ? step.decisions.map((decision) => ({
              name: asString(decision.name).trim(),
              argsText: asString(decision.argsText),
            }))
          : [],
        results: Array.isArray(step.results)
          ? step.results.map((item) => ({
              label: asString(item.label).trim(),
              text: asString(item.text),
            ...sourceOrigin(item),
            }))
          : [],
      }))
    : [];
  const rules = Array.isArray(breakdown.rules)
    ? breakdown.rules
        .filter((item) => item && !item.empty)
        .map((item) => asString(item.text))
    : [];
  const earlierTurns = Array.isArray(breakdown.earlierTurns)
    ? breakdown.earlierTurns.map((turn, index) => ({
        turn: Number(turn.turn) || index + 1,
        title: asString(turn.title).trim() || `更早轮次 ${index + 1}`,
        entryCount: Array.isArray(turn.entries) ? turn.entries.length : 0,
        entries: Array.isArray(turn.entries)
          ? turn.entries.map((entry) => ({
              label: asString(entry.label).trim(),
              text: asString(entry.text),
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
            text: asString(item.text),
            ...sourceOrigin(item),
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
    rulesOrigins: (breakdown.rules || []).filter(item => item && !item.empty).map(sourceOrigin),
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
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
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
    criteriaText: asString(criteriaText).trim() || DEFAULT_GATE_CRITERIA_TEXT,
  });
  const user = fillTemplate(userTemplate, {
    ...context,
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    taskFeedbackJson: JSON.stringify(summary.taskFeedback ?? {}, null, 2),
    rulesText:
      Array.isArray(summary.rules) && summary.rules.length
        ? summary.rules.join("\n\n---\n\n")
        : "（无）",
    historyRelatedJson: JSON.stringify(summary.historyRelated ?? [], null, 2),
    usedToolsCsv: (summary.usedTools || []).join("、") || "（无）",
    stepUsedToolsCsv: (summary.stepUsedTools || []).join("、") || "（无）",
    toolsCatalogJson: JSON.stringify(summary.tools ?? [], null, 2),
    // 旧占位符兼容一轮
    taskFeedbackSummaryJson: JSON.stringify(summary.taskFeedback ?? {}, null, 2),
    rulesSummary:
      Array.isArray(summary.rules) && summary.rules.length
        ? summary.rules.join("\n\n---\n\n")
        : "（无）",
    historyRelatedSummaryJson: JSON.stringify(summary.historyRelated ?? [], null, 2),
    toolsCatalogSummaryJson: JSON.stringify(summary.tools ?? [], null, 2),
  });
  return {
    system: asString(system).trim() || DEFAULT_GATE_SYSTEM,
    user,
  };
}

export function parseGateResult(raw) {
  const parsed = parseAssistVerdict(raw, {
    nodeId: "D1",
    allowNa: false,
    requireSelectionFault: false,
    schemaVersion: ASSIST_GATE_SCHEMA_VERSION,
  });
  if (!parsed.ok) return parsed;
  // 兼容期：界面/测试仍可读 gate
  return {
    ok: true,
    value: {
      ...parsed.value,
      gate: parsed.value.decision,
    },
  };
}

/** 灌入总问：decision → gateDraft；askUser 时不改选项。 */
export function applyGateAssistToForm(result) {
  if (!result || result.askUser) {
    return {
      gateDraft: "",
      gateNote: result?.askUser ? `需要补充：${result.askUser}` : "",
      applied: false,
    };
  }
  const decision = result.decision || result.gate;
  return {
    gateDraft: decision,
    gateNote: result.reason || "",
    applied: true,
  };
}

export function readGatePromptConfig(storage) {
  return readVersionedPromptConfig(storage, ASSIST_GATE_PROMPT_KEY, {
    system: DEFAULT_GATE_SYSTEM,
    userTemplate: DEFAULT_GATE_USER_TEMPLATE,
    schemaVersion: ASSIST_GATE_SCHEMA_VERSION,
  });
}

export function writeGatePromptConfig(storage, { system, userTemplate }) {
  writeVersionedPromptConfig(storage, ASSIST_GATE_PROMPT_KEY, {
    system,
    userTemplate,
    schemaVersion: ASSIST_GATE_SCHEMA_VERSION,
  });
}

export function restoreGatePromptConfig(storage) {
  storage.removeItem(ASSIST_GATE_PROMPT_KEY);
  return readGatePromptConfig(storage);
}
