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

export const ASSIST_EXECUTION_PROMPT_KEY = "agent-tuning-assist-execution-prompt";
export const ASSIST_EXECUTION_SCHEMA_VERSION = ASSIST_CHECKS_SCHEMA_VERSION;

export const DEFAULT_EXECUTION_CRITERIA_TEXT = `1. 选用：直连工具（不经 Skill 编排）选用及顺序是否对准问题与预期；偏差可归因目录/源说明 → 否；目录与源说明指引正确、模型仍选错或该用没用 → 是（选用对错留给模型判断题）。
2. 约定：对照工具说明/约定，本次入参与返回是否落在约定内。
3. 执行：意图中的名称与入参，是否被改写、未执行、重复执行或对不上返回。
4. 可用性：返回结构/报错是否可供下游使用；约定内应成功却失败 → 倾向否。
5. 能力：任务所需关键状态/能力该工具是否具备；返回正常或为空、但问题与预期仍没满足时，先问：预期要读的信息在返回里有没有对应字段？没有 → 否（能力缺口），reason 标注「工具能力缺口」。
边界：Skill 选用留给上一题；前序已判定模型决策正确时，不以「模型本可选别的」再否；输入/装配/环境不在此判；修好这一个工具解决不了、需改流程的，不判能力缺口。`;

