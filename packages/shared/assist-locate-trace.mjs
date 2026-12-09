import {locateEnvelopeError} from "./assist-locator-contract.mjs";
import {normalizeAssistEvidenceText} from './assist-preview-text.mjs';
import {fillAssistTemplate as fillTemplate} from "./assist-template.mjs";
import { parseSourceReferences } from "./assist-sources.mjs";
export const ASSIST_LOCATE_PROMPT_KEY = "agent-tuning-assist-locate-prompt";
export const ASSIST_LOCATE_SCHEMA_VERSION = 2;
const SUMMARY_LIMIT = 180;

export const DEFAULT_LOCATE_SYSTEM = `你是协助用户排查的助手：根据「要查的问题」（哪里不对、期望怎样），在同一智能体运行 Session 里，按时间顺序阅读 Trace 摘要，先找出相关任务段，再标出该段里「第一条不符合预期」的 Trace。本步只做 Session 级定位，单条 Trace 内部步骤留给下一步。

材料里形如 [R…_0001] 的标记是「材料编号」，引用依据时填进 references.sourceId；它不是 Trace id。

# 概念

### 任务段
任务段 = 用户在一段连续对话里想完成的同一件事。
切分依据（按优先级）：
1. 用户请求意图切换（例如从「查当前选中」变成「打开对象」）
2. 主题 / 对象切换（同一意图但对象明显换了，可视为新任务段）
3. 工具族或页面目标明显切换
同一句话的重复追问、纠正、确认，通常仍属同一任务段。

### 不符合预期
相对用户问题里的期望（若只写了现象、没写期望，则相对该任务段里更早仍可接受的结果），这条 Trace 的结果开始偏了。
常见表现：
- 回复与期望字段 / 结论不一致
- 该成功却失败、空返回、答非所问
- 同问法下前面几条还可接受，从某一条开始变坏
首条偏离标 first_unexpected；其后连锁问题标 later_cascade；相关但不是第一处的标 related。

# 排查步骤

1. 切分任务段  
   通读全部 Trace 摘要，切成 T1、T2…，写清每段覆盖哪些 traceIndex，以及一段话摘要。

2. 锚定用户要查的任务  
   用「要查的问题」匹配最相关的任务段，写入 selectedTaskId。  
   两个任务都像时：askUser 只问一句澄清，focus 置 null。

3. 在该任务段内找第一条不符合预期的 Trace  
   严格按时间 / 序号从早到晚看。  
   找到第一处偏离后：
   - candidates[0].role = first_unexpected
   - focus 指向它
   - 若后面还有连锁问题，最多再附 2 条 related / later_cascade
   依据只能来自摘要里真实出现的信息。

4. 结束  
   - 能定位：输出 focus + candidates  
   - 不能定位：askUser 问一句，focus = null，candidates 可为空

# 示例

输入摘要（示意）：
- #1 用户：当前选中项是什么 → 回复：当前没有选中
- #2 用户：当前选中项是什么 → 回复：选中 1 条，ID=2064
- #3 用户：打开这个对象 → 回复：已打开
- #4 用户：当前选中项是什么 → 回复：选中错误的项 / 出现异常

要查的问题：后来查选中不对，应返回当前真实选中

正确：
- 任务段 T1=#1,#2,#4（查选中）；T2=#3（打开对象）
- selectedTaskId=T1
- first_unexpected=#4（#1/#2 尚可接受，#4 才是第一处偏离）

# 易错点
- 把整段 Session 当成一个任务
- 直接推最后一条，或只看报错次数最多的一条
- 忽略用户问题，跑去查无关任务段（如上例的「打开对象」）

# 输出格式

- 只输出一个 JSON 对象（不加说明文字或代码围栏）
- traceIndex 从 1 开始，与摘要里的 index 一致；traceId 原样回传输入中的 id
- candidates 最多 3 条；拿不准时优先 askUser
- JSON 形状：

{
  "version": 2,
  "tasks": [
    { "id": "T1", "title": "任务短标题", "traceIndexes": [1, 2], "summary": "一段话说明这段在做什么" }
  ],
  "selectedTaskId": "T1",
  "candidates": [
    {
      "rank": 1,
      "traceIndex": 4,
      "traceId": "…",
      "role": "first_unexpected",
      "confidence": "high|medium|low",
      "reason": "为什么它是第一条偏离",
      "evidence": ["摘要里可核对的依据1", "依据2"]
    }
  ],
  "focus": { "traceIndex": 4, "traceId": "…", "action": "select_and_scroll" },
  "askUser": null,
  "notes": "可选补充"
}

字段约定：
- role 只能是 first_unexpected / related / later_cascade
- 需要澄清时：askUser 为字符串，focus 为 null
- 不需要澄清时：askUser 为 null，focus 指向首条偏离`;

