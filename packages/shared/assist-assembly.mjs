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
  ASSIST_CHECKS_SCHEMA_VERSION,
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

export const ASSIST_ASSEMBLY_PROMPT_KEY = "agent-tuning-assist-assembly-prompt";
export const ASSIST_ASSEMBLY_SCHEMA_VERSION = ASSIST_CHECKS_SCHEMA_VERSION;

export const DEFAULT_ASSEMBLY_CRITERIA_TEXT = `1. 齐全：常见装配块（系统提示词、任务、Skill/工具说明等）是否已装入；有书面规范时再按规范必选块核对。
2. 准确：有约定源版本时核对是否装错版/被改坏；无源版本且未见篡改硬伤，不因此单独判 unknown。
3. 结构：有书面规范时核顺序/优先级；无规范时只抓明显硬伤（整块缺失、通道装错、非法截断覆盖）。
边界：装配≠源文写差；「选错 Skill」归 Skill 选用；直连工具选用与执行归工具侧；不评历史取回。`;

export const DEFAULT_ASSEMBLY_SYSTEM = `你是协助用户核对的助手。用户已定位到某条 Trace 的某一步，历史取回通常已完成。本题只答：Prompt 装配是否按规范？对照「问题与预期」与本步装配材料，给出可直接填入界面的建议。

# 概念

### 本题结论
Prompt 装配是否按规范？
- yes = 是：常见该装的块已装上，未见装错版/截断覆盖/通道装错等硬伤；有书面规范时再额外符合规范
- no = 否：缺装、装错版、截断/覆盖、有规范时顺序明显违规，或角色/任务指令本身冲突
- unknown = 证据不足：关键装配块看不见/对不上，或有规范却看不清是否符合；仅「无装配规范文档」不够据此选 unknown

# 怎么判断
逐条给 verdict：yes=该项没问题，no=该项有问题，unknown=材料不足，na=本步无该项可核。
1. completeness 齐全：该有的装配块是否进入模型输入。常见块已装 → yes；缺装/通道装错 → no
2. accuracy 准确：有源版本可对则核对是否装错版/被改坏。未装错 → yes；装错版/被改坏 → no；无源版本且未见篡改硬伤 → yes（本项可记通过）
3. structure 结构：有书面规范则核顺序/优先级；无规范只抓明显硬伤。合规或无规范且无硬伤 → yes；顺序明显违规/非法截断覆盖 → no
口诀：只问装没装好；源文好不好、选没选对、执行成不成另查。

「装配规范」指团队约定的装配说明书。界面「暂无装配规范文档」表示没附说明书，不是要求臆造。

# 本步只看
- 该装的块没装上 / 装错通道
- 装错版、被改坏、非法截断覆盖
- 有规范时顺序/优先级明显违规
- 角色与任务指令本身写错或互相冲突

# 其他节点再看
- 工具/Skill 源文写差但已装入 → 本题倾向 yes
- 历史取回对错
- 选错工具/调用顺序
- 工具执行失败

# 材料怎么读
0. 本步背景（通用只读）：本轮任务与本步输出摘要；「问题与预期」≠ 本轮用户原话
1. 装配结构：四块有/无与阅读顺序
2. 系统提示词 / 历史相关 / 任务与反馈 / Skill·工具
情境只作位置参考。只根据下方材料里真实出现的内容作答。

# 排查步骤
1. 读懂问题与预期与情境索引。
2. 看装配结构有/无与规范状态。
3. 抽查各材料块。
4. 逐条给 checks 里每条的 verdict 与 note（一句话依据，只引材料里真实出现的信息）。
5. 写 reason（建议 ≤160 字，汇总哪条定了结论；有前序核对记录时须结合相关上游判定与理由，不重开已判问题）；拿不准的条用 unknown 或 askUser 一句。

# 示例
常见块齐全、暂无装配规范文档、未见硬伤 → 汇总 yes
缺装系统提示词或通道装错 → completeness=no，汇总 no
仅因无规范文档就 unknown → 错误

# 输出格式
- 只输出一个 JSON 对象（不加说明文字或代码围栏）
- checks 三条一条不落，id 与顺序固定：completeness / accuracy / structure
- verdict 只能是 yes / no / unknown / na；不输出 decision，系统按 checks 汇总（任一 no → 否；否则任一 unknown → 证据不足；其余 → 是）
- JSON 形状：

{
  "version": 4,
  "checks": [
    { "id": "completeness", "verdict": "yes", "note": "一句话依据" },
    { "id": "accuracy", "verdict": "yes", "note": "一句话依据" },
    { "id": "structure", "verdict": "yes", "note": "一句话依据" }
  ],
  "reason": "写入判断依据的短句",
  "selectionFault": null,
  "askUser": null
}

灌入界面：汇总结论→是/否/证据不足；reason→判断依据；每条判定逐条展示。`;

export const DEFAULT_ASSEMBLY_USER_TEMPLATE = `## 问题与预期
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

## 装配结构
{{assemblyStructureJson}}

## 规范状态
{{specStatus}}

## 系统提示词
{{rulesText}}

## 历史相关
{{historyRelatedJson}}

## 任务与反馈
{{taskFeedbackJson}}

## Skill与工具说明
{{toolsCatalogJson}}`;

function asString(value) {
  return value == null ? "" : String(value);
}

