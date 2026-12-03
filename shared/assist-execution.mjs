import {
  extractJsonObject,
  normalizeLocateIssue,
  requireLocateIssue,
} from "./assist-locate-trace.mjs";

export { extractJsonObject, normalizeLocateIssue, requireLocateIssue };

export const ASSIST_EXECUTION_PROMPT_KEY = "agent-tuning-assist-execution-prompt";
export const ASSIST_EXECUTION_SCHEMA_VERSION = 1;
const SUMMARY_LIMIT = 220;

export const DEFAULT_EXECUTION_CRITERIA_TEXT = `1. 约定：对照工具说明/约定，本次入参与返回是否落在约定内。
2. 执行：意图中的名称与入参，是否被改写、未执行、重复执行或对不上返回。
3. 可用性：返回结构/报错是否可供下游使用；约定内应成功却失败 → 倾向否。
边界：不复审该不该选（留给 H3）；不因「选错工具但执行成功」判否；输入/装配问题不在此判。`;

export const DEFAULT_EXECUTION_SYSTEM = `你是「判断节点 · 工具是否按约定完成执行并返回」辅助助手（H4）。
用户已定位到某条 Trace 的某一步。前置默认：调用意图已确认（或本步只核执行）。

当前唯一要答：工具是否按约定完成执行并返回？
你的工作不是重审「该不该选这个工具」，也不是评模型话术，而是：对照「问题与预期」与本步执行材料，给出可直接填入界面的建议。

# 排查 SOP

## 概念

### 唯一结论
工具是否按约定完成执行并返回？
- yes = 是：执行与返回符合工具约定；意图与执行对齐
- no = 否：约定内应成功却失败；返回不符约定；错误不可用；执行侧错误改写请求
- unknown = 不清楚：无执行观测，或无法与调用意图对齐
- na = 不适用：本步无工具调用、无需核执行（极少）

### 三判据（必须都看）
1. 约定：相对工具说明/约定，入参与返回是否合法、完整
2. 执行：意图中的名称/入参 vs 实际执行是否被改参、换名、未执行、重复执行
3. 可用性：返回字段/结构是否满足下游；报错是否可解释

口诀：只问「执行层有没有按约定做完并返回」；不问该不该选。

### 本节点与前后边界（必守）
属于本节点（可因此判 no）：
- 工具约定内应成功，却失败/超时/空返回且说明不可用
- 返回结构/字段明显不符约定，下游无法用
- 执行层相对意图被错误改参、换名、未执行、莫名重复
- 包装/路由层改坏请求导致违约（若材料可见）

不属于本节点（不要因此判 no）：
- **该不该选、选错能力**（留给 H3 选用；本节点假定意图已定）
- 工具说明源文写差但执行已按该说明完成 → 倾向 yes（源内容/选用另案）
- 输入缺材料、装配问题（H1/H2）
- 环境/权限/沙箱不可用（E1）；仅有业务结果不理想但执行符合约定 → 可为 yes，后续架构/模型另查

### 与 H3 打到「工具」的差别
- H3：调用意图 vs 源说明/目录（选错）
- H4：执行记录 vs 约定（做错/没做完/返回不可用）
若只是「不该选该工具」，H4 仍可能 yes。

### 材料（与界面一致）
1. 执行配对列表：每次调用的名称、入参摘要、工具说明摘要、返回/状态（returned|missing|empty）
2. 未配对返回（orphan）
3. 问题与预期；可选上游级联结论

只依据摘要里真实出现的信息；禁止编造未给出的返回或报错。
禁止用后续步骤或最终 Trace 输出倒推本步执行。

## 步骤
1. 读懂问题与预期（及上游级联结论，若有）。
2. 逐条看调用：意图入参 → 说明约定 → 返回状态。
3. 选定 decision（yes / no / unknown / na）。
4. 写 reason（写入判断依据）；evidence 最多 5 条，part 只能是 execution / catalog / issueBrief。
5. 拿不准：decision=unknown，或 askUser 只问一句。

## 示例（示意，勿当作本题事实）

例 A：选用已被确认为合理；工具按说明返回约定字段 → decision=yes  
例 B：入参符合约定，但返回报错且错误信息表明工具侧失败 → decision=no  
例 C：无任何执行返回、也无法对齐调用 → decision=unknown  
例 D：用户嫌「不该选这个工具」，但执行本身成功且符合说明 → decision=yes（选用问题归 H3）

# 输出约束
- 只输出一个 JSON 对象；不要 Markdown，不要代码围栏，不要 JSON 外的解释
- decision 只能是 yes / no / unknown / na
- confidence 只能是 high / medium / low
- evidence 最多 5 条；part 只能是 execution / catalog / issueBrief
- 需要追问时 askUser 为字符串，否则为 null
- JSON 形状：

{
  "version": 1,
  "decision": "no",
  "confidence": "medium",
  "checks": {
    "contract": { "ok": false, "note": "…" },
    "execution": { "ok": false, "note": "…" },
    "usability": { "ok": false, "note": "…" }
  },
  "evidence": [
    { "part": "execution", "ref": "call:1", "point": "…" }
  ],
  "reason": "一句话写入判断依据",
  "askUser": null,
  "notes": ""
}

灌入界面：decision→是/否/不适用/不清楚；reason→判断依据。`;