export const DEFAULT_LOCATE_USER_TEMPLATE = `## 要查的问题
{{issue}}

## Session
- sessionId：{{sessionId}}
- traceCount：{{n}}

## Traces 摘要
{{traces_summary_json}}`;

export function normalizeLocateIssue(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

export function requireLocateIssue(value) {
  return normalizeLocateIssue(value)
    ? ""
    : "请填写要查的问题：哪里不对，以及你期望怎样。";
}

function clip(value, limit = SUMMARY_LIMIT) {
  const text = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  return text.length > limit ? text.slice(0, limit) + "…" : text;
}

export function summarizeTracesForAssist(traces = [], limit = SUMMARY_LIMIT) {
  // 定位只靠序号、id、输入输出；时间/耗时/埋点数对本步帮助小，不进摘要以减负
  return traces.map((trace, index) => {
    const input=normalizeAssistEvidenceText(trace.input).replace(/\s+/g,' ').trim();
    const output=normalizeAssistEvidenceText(trace.output).replace(/\s+/g,' ').trim();
    return ({
    index: index + 1,
    id: trace.id,
    ...(trace.sourceId ? { sourceId: trace.sourceId } : {}),
    input: clip(input, limit),
    output: clip(output, limit),
    coverage:'summary',
    truncation:{input:!!trace.truncation?.input||input.length>limit,output:!!trace.truncation?.output||output.length>limit,limit},
  });});
}

export function extractJsonObject(text) {
  if (text == null) return null;
  const source = String(text).trim();
  if (!source) return null;
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(source);
  const candidate = (fenced ? fenced[1] : source).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1));
  } catch {
    return null;
  }
}

function asString(value) {
  return value == null ? "" : String(value);
}

function normalizeTask(task) {
  if (!task || typeof task !== "object") return null;
  const id = asString(task.id).trim();
  if (!id) return null;
  const indexes = Array.isArray(task.traceIndexes)
    ? task.traceIndexes.map((item) => Number(item)).filter((item) => Number.isInteger(item) && item > 0)
    : [];
  return {
    id,
    title: asString(task.title).trim() || id,
    traceIndexes: indexes,
    summary: asString(task.summary).trim(),
  };
}

function normalizeCandidate(candidate) {
  if (!candidate || typeof candidate !== "object") return null;
  const traceIndex = Number(candidate.traceIndex);
  if (!Number.isInteger(traceIndex) || traceIndex < 1) return null;
  const role = asString(candidate.role).trim() || "related";
  return {
    rank: Number(candidate.rank) || 99,
    traceIndex,
    traceId: asString(candidate.traceId).trim(),
    role,
    confidence: asString(candidate.confidence).trim() || "medium",
    reason: asString(candidate.reason).trim(),
    ...(candidate.references === undefined ? {} : { references: parseSourceReferences(candidate.references) }),
    evidence: Array.isArray(candidate.evidence)
      ? candidate.evidence.map((item) => asString(item).trim()).filter(Boolean)
      : [],
  };
}

function matchTrace(traces, traceId, traceIndex) {
  if (traceId) {
    const byId = traces.find((trace) => trace.id === traceId);
    if (byId) {
      return {
        traceId: byId.id,
        traceIndex: traces.findIndex((trace) => trace.id === byId.id) + 1,
      };
    }
  }
  if (Number.isInteger(traceIndex) && traceIndex >= 1 && traceIndex <= traces.length) {
    const row = traces[traceIndex - 1];
    return { traceId: row.id, traceIndex };
  }
  return null;
}

