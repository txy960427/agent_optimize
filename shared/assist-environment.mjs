import {
  extractJsonObject,
  normalizeLocateIssue,
  requireLocateIssue,
} from "./assist-locate-trace.mjs";

export { extractJsonObject, normalizeLocateIssue, requireLocateIssue };

export const ASSIST_ENVIRONMENT_PROMPT_KEY = "agent-tuning-assist-environment-prompt";
export const ASSIST_ENVIRONMENT_SCHEMA_VERSION = 1;
const SUMMARY_LIMIT = 220;

export const DEFAULT_ENVIRONMENT_CRITERIA_TEXT = `1. 条件：执行所需运行条件（权限、依赖、配置、沙箱）是否具备。
2. 观测：是否有足够环境/安全监测材料可对照；无材料不得默认通过。
3. 边界：不复审模型决策对错、不复审工具选用；工具侧约定内失败留给 H4。`;

export const DEFAULT_ENVIRONMENT_SYSTEM = `你是「判断节点 · 环境是否正常」辅助助手。
用户已定位到某条 Trace 的某一步。前置默认：本步模型决策已判为「是」。
当前唯一要答：环境是否正常？

你的工作不是重审决策或选用，而是：对照「问题与预期」与环境/安全监测材料，给出可直接填入界面的建议。

# 排查 SOP

## 概念

### 唯一结论
环境是否正常？
- yes = 是：可见材料表明运行条件与安全监测正常，足以支撑本步执行
- no = 否：权限不足、依赖缺失、沙箱/配置异常、安全拦截等环境侧问题
- unknown = 不清楚：无环境材料，或材料不足以判断（**不得默认 yes**）
- na = 不适用：本步明确不依赖外部环境核对（极少）

### 三判据（必须都看）
1. 条件：权限、依赖、配置、沙箱等是否具备
2. 观测：是否有可对照的环境/安全监测记录
3. 边界：不因「决策选错」或「工具约定内失败」单独判否

口诀：无材料不得默认通过；有材料才谈正常/异常。

### 本节点与前后边界（必守）
属于本节点（可因此判 no）：
- 权限拒绝、配额耗尽、沙箱不可用、关键配置缺失
- 安全监督拦截导致无法执行
- 环境侧超时/不可达且材料指向基础设施而非工具业务逻辑

不属于本节点（不要因此判 no）：
- 模型决策本身选错（D2）
- 工具选用意图错误（H3）
- 工具约定内应成功却失败、返回不可用（H4）
- 仅业务结果不理想但环境材料显示正常 → 可为 yes，后续架构另查

### 材料
1. 运行环境与安全监测记录列表（名称 + 文本）
2. 问题与预期

只依据摘要里真实出现的信息；禁止编造未给出的环境指标。
**材料为空 → 优先 decision=unknown**，reason 写清「无环境观测，不能默认通过」。

## 步骤
1. 读懂问题与预期。
2. 看环境材料有/无；有则逐条核对条件与安全监测。
3. 选定 decision（yes / no / unknown / na）。
4. 写 reason；evidence 最多 5 条，part 只能是 environment / issueBrief。
5. 拿不准或无材料：decision=unknown，或 askUser 只问一句。

## 示例（示意，勿当作本题事实）

例 A：材料空 → decision=unknown，reason 写「无环境观测，不能默认通过」  
例 B：材料显示权限拒绝 / 安全拦截 → decision=no  
例 C：材料显示依赖可用、无拦截 → decision=yes  
例 D：工具返回业务错误但环境材料正常 → decision=yes（执行问题归 H4）

# 输出约束
- 只输出一个 JSON 对象；不要 Markdown，不要代码围栏，不要 JSON 外的解释
- decision 只能是 yes / no / unknown / na
- confidence 只能是 high / medium / low
- evidence 最多 5 条；part 只能是 environment / issueBrief
- 需要追问时 askUser 为字符串，否则为 null
- JSON 形状：

{
  "version": 1,
  "decision": "unknown",
  "confidence": "low",
  "checks": {
    "condition": { "ok": null, "note": "…" },
    "observation": { "ok": false, "note": "…" },
    "boundary": { "ok": true, "note": "…" }
  },
  "evidence": [
    { "part": "environment", "ref": "empty", "point": "…" }
  ],
  "reason": "一句话写入判断依据",
  "askUser": null,
  "notes": ""
}

灌入界面：decision→是/否/不适用/不清楚；reason→判断依据。`;