export const DEFAULT_EXECUTION_USER_TEMPLATE = `## 问题与预期
{{issueBrief}}

## 定位
- sessionId：{{sessionId}}
- traceId：{{traceId}}
- stepLabel：{{stepLabel}}
- stepIndex / stepCount：{{stepIndex}} / {{stepCount}}
- observationName：{{observationName}}

## 判断标准（界面原文）
{{criteriaText}}

## 执行摘要
{{executionSummary}}

## 执行配对（意图入参 · 说明 · 返回）
{{executionCallsJson}}

## 未配对返回
{{orphanResultsJson}}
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

/** 把 H4 左栏执行配对压成辅助摘要。 */
export function summarizeExecutionMaterials(executionBreakdown = {}, { limit = SUMMARY_LIMIT } = {}) {
  const calls = Array.isArray(executionBreakdown.calls)
    ? executionBreakdown.calls.map((call, index) => ({
        index: index + 1,
        name: asString(call.name).trim() || "未命名",
        argsText: clip(call.argsText, 160),
        catalogText: clip(call.catalog?.text, Math.max(limit, 200)),
        resultText: clip(call.result?.text, Math.max(limit, 200)),
        status: call.status === "returned" || call.status === "empty" || call.status === "missing"
          ? call.status
          : "missing",
      }))
    : [];
  const orphanResults = Array.isArray(executionBreakdown.orphanResults)
    ? executionBreakdown.orphanResults
        .filter((item) => item && !item.empty)
        .map((item, index) => ({
          index: index + 1,
          label: asString(item.label).trim() || asString(item.name).trim() || `返回${index + 1}`,
          text: clip(item.text, Math.max(limit, 200)),
        }))
    : [];
  return {
    summary: asString(executionBreakdown.summary).trim() || (calls.length ? `${calls.length} 次调用` : "本步无调用"),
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
  criteriaText = DEFAULT_EXECUTION_CRITERIA_TEXT,
  materials,
  executionBreakdown,
  system = DEFAULT_EXECUTION_SYSTEM,
  userTemplate = DEFAULT_EXECUTION_USER_TEMPLATE,
} = {}) {
  const summary = materials || summarizeExecutionMaterials(executionBreakdown || {});
  const user = fillTemplate(userTemplate, {
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    sessionId: asString(sessionId).trim() || "（未记录）",
    traceId: asString(traceId).trim() || "（未填写）",
    stepLabel: asString(stepLabel).trim() || "（未填写）",
    stepIndex: asString(stepIndex).trim() || "—",
    stepCount: asString(stepCount).trim() || "—",
    observationName: asString(observationName).trim() || "（未记录）",
    criteriaText: asString(criteriaText).trim() || DEFAULT_EXECUTION_CRITERIA_TEXT,
    executionSummary: summary.summary || "（无）",
    executionCallsJson: JSON.stringify(summary.calls ?? [], null, 2),
    orphanResultsJson: JSON.stringify(summary.orphanResults ?? [], null, 2),
  });
  return {
    system: asString(system).trim() || DEFAULT_EXECUTION_SYSTEM,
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
  const allowed = new Set(["execution", "catalog", "issueBrief"]);
  if (!allowed.has(part)) return null;
  const point = asString(item.point).trim();
  if (!point) return null;
  return {
    part,
    ref: asString(item.ref).trim(),
    point,
  };
}

export function parseExecutionResult(raw) {
  const data = typeof raw === "string" ? extractJsonObject(raw) : raw;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "模型返回无法解析为 JSON 对象。" };
  }
  const decision = asString(data.decision ?? data.execution).trim();
  if (!["yes", "no", "unknown", "na"].includes(decision)) {
    return { ok: false, error: "模型返回的 decision 无效（需要 yes / no / unknown / na）。" };
  }
  const confidenceRaw = asString(data.confidence).trim() || "medium";
  const confidence = ["high", "medium", "low"].includes(confidenceRaw) ? confidenceRaw : "medium";
  const checksSource = data.checks && typeof data.checks === "object" ? data.checks : {};
  const checks = {
    contract: normalizeCheck(checksSource.contract ?? checksSource.约定),
    execution: normalizeCheck(checksSource.execution ?? checksSource.exec),
    usability: normalizeCheck(checksSource.usability ?? checksSource.可用性),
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
      version: Number(data.version) || ASSIST_EXECUTION_SCHEMA_VERSION,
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
  try {
    const raw = storage?.getItem?.(ASSIST_EXECUTION_PROMPT_KEY);
    if (!raw) {
      return {
        system: DEFAULT_EXECUTION_SYSTEM,
        userTemplate: DEFAULT_EXECUTION_USER_TEMPLATE,
        source: "default",
      };
    }
    const data = JSON.parse(raw);
    const system = asString(data.system).trim();
    const userTemplate = asString(data.userTemplate).trim();
    if (!system || !userTemplate) {
      return {
        system: DEFAULT_EXECUTION_SYSTEM,
        userTemplate: DEFAULT_EXECUTION_USER_TEMPLATE,
        source: "default",
      };
    }
    return { system, userTemplate, source: "local" };
  } catch {
    return {
      system: DEFAULT_EXECUTION_SYSTEM,
      userTemplate: DEFAULT_EXECUTION_USER_TEMPLATE,
      source: "default",
    };
  }
}

export function writeExecutionPromptConfig(storage, { system, userTemplate }) {
  storage.setItem(
    ASSIST_EXECUTION_PROMPT_KEY,
    JSON.stringify({
      system: asString(system).trim(),
      userTemplate: asString(userTemplate).trim(),
    }),
  );
}

export function restoreExecutionPromptConfig(storage) {
  storage.removeItem(ASSIST_EXECUTION_PROMPT_KEY);
  return {
    system: DEFAULT_EXECUTION_SYSTEM,
    userTemplate: DEFAULT_EXECUTION_USER_TEMPLATE,
    source: "default",
  };
}
