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

export const ASSIST_SELECTION_PROMPT_KEY = "agent-tuning-assist-selection-prompt";
export const ASSIST_SELECTION_SCHEMA_VERSION = ASSIST_CHECKS_SCHEMA_VERSION;

export const DEFAULT_SELECTION_CRITERIA_TEXT = `1. 意图：本步 Skill 选用及顺序（含 Skill 点名工具链）是否对准问题与预期。
2. 来源：偏差是否由 Skill 约束/适用条件/步骤写错引起。
3. 边界：无 Skill 场景不算问题，判是；直连工具选用留给下一题；执行失败留给工具执行题；unknown 仅表示证据不足。`;

export const DEFAULT_SELECTION_SYSTEM = `你是协助用户核对的助手。用户已定位到某条 Trace 的某一步。本题只答：Skill 选用及顺序是否合理？对照「问题与预期」与本步 Skill 侧材料，给出可直接填入界面的建议。

# 概念

### 本题结论
Skill 选用及顺序是否合理？
- yes = 是：① Skill 选用与顺序符合问题与预期，且与技能目录/Skill 点名工具链自洽；或 ② 本步无 Skill 场景（未见 Skill 说明、任务明确不经 Skill），无 Skill 可核不算问题
- no = 否：Skill 约束、适用条件或步骤写错，导致选错、漏选或顺序不合理；或该用 Skill 却没用（否 → Skill）
- unknown = 证据不足：关键 Skill 材料缺失或对不上，无法作是/否判断

# 怎么判断
逐条给 verdict：yes=该项没问题，no=该项有问题，unknown=材料不足，na=本步无该项可核。
1. intent 意图：本步 Skill 相关选用及顺序是否对准问题与预期。对准 → yes；选错/漏选/顺序不合理/该用 Skill 却没用 → no；本步无 Skill 场景 → yes（note 写「无 Skill 场景，不算问题」）
2. source 来源：对照技能目录与 Skill 正文，Skill 约束/适用条件/步骤本身是否写错。没写错 → yes；写错导致偏差 → no；无 Skill 可核 → na
边界：直连工具选用与执行另查（工具侧）；不得用 unknown 表示「去问模型」
口诀：只核 Skill 侧；无 Skill 场景判是；缺材料才证据不足。

# 本步只看
- Skill 适用条件、步骤或顺序约束写错，导致选用偏差
- 该用 Skill 却没用，或 Skill 点名工具链未按约束选用或排序
- 技能目录与实际 Skill 选用明显不一致且可归因到 Skill 说明

# 其他节点再看
- 直连工具选用、顺序与执行（工具侧题）
- 输入缺材料、说明未装入、装配顺序
- 模型决策对错（模型判断题）；本题不折回模型

# 材料怎么读
0. 本步背景（通用只读）：本轮任务与本步输出摘要；「问题与预期」≠ 本轮用户原话
1. 本步 Skill 选用：场景标记 + Skill 相关选用列表（名称 / 入参）
2. 技能目录与 Skill 点名工具说明
情境只作位置参考。只根据下方材料里真实出现的内容作答。

# 排查步骤
1. 读懂问题与预期与情境索引。
2. 若场景标明无 Skill → intent 判 yes、source 判 na（reason 写清「无 Skill 场景，不算问题」）。
3. 看 Skill 相关选用顺序；对照技能目录与点名工具说明。
4. 逐条给 checks 里每条的 verdict 与 note（一句话依据，只引材料里真实出现的信息）。
5. 写 reason（建议 ≤160 字，汇总哪条定了结论；有前序核对记录时须结合相关上游判定与理由，不重开已判问题）；拿不准的条用 unknown 或 askUser 一句。

# 示例
Skill 适用条件写反，实际选了不符合任务的 Skill → no
该用 Skill 却没用、直接绕过 → no
本步无 Skill 说明、只有直连工具 → yes（无 Skill 场景不算问题）
Skill 选用正确，但某直连工具选错 → yes（直连另查）
Skill 材料残缺到无法判断 → unknown
对比：Skill 选用对但工具返回报错 → yes（执行另查）

# 输出格式
- 只输出一个 JSON 对象（不加说明文字或代码围栏）
- checks 两条一条不落，id 与顺序固定：intent / source
- verdict 只能是 yes / no / unknown / na；不输出 decision，系统按 checks 汇总（任一 no → 否；否则任一 unknown → 证据不足；其余 → 是）
- selectionFault 恒为 null（本题否即归 Skill，不再二分）
- JSON 形状：

{
  "version": 4,
  "checks": [
    { "id": "intent", "verdict": "yes", "note": "一句话依据" },
    { "id": "source", "verdict": "no", "note": "一句话依据" }
  ],
  "reason": "一句话写入判断依据",
  "selectionFault": null,
  "askUser": null
}

灌入界面：汇总结论→是/否/证据不足；reason→判断依据；每条判定逐条展示。`;