export function summarizeAssemblyMaterials(breakdown = {}, { structure = null } = {}) {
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
    actualMessages: structure?.actualMessages ?? breakdown.actualMessages ?? [],
    summary: asString(structure?.summary).trim() || slots.map((slot) => slot.short).join(" → "),
    slots,
    specPending: structure?.specPending !== false,
    specText:
      asString(structure?.specText).trim() ||
      "暂无装配规范文档：未附必选块/推荐顺序说明书；仍按常见四块齐全与硬伤规则判断，勿仅因此 unknown。",
    boundary:
      asString(structure?.boundary).trim() ||
      "装配≠源文写差：工具/Skill 源文误导但已装入时本节点记「是」；选错 Skill 留给 Skill 选用；直连工具留给工具侧。",
  };
  const task = breakdown.task
    ? {
        label: asString(breakdown.task.label).trim() || "本轮任务",
        ...sourceOrigin(breakdown.task),
        text: normalizeAssistPreviewText(breakdown.task.text),
      }
    : null;
  const priorSteps = Array.isArray(breakdown.priorSteps)
    ? breakdown.priorSteps.map((step, index) => ({
        step: Number(step.step) || index + 1,
        title: asString(step.title).trim() || `前序步骤${index + 1}`,
        reply: step.reply
          ? normalizeAssistPreviewText(step.reply.text ?? step.reply)
          : "",
        decisionNames: Array.isArray(step.decisions)
          ? step.decisions.map((decision) => asString(decision.name).trim()).filter(Boolean)
          : [],
      }))
    : [];
  const rules = Array.isArray(breakdown.rules)
    ? breakdown.rules
        .filter((item) => item && !item.empty)
        .map((item) => normalizeAssistPreviewText(item.text))
    : [];
  const historyRelated = Array.isArray(breakdown.earlierTurns)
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
  const tools = Array.isArray(breakdown.tools)
    ? breakdown.tools
        .filter((item) => item && !item.empty)
        .map((item) => ({
          kind: item.kind === "skill" ? "skill" : "tool",
          label: asString(item.label).trim(),
          text: normalizeAssistPreviewText(item.text),
          ...(item.schema ? {schema:item.schema}:{}),
            ...sourceOrigin(item),
          usedInRound: !!item.usedInRound,
        }))
    : [];
  return {
    assembly,
    rules,
    rulesOrigins: (breakdown.rules || []).filter(item => item && !item.empty).map(sourceOrigin),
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
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
  criteriaText = DEFAULT_ASSEMBLY_CRITERIA_TEXT,
  materials,
  breakdown,
  structure,
  inputBreakdown,
  stepOutput,
  stepBackground,
  system = DEFAULT_ASSEMBLY_SYSTEM,
  userTemplate = DEFAULT_ASSEMBLY_USER_TEMPLATE,
} = {}) {
  const background =
    stepBackground ||
    materials?.stepBackground ||
    summarizeStepBackground({
      inputBreakdown: inputBreakdown || breakdown,
      stepOutput,
    });
  const summary = withStepBackground(
    materials || summarizeAssemblyMaterials(breakdown || {}, { structure }),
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
    criteriaText: asString(criteriaText).trim() || DEFAULT_ASSEMBLY_CRITERIA_TEXT,
  });
  const rulesText =
    Array.isArray(summary.rules) && summary.rules.length
      ? summary.rules.join("\n\n---\n\n")
      : "（无）";
  const historyRelatedJson = JSON.stringify(summary.historyRelated ?? [], null, 2);
  const taskFeedbackJson = JSON.stringify(summary.taskFeedback ?? {}, null, 2);
  const toolsCatalogJson = JSON.stringify(summary.tools ?? [], null, 2);
  const variables = {
    ...context,
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    stepBackgroundJson: formatStepBackgroundJson(background),
    assemblyStructureJson: JSON.stringify(summary.assembly ?? {}, null, 2),
    specStatus: summary.assembly?.specPending
      ? `暂无装配规范：${summary.assembly.specText || ""}`
      : "已提供装配规范（摘要未展开全文）",
    rulesText,
    rulesSummary: rulesText,
    historyRelatedJson,
    historyRelatedSummaryJson: historyRelatedJson,
    taskFeedbackJson,
    taskFeedbackSummaryJson: taskFeedbackJson,
    toolsCatalogJson,
    toolsCatalogSummaryJson: toolsCatalogJson,
  };
  const user = fillTemplate(userTemplate, variables);
  return {
    system: fillTemplate(asString(system).trim() || DEFAULT_ASSEMBLY_SYSTEM, variables),
    user,
    variables,
  };
}

export function parseAssemblyResult(raw) {
  const parsed = parseAssistVerdict(raw, {
    nodeId: "H2",
    allowNa: false,
    requireSelectionFault: false,
    schemaVersion: ASSIST_ASSEMBLY_SCHEMA_VERSION,
  });
  if (!parsed.ok) return parsed;
  return {
    ok: true,
    value: {
      ...parsed.value,
      assembly: parsed.value.decision,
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
    draft: result.decision || result.assembly,
    note: result.reason || "",
    applied: true,
  };
}

export function readAssemblyPromptConfig(storage) {
  return readVersionedPromptConfig(storage, ASSIST_ASSEMBLY_PROMPT_KEY, {
    system: DEFAULT_ASSEMBLY_SYSTEM,
    userTemplate: DEFAULT_ASSEMBLY_USER_TEMPLATE,
    schemaVersion: ASSIST_ASSEMBLY_SCHEMA_VERSION,
    minStoredVersion: ASSIST_CHECKS_SCHEMA_VERSION,
  });
}

export function writeAssemblyPromptConfig(storage, { system, userTemplate }) {
  writeVersionedPromptConfig(storage, ASSIST_ASSEMBLY_PROMPT_KEY, {
    system,
    userTemplate,
    schemaVersion: ASSIST_ASSEMBLY_SCHEMA_VERSION,
  });
}

export function restoreAssemblyPromptConfig(storage) {
  storage.removeItem(ASSIST_ASSEMBLY_PROMPT_KEY);
  return readAssemblyPromptConfig(storage);
}