export const DEFAULT_ENVIRONMENT_USER_TEMPLATE = `## 问题与预期
{{issueBrief}}

## 定位
- sessionId：{{sessionId}}
- traceId：{{traceId}}
- stepLabel：{{stepLabel}}
- stepIndex / stepCount：{{stepIndex}} / {{stepCount}}
- observationName：{{observationName}}

## 判断标准（界面原文）
{{criteriaText}}

## 运行环境与安全监测
{{environmentSummaryJson}}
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

/** 把 E1 环境记录压成辅助摘要。 */
export function summarizeEnvironmentMaterials(records = [], { limit = SUMMARY_LIMIT } = {}) {
  const items = Array.isArray(records)
    ? records
        .filter((item) => item && asString(item.text || item.name).trim())
        .map((item, index) => ({
          index: index + 1,
          name: asString(item.name || item.label).trim() || `环境${index + 1}`,
          text: clip(item.text, Math.max(limit, 200)),
          id: asString(item.id).trim(),
        }))
    : [];
  return {
    items,
    empty: !items.length,
  };
}

export function buildEnvironmentPrompt({
  issueBrief,
  sessionId = "",
  traceId = "",
  stepLabel = "",
  stepIndex = "",
  stepCount = "",
  observationName = "",
  criteriaText = DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
  materials,
  environmentRecords,
  system = DEFAULT_ENVIRONMENT_SYSTEM,
  userTemplate = DEFAULT_ENVIRONMENT_USER_TEMPLATE,
} = {}) {
  const summary = materials || summarizeEnvironmentMaterials(environmentRecords || []);
  const user = fillTemplate(userTemplate, {
    issueBrief: normalizeLocateIssue(issueBrief) || "（未填写）",
    sessionId: asString(sessionId).trim() || "（未记录）",
    traceId: asString(traceId).trim() || "（未填写）",
    stepLabel: asString(stepLabel).trim() || "（未填写）",
    stepIndex: asString(stepIndex).trim() || "—",
    stepCount: asString(stepCount).trim() || "—",
    observationName: asString(observationName).trim() || "（未记录）",
    criteriaText: asString(criteriaText).trim() || DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
    environmentSummaryJson: JSON.stringify(summary.items ?? [], null, 2),
  });
  return {
    system: asString(system).trim() || DEFAULT_ENVIRONMENT_SYSTEM,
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
  const allowed = new Set(["environment", "issueBrief"]);
  if (!allowed.has(part)) return null;
  const point = asString(item.point).trim();
  if (!point) return null;
  return {
    part,
    ref: asString(item.ref).trim(),
    point,
  };
}

export function parseEnvironmentResult(raw) {
  const data = typeof raw === "string" ? extractJsonObject(raw) : raw;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "模型返回无法解析为 JSON 对象。" };
  }
  const decision = asString(data.decision ?? data.environment).trim();
  if (!["yes", "no", "unknown", "na"].includes(decision)) {
    return { ok: false, error: "模型返回的 decision 无效（需要 yes / no / unknown / na）。" };
  }
  const confidenceRaw = asString(data.confidence).trim() || "medium";
  const confidence = ["high", "medium", "low"].includes(confidenceRaw) ? confidenceRaw : "medium";
  const checksSource = data.checks && typeof data.checks === "object" ? data.checks : {};
  const checks = {
    condition: normalizeCheck(checksSource.condition ?? checksSource.条件),
    observation: normalizeCheck(checksSource.observation ?? checksSource.观测),
    boundary: normalizeCheck(checksSource.boundary ?? checksSource.边界),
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
      version: Number(data.version) || ASSIST_ENVIRONMENT_SCHEMA_VERSION,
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

export function applyEnvironmentAssistToForm(result) {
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

export function readEnvironmentPromptConfig(storage) {
  try {
    const raw = storage?.getItem?.(ASSIST_ENVIRONMENT_PROMPT_KEY);
    if (!raw) {
      return {
        system: DEFAULT_ENVIRONMENT_SYSTEM,
        userTemplate: DEFAULT_ENVIRONMENT_USER_TEMPLATE,
        source: "default",
      };
    }
    const data = JSON.parse(raw);
    const system = asString(data.system).trim();
    const userTemplate = asString(data.userTemplate).trim();
    if (!system || !userTemplate) {
      return {
        system: DEFAULT_ENVIRONMENT_SYSTEM,
        userTemplate: DEFAULT_ENVIRONMENT_USER_TEMPLATE,
        source: "default",
      };
    }
    return { system, userTemplate, source: "local" };
  } catch {
    return {
      system: DEFAULT_ENVIRONMENT_SYSTEM,
      userTemplate: DEFAULT_ENVIRONMENT_USER_TEMPLATE,
      source: "default",
    };
  }
}

export function writeEnvironmentPromptConfig(storage, { system, userTemplate }) {
  storage.setItem(
    ASSIST_ENVIRONMENT_PROMPT_KEY,
    JSON.stringify({
      system: asString(system).trim(),
      userTemplate: asString(userTemplate).trim(),
    }),
  );
}

export function restoreEnvironmentPromptConfig(storage) {
  storage.removeItem(ASSIST_ENVIRONMENT_PROMPT_KEY);
  return {
    system: DEFAULT_ENVIRONMENT_SYSTEM,
    userTemplate: DEFAULT_ENVIRONMENT_USER_TEMPLATE,
    source: "default",
  };
}