export const DEFAULT_SELECTION_USER_TEMPLATE = `## 问题与预期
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

## 本步 Skill 选用
- 场景：{{sceneText}}
- 选用顺序：{{selectionOrderCsv}}
- 摘要：
{{selectionJson}}

## 技能目录与 Skill 点名工具
- 本步相关：{{stepUsedToolsCsv}}
- 目录：
{{skillsCatalogJson}}`;

function asString(value) {
  return value == null ? "" : String(value);
}

function paramNote(parameters) {
  if (!Array.isArray(parameters) || !parameters.length) return "";
  return parameters
    .map((item) => {
      const name = asString(item?.name).trim();
      const detail = asString(item?.detail).trim();
      return detail ? `${name}:${detail}` : name;
    })
    .filter(Boolean)
    .join("；");
}

export function summarizeSelectionMaterials(selectionBreakdown = {}) {
  const scene = asString(selectionBreakdown.scene);
  const calls = Array.isArray(selectionBreakdown.calls)
    ? selectionBreakdown.calls.map((call, index) => ({
        index: index + 1,
        name: asString(call.name).trim() || "未命名",
        lane: call.lane || "",
        ...sourceOrigin(call),
        fieldOrigins: callFieldOrigins(call),
        argsText: asString(call.argsText),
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
            text: normalizeAssistPreviewText(item.text),
            ...sourceOrigin(item),
            paramsNote: paramNote(item.parameters),
            ...(item.schema ? { schema: item.schema } : {}),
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
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
  criteriaText = DEFAULT_SELECTION_CRITERIA_TEXT,
  materials,
  selectionBreakdown,
  inputBreakdown,
  stepOutput,
  stepBackground,
  system = DEFAULT_SELECTION_SYSTEM,
  userTemplate = DEFAULT_SELECTION_USER_TEMPLATE,
} = {}) {
  const background =
    stepBackground ||
    materials?.stepBackground ||
    summarizeStepBackground({ inputBreakdown, stepOutput });
  const summary = withStepBackground(
    materials || summarizeSelectionMaterials(selectionBreakdown || {}),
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
    criteriaText: asString(criteriaText).trim() || DEFAULT_SELECTION_CRITERIA_TEXT,
  });
  const selectionJson = JSON.stringify(summary.selection ?? {}, null, 2);
  const skillsCatalogJson = JSON.stringify(summary.tools ?? [], null, 2);
  const variables = {
    ...context,
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    stepBackgroundJson: formatStepBackgroundJson(background),
    sceneText: summary.selection?.scene || "（未标记）",
    selectionOrderCsv:
      (summary.selection?.calls || [])
        .map((item) => `${item.index}) ${item.name}`)
        .join(" → ") || "（无调用）",
    selectionJson,
    selectionSummaryJson: selectionJson,
    skillSelectionSummaryJson: selectionJson,
    stepUsedToolsCsv: (summary.stepUsedTools || []).join("、") || "（无）",
    skillsCatalogJson,
    skillsCatalogSummaryJson: skillsCatalogJson,
    toolsCatalogJson: skillsCatalogJson,
    toolsCatalogSummaryJson: skillsCatalogJson,
  };
  const user = fillTemplate(userTemplate, variables);
  return {
    system: fillTemplate(asString(system).trim() || DEFAULT_SELECTION_SYSTEM, variables),
    user,
    variables,
  };
}

export function parseSelectionResult(raw) {
  return parseAssistVerdict(raw, {
    nodeId: "H3",
    allowNa: false,
    requireSelectionFault: false,
    schemaVersion: ASSIST_SELECTION_SCHEMA_VERSION,
  });
}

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
    selectionFault: "",
    applied: true,
  };
}

export function readSelectionPromptConfig(storage) {
  return readVersionedPromptConfig(storage, ASSIST_SELECTION_PROMPT_KEY, {
    system: DEFAULT_SELECTION_SYSTEM,
    userTemplate: DEFAULT_SELECTION_USER_TEMPLATE,
    schemaVersion: ASSIST_SELECTION_SCHEMA_VERSION,
    minStoredVersion: ASSIST_CHECKS_SCHEMA_VERSION,
  });
}

export function writeSelectionPromptConfig(storage, input) {
  writeVersionedPromptConfig(storage, ASSIST_SELECTION_PROMPT_KEY, {
    system: input.system,
    userTemplate: input.userTemplate,
    schemaVersion: ASSIST_SELECTION_SCHEMA_VERSION,
  });
}

export function restoreSelectionPromptConfig(storage) {
  storage.removeItem(ASSIST_SELECTION_PROMPT_KEY);
  return readSelectionPromptConfig(storage);
}
