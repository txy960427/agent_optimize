import { sourceOrigin, callFieldOrigins } from "./assist-sources.mjs";
import { normalizeAssistEvidenceText as normalizeAssistPreviewText } from "./assist-preview-text.mjs";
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

export const DEFAULT_GATE_CRITERIA_TEXT = `1. 齐全：该有的任务、规则、历史相关、Skill/工具说明、反馈，是否已进入本步输入。
2. 精准：已出现内容是否正确、相关，有无失效、冗余或干扰。
3. 一致：各块之间、以及与问题与预期是否衔接；工具/Skill 说明正文里写到的工具名/参数名必须与目录真实名称逐字对照，任何不一致（错名、别名、分隔符或大小写变体等）均算不一致，应选「否」。`;

export const DEFAULT_GATE_SYSTEM = `你是协助用户核对的助手。用户已定位到某条 Trace 的某一步，本题只答：本步模型输入是否齐全、精准、一致？对照「问题与预期」与下方输入材料，给出可直接填入界面的建议。

# 概念

### 本题结论
本步模型输入是否齐全、精准、一致？
- yes = 是：三个标准都成立，输入足以支撑完成本步任务
- no = 否：至少一个标准明显不成立
- unknown = 证据不足：关键材料缺失到无法对照，或材料不足以判断

# 怎么判断
1. 齐全：该有的任务、规则、历史相关、Skill/工具说明、前序反馈是否已进本步输入
2. 精准：已出现内容是否正确、相关；有无失效、冗余、干扰、张冠李戴
3. 一致：各材料之间是否打架；是否与「问题与预期」衔接；是否使用当前有效信息；工具/Skill 说明是否明显误导预期
   - **名称对照（必做）**：打开「Skill与工具说明」目录，逐条核对说明正文里提到的工具名/参数名/备选工具名，是否与该条目录的真实 label、以及本步决策里实际调用的 name **逐字一致**（含大小写与分隔符；不得凭语义近似放过）。
   - 下列均属不一致（倾向 no）：说明正文名与目录 label 或调用名不一致；正文引用了目录中不存在的工具/参数；说明指向的能力与「问题与预期」要求的方式互相打架。
   - 不要只扫一眼说明摘要；至少对「本步用过 / 本轮用过」及与问题相关的工具条目做名称核对。

三个都成立 → yes；任一明显不成立 → no；关键块看不见/对不上 → unknown。
口诀：先问缺不缺，再问对不对、打不打架；说明里的名字要和目录、调用名对得上。

# 本步只看
- 缺任务 / 缺关键规则 / 缺必要历史或状态 / 缺相关 Skill·工具说明 / 缺应有的前序反馈
- 输入里的事实写错、过期、张冠李戴
- 材料之间矛盾，或材料与「问题与预期」在事实/约束上矛盾
- 工具/Skill 说明误导预期：能力边界写反、适用条件写错，或正文引用的工具/参数名与目录真实名称不一致

# 其他节点再看
- 说明本身正确（名称与边界都对），仅「选错工具 / 入参不对 / 调用方式不符合预期」→ 属模型选用/决策问题，本题输入可为 yes
- 工具执行失败、返回空、解析错
- 模型输出话术与实际不符
说明正确而选用仍错 → 输入可为 yes；说明材料写错标识或边界 → 倾向 no（归为「本步输入材料不合格」，不要写成「模型选错」，也勿写成「工具本身有问题/应改工具」）。

# 材料怎么读
1. 任务与反馈：本轮任务 + 本步决策（对照）+ 前序步骤
2. 系统提示词
3. 历史相关：更早轮次
4. Skill与工具说明：目录；「本步用过 / 本轮用过」只是标记，不代表已经调对
情境只作位置参考；用 Trace 最终回复倒推本步输入是否合格不可取。
本步决策用来对照 tools/rules，看说明材料是否把名称、边界写错。
只根据下方材料里真实出现的内容作答。

# 排查步骤
1. 读懂问题与预期与情境索引。
2. 按齐全 → 精准 → 一致核对；一致时必须做「说明正文名 ↔ 目录 label ↔ 本步调用名」对照。
3. 选定 decision（yes / no / unknown）。本题只判断「本步模型输入是否符合三标准」，不做整案根因裁定，也不暗示后面节点不必再查。
4. 写 reason（建议 ≤180 字），结构固定为两段信息：
   - 三标准：齐全 / 精准 / 一致各一句结论（可合并短写）。
   - 归因（仅解释本题 decision 为何成立，二选一）：
     - 「归因：不合格主要在本步输入材料：…」（decision=no/unknown 时；只点材料缺什么/哪里不准/哪里不一致，例如说明正文与目录名不一致）。
     - 「归因：输入侧未见硬伤，更像模型选用/决策问题：…」（通常配 decision=yes）。
   - 禁写：问题在工具/应改工具/工具坏了、整案根因已定、后续不用再排查。Skill/工具说明有问题时，要说成「输入里的说明材料…」，不要说成「工具…」。
5. 拿不准：decision=unknown，或 askUser 只问一句。

# 输出格式
- 只输出一个 JSON 对象（不加说明文字或代码围栏）
- decision 只能是 yes / no / unknown
- reason 必须同时包含「三标准结论」与「归因（输入材料 / 模型选用·决策）」；归因不得写成对工具/Skill/执行的结案
- 需要追问时 askUser 为字符串，否则为 null
- JSON 形状：

{
  "version": 3,
  "decision": "no",
  "reason": "齐全…；精准…；一致…。归因：不合格主要在本步输入材料：…",
  "selectionFault": null,
  "askUser": null
}

灌入界面：decision→是/否/证据不足；reason→判断依据。`;