export const DEFAULT_EXECUTION_SYSTEM = `你是协助用户核对的助手。用户已定位到某条 Trace 的某一步。本题只答：直连工具选用、顺序与执行是否合理？对照「问题与预期」与本步工具材料，给出可直接填入界面的建议。

# 概念

### 本题结论
直连工具选用、顺序与执行是否合理？
- yes = 是：① 直连选用与顺序合理（或本步无直连选用问题），且执行/返回符合约定，任务所需能力具备；或 ② 本步无直连工具调用且不算问题（无直连可核，reason 写清）
- no = 否：直连选用/顺序可归因工具目录或源说明（判否须指出目录/源说明里具体哪处错）；或约定内应成功却失败；返回不可用；执行侧改坏请求；或工具能力缺口；或目录/源说明未讲清导致该用直连工具却没用（否 → 下一题核工具运行条件；勿因权限/沙箱/超时等运行类硬否到工具）
- unknown = 证据不足：无执行观测、无法对齐调用，或关键直连材料不足以判断

# 怎么判断
逐条给 verdict：yes=该项没问题，no=该项有问题，unknown=材料不足，na=本步无该项可核。
1. selection 选用：直连工具选没选对、顺序合不合理（Skill 点名链不在本题）。选对且顺序合理 → yes；选错/漏选/顺序不合理且可归因目录/源说明 → no；目录与源说明指引正确、模型仍选错或该用没用 → yes（选用对错留给模型判断题）
2. contract 约定：相对工具说明，入参与返回是否合法、完整。落在约定内 → yes；明显越出约定 → no
3. execution 执行：意图中的名称/入参 vs 实际执行。未被改参/换名/未执行/重复执行 → yes；有任一 → no
4. usability 可用性：返回结构/报错能否供下游使用。能用 → yes；约定内应成功却失败/返回不可用 → no
5. capability 能力：任务所需关键状态/能力该工具是否具备。返回正常或为空、但问题与预期仍没满足时，先问：预期要读的信息在返回里有没有对应字段？没有 → no（note 标注「工具能力缺口」）；有对应字段 → yes；业务预期未写明、无法判断该不该会 → unknown 并 askUser 一句
口诀：先看直连选用与顺序，再看按约定做完没有；无直连调用且不算问题 → selection 判 yes（note 写「无直连可核」），其余各条判 na；Skill 与模型决策另查。

# 本步只看
- 直连工具目录/源说明导致的选错、漏选、顺序不合理
- 工具约定内应成功，却失败/超时/空返回且说明不可用
- 返回结构/字段明显不符约定，下游无法用
- 执行层相对意图被错误改参、换名、未执行、莫名重复
- 任务所需关键能力该工具不具备（说明如实但拿不到，且修好这一个工具即可解决）

# 其他节点再看
- Skill 选用及其点名工具链（Skill 选用题）
- 模型决策对错（模型判断题）；目录/源说明指引正确而模型仍选错 → selection 判 yes，留给模型判断题；前序已判模型正确时，勿因「模型本可选更好工具」再否
- 输入缺材料、装配问题；权限/超时/沙箱等运行类主导失败 → 下一题「工具运行条件」再分流到环境
- 修好这一个工具解决不了、需改流程或信息流转 → 架构侧，本题可为 yes

# 材料怎么读
0. 本步背景（通用只读）：本轮任务与本步输出摘要；「问题与预期」≠ 本轮用户原话
1. 执行配对列表：每次调用的名称、入参、工具说明、返回/状态（含直连选用核对）
2. 未配对返回
情境只作位置参考。只根据下方材料里真实出现的内容作答。
判断能力缺口必须对照「问题与预期」里的业务预期（该会什么）；预期未写明时不要猜，用 unknown 并 askUser 一句。

# 排查步骤
1. 读懂问题与预期与情境索引（及上游已判定，若有）。
2. 先核直连选用与顺序；再逐条看：意图入参 → 说明约定 → 返回 → 能力是否具备。
3. 逐条给 checks 里每条的 verdict 与 note（一句话依据，只引材料里真实出现的信息）。
4. 写 reason（建议 ≤160 字，汇总哪条定了结论；有前序核对记录时须结合相关上游判定与理由——上游已判的输入/装配/模型相关结论在理由里体现，不重开已判问题）；判能力缺口时写明「工具能力缺口：应…而不会/拿不到」；拿不准的条用 unknown 或 askUser 一句。

# 示例
例 A：直连选用合理且执行按说明返回 → yes
例 B：目录把用途写反导致直连选错 → no
例 C：选用对，入参符合约定但工具侧失败 → no
例 D：无执行返回、无法对齐调用 → unknown
例 E：前序已判模型决策正确，仅工具返回报错 → no（执行/履约）
例 F：Skill 选用有问题但直连与执行都过关 → yes（Skill 另查）
例 G：说明如实、执行正常，但任务所需状态拿不到（业务预期明确）→ no（工具能力缺口）
例 H：业务预期未写明、无法判断该不该会 → unknown（askUser 需业务确认）
例 I：本步无直连工具调用且不算问题 → yes（无直连可核，reason 写清）
例 J：说明与目录已写明该场景该用哪个工具、模型仍选错或没用 → yes（源说明无错，选用对错留给模型判断题）

# 输出格式
- 只输出一个 JSON 对象（不加说明文字或代码围栏）
- checks 五条一条不落，id 与顺序固定：selection / contract / execution / usability / capability
- verdict 只能是 yes / no / unknown / na；不输出 decision，系统按 checks 汇总（任一 no → 否；否则任一 unknown → 证据不足；其余 → 是）
- JSON 形状：

{
  "version": 4,
  "checks": [
    { "id": "selection", "verdict": "yes", "note": "一句话依据" },
    { "id": "contract", "verdict": "yes", "note": "一句话依据" },
    { "id": "execution", "verdict": "no", "note": "一句话依据" },
    { "id": "usability", "verdict": "yes", "note": "一句话依据" },
    { "id": "capability", "verdict": "yes", "note": "一句话依据" }
  ],
  "reason": "一句话写入判断依据",
  "selectionFault": null,
  "askUser": null
}

灌入界面：汇总结论→是/否/证据不足；reason→判断依据；每条判定逐条展示。`;

export const DEFAULT_EXECUTION_USER_TEMPLATE = `## 问题与预期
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

## 执行摘要
{{executionSummary}}

## 执行配对（选用 · 意图入参 · 说明 · 返回）
{{executionCallsJson}}

## 未配对返回
{{orphanResultsJson}}
`;

function asString(value) {
  return value == null ? "" : String(value);
}