export function parseLocateResult(raw, traces = []) {
  const data = typeof raw === "string" ? extractJsonObject(raw) : raw;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "模型返回无法解析为 JSON 对象。" };
  }
  const envelopeError=locateEnvelopeError(data,traces,"trace");
  if(envelopeError)return {ok:false,error:envelopeError};
  const version = Number(data.version) || ASSIST_LOCATE_SCHEMA_VERSION;
  const tasks = Array.isArray(data.tasks) ? data.tasks.map(normalizeTask).filter(Boolean) : [];
  const candidates = Array.isArray(data.candidates)
    ? data.candidates.map(normalizeCandidate).filter(Boolean).sort((a, b) => a.rank - b.rank)
    : [];
  const askUser = data.askUser == null || data.askUser === "" ? null : asString(data.askUser).trim();
  const notes = asString(data.notes).trim();
  const selectedTaskId =
    data.selectedTaskId == null || data.selectedTaskId === ""
      ? null
      : asString(data.selectedTaskId).trim();

  let focus = null;
  if (data.focus && typeof data.focus === "object") {
    const matched = matchTrace(traces, asString(data.focus.traceId).trim(), Number(data.focus.traceIndex));
    if (!matched) {
      return { ok: false, error: "模型返回的 focus 无法对应到当前会话的 Trace 列表。" };
    }
    focus = {
      ...matched,
      action: asString(data.focus.action).trim() || "select_and_scroll",
    };
  } else if (!askUser && candidates[0]) {
    const matched = matchTrace(traces, candidates[0].traceId, candidates[0].traceIndex);
    if (!matched) {
      return { ok: false, error: "模型返回的候选 Trace 无法对应到当前会话的 Trace 列表。" };
    }
    focus = { ...matched, action: "select_and_scroll" };
  }

  const resolvedCandidates = [];
  for (const candidate of candidates) {
    const matched = matchTrace(traces, candidate.traceId, candidate.traceIndex);
    if (!matched) {
      return { ok: false, error: "模型返回的候选 Trace 无法对应到当前会话的 Trace 列表。" };
    }
    resolvedCandidates.push({ ...candidate, ...matched });
  }

  return {
    ok: true,
    value: {
      version,
      tasks,
      selectedTaskId,
      candidates: resolvedCandidates,
      focus,
      askUser,
      notes,
    },
  };
}

export function resolveLocateFocus(result, traces = []) {
  if (!result || result.askUser) return null;
  if (result.focus?.traceId) {
    const matched = matchTrace(traces, result.focus.traceId, result.focus.traceIndex);
    if (!matched) return null;
    return {
      traceId: matched.traceId,
      traceIndex: matched.traceIndex,
      action: result.focus.action || "select_and_scroll",
    };
  }
  const first = result.candidates?.[0];
  if (!first) return null;
  const matched = matchTrace(traces, first.traceId, first.traceIndex);
  if (!matched) return null;
  return { ...matched, action: "select_and_scroll" };
}


export function buildLocatePrompt({
  issue,
  symptom,
  expected,
  sessionId,
  traces = [],
  summaryLimit = SUMMARY_LIMIT,
  system = DEFAULT_LOCATE_SYSTEM,
  userTemplate = DEFAULT_LOCATE_USER_TEMPLATE,
} = {}) {
  const summary = summarizeTracesForAssist(traces, summaryLimit);
  const text =
    normalizeLocateIssue(issue) ||
    normalizeLocateIssue([symptom, expected].filter(Boolean).join("；"));
  const variables = {
    issue: text || "（未填写）",
    // 兼容旧自定义模板里的 {{symptom}} / {{expected}}
    symptom: text || "（未填写）",
    expected: "",
    sessionId: asString(sessionId).trim() || "（未填写）",
    n: summary.length,
    traces_summary_json: JSON.stringify(summary, null, 2),
  };
  const user = fillTemplate(userTemplate, variables);
  return { system: fillTemplate(asString(system).trim() || DEFAULT_LOCATE_SYSTEM, variables), user, variables };
}

export function readLocatePromptConfig(storage) {
  try {
    const raw = storage?.getItem?.(ASSIST_LOCATE_PROMPT_KEY);
    if (!raw) {
      return {
        system: DEFAULT_LOCATE_SYSTEM,
        userTemplate: DEFAULT_LOCATE_USER_TEMPLATE,
        source: "default",
      };
    }
    const data = JSON.parse(raw);
    const system = asString(data.system).trim();
    const userTemplate = asString(data.userTemplate).trim();
    if (!system || !userTemplate) {
      return {
        system: DEFAULT_LOCATE_SYSTEM,
        userTemplate: DEFAULT_LOCATE_USER_TEMPLATE,
        source: "default",
      };
    }
    return { system, userTemplate, source: "local" };
  } catch {
    return {
      system: DEFAULT_LOCATE_SYSTEM,
      userTemplate: DEFAULT_LOCATE_USER_TEMPLATE,
      source: "default",
    };
  }
}

export function writeLocatePromptConfig(storage, { system, userTemplate }) {
  storage.setItem(
    ASSIST_LOCATE_PROMPT_KEY,
    JSON.stringify({
      system: asString(system),
      userTemplate: asString(userTemplate),
      updatedAt: new Date().toISOString(),
    }),
  );
}

export function restoreLocatePromptConfig(storage) {
  storage.removeItem(ASSIST_LOCATE_PROMPT_KEY);
  return readLocatePromptConfig(storage);
}