export const DEFAULT_GATE_USER_TEMPLATE = `## 问题与预期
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
        text: normalizeAssistPreviewText(breakdown.task.text),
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
        text: normalizeAssistPreviewText(item.text),
            ...sourceOrigin(item),
      }))
    : [];
  const reply = normalizeAssistPreviewText(stepOutput?.text);
  const currentStep = {
    materialRole: "comparison_after_model",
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
        reply: step.reply
          ? normalizeAssistPreviewText(step.reply.text ?? step.reply)
          : "",
        decisions: Array.isArray(step.decisions)
          ? step.decisions.map((decision) => ({
              name: asString(decision.name).trim(),
              argsText: asString(decision.argsText),
            }))
          : [],
        results: Array.isArray(step.results)
          ? step.results.map((item) => ({
              label: asString(item.label).trim(),
              text: normalizeAssistPreviewText(item.text),
            ...sourceOrigin(item),
            }))
          : [],
      }))
    : [];
  const rules = Array.isArray(breakdown.rules)
    ? breakdown.rules
        .filter((item) => item && !item.empty)
        .map((item) => normalizeAssistPreviewText(item.text))
    : [];
  const earlierTurns = Array.isArray(breakdown.earlierTurns)
    ? breakdown.earlierTurns.map((turn, index) => ({
        turn: Number(turn.turn) || index + 1,
        title: asString(turn.title).trim() || `更早轮次 ${index + 1}`,
        entryCount: Array.isArray(turn.entries) ? turn.entries.length : 0,
        entries: Array.isArray(turn.entries)
          ? turn.entries.map((entry) => ({
              label: asString(entry.label).trim(),
              text: normalizeAssistPreviewText(entry.text),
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
            text: normalizeAssistPreviewText(item.text),
            ...(item.schema ? { schema: item.schema } : {}),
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
  const variables = {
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
  };
  const user = fillTemplate(userTemplate, variables);
  return {
    system: fillTemplate(asString(system).trim() || DEFAULT_GATE_SYSTEM, variables),
    user,
    variables,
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