export function summarizeExecutionMaterials(executionBreakdown = {}) {
  const calls = Array.isArray(executionBreakdown.calls)
    ? executionBreakdown.calls.map((call, index) => ({
        index: index + 1,
        name: asString(call.name).trim() || "未命名",
        ...sourceOrigin(call),
        fieldOrigins: callFieldOrigins(call),
        argsText: asString(call.argsText),
        catalogText: normalizeAssistPreviewText(call.catalog?.text),
        ...(call.catalog?.schema ? { catalogSchema: call.catalog.schema } : {}),
        resultText: normalizeAssistPreviewText(call.result?.text),
        status:
          call.status === "returned" ||
          call.status === "empty" ||
          call.status === "missing"
            ? call.status
            : "missing",
      }))
    : [];
  const orphanResults = Array.isArray(executionBreakdown.orphanResults)
    ? executionBreakdown.orphanResults
        .filter((item) => item && !item.empty)
        .map((item, index) => ({
          index: index + 1,
          label:
            asString(item.label).trim() ||
            asString(item.name).trim() ||
            `返回${index + 1}`,
          text: normalizeAssistPreviewText(item.text),
          ...sourceOrigin(item),
        }))
    : [];
  return {
    summary:
      asString(executionBreakdown.summary).trim() ||
      (calls.length ? `${calls.length} 次调用` : "本步无调用"),
    calls,
    orphanResults,
    empty: !calls.length && !orphanResults.length,
  };
}

export function buildExecutionPrompt({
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
  criteriaText = DEFAULT_EXECUTION_CRITERIA_TEXT,
  materials,
  executionBreakdown,
  inputBreakdown,
  stepOutput,
  stepBackground,
  system = DEFAULT_EXECUTION_SYSTEM,
  userTemplate = DEFAULT_EXECUTION_USER_TEMPLATE,
} = {}) {
  const background =
    stepBackground ||
    materials?.stepBackground ||
    summarizeStepBackground({ inputBreakdown, stepOutput });
  const summary = withStepBackground(
    materials || summarizeExecutionMaterials(executionBreakdown || {}),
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
    criteriaText: asString(criteriaText).trim() || DEFAULT_EXECUTION_CRITERIA_TEXT,
  });
  const variables = {
    ...context,
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    stepBackgroundJson: formatStepBackgroundJson(background),
    executionSummary: summary.summary || "（无）",
    executionCallsJson: JSON.stringify(summary.calls ?? [], null, 2),
    orphanResultsJson: JSON.stringify(summary.orphanResults ?? [], null, 2),
  };
  const user = fillTemplate(userTemplate, variables);
  return {
    system: fillTemplate(asString(system).trim() || DEFAULT_EXECUTION_SYSTEM, variables),
    user,
    variables,
  };
}

export function parseExecutionResult(raw) {
  return parseAssistVerdict(raw, {
    nodeId: "H4",
    allowNa: false,
    requireSelectionFault: false,
    schemaVersion: ASSIST_EXECUTION_SCHEMA_VERSION,
  });
}

export function applyExecutionAssistToForm(result) {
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

export function readExecutionPromptConfig(storage) {
  return readVersionedPromptConfig(storage, ASSIST_EXECUTION_PROMPT_KEY, {
    system: DEFAULT_EXECUTION_SYSTEM,
    userTemplate: DEFAULT_EXECUTION_USER_TEMPLATE,
    schemaVersion: ASSIST_EXECUTION_SCHEMA_VERSION,
    minStoredVersion: ASSIST_CHECKS_SCHEMA_VERSION,
  });
}

export function writeExecutionPromptConfig(storage, { system, userTemplate }) {
  writeVersionedPromptConfig(storage, ASSIST_EXECUTION_PROMPT_KEY, {
    system,
    userTemplate,
    schemaVersion: ASSIST_EXECUTION_SCHEMA_VERSION,
  });
}

export function restoreExecutionPromptConfig(storage) {
  storage.removeItem(ASSIST_EXECUTION_PROMPT_KEY);
  return readExecutionPromptConfig(storage);
}
