/** Shared citation protocol. No provider API or browser storage dependency. */
export const CITATION_VERSION = 1;
export const REFERENCE_MODES = ["short_quote", "source_only", "off"];
const str = value => value == null ? "" : String(value);
let sequence = 0;
const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${++sequence}`;
const metadata = new Set(["sourceId", "fieldSourceIds", "fieldOrigins", "rulesOrigins", "sourcePath", "observationId", "origin", "id", "key", "empty", "usedInStep", "usedInRound"]);

export function sourceOrigin(item) {
  return {
    ...(item?.sourcePath ? { sourcePath: String(item.sourcePath) } : {}),
    ...(item?.observationId ? { observationId: String(item.observationId) } : {}),
  };
}

export function callFieldOrigins(call) {
  return Object.fromEntries([
    ["argsText", call?.sourcePath], ["catalogText", call?.catalog?.sourcePath],
    ["catalogNote", call?.catalog?.sourcePath], ["resultText", call?.result?.sourcePath],
  ].filter(([,path]) => !!path));
}

export function sourceText(value) {
  if (value == null) return "";
  if (typeof value !== "object") return str(value);
  if (Array.isArray(value)) return value.map(sourceText).join("\n\n");
  return Object.entries(value).filter(([key]) => !metadata.has(key))
    .map(([key, item]) => `${key}:\n${sourceText(item)}`).join("\n");
}

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return `${(h >>> 0).toString(16)}-${text.length}`;
}

function classify(path, item, nodeId) {
  if (path === "taskFeedback") return ["task_feedback", "mixed", "任务与反馈"];
  if (path === "assembly") return ["assembly", "mixed", "装配结构与规范"];
  if (path === "assembly.specText") return ["rule", "specification", "装配规范"];
  if (path === "decision") return ["model_decision", "actual", "本步模型决策"];
  if (path === "selection") return ["capability_selection", "actual", "本步能力选用"];
  if (path === "summary") return ["collection", "derived", "当前提供记录的范围"];
  if (/^traces\.\d+$/.test(path)) return ["trace_summary", "actual", "Trace 摘要"];
  if (/^steps\.\d+$/.test(path)) return ["step_summary", "actual", "步骤摘要"];
  if (/tools\.\d+$/.test(path)) return [item?.kind === "skill" ? "skill_spec" : "tool_spec", "specification", "能力说明"];
  if (/calls\.\d+$/.test(path)) return ["tool_call", "actual", "实际调用"];
  if (/argsText$/.test(path)) return ["tool_args", "actual", "调用参数"];
  if (/catalog(Text|Note)$/.test(path)) return ["tool_spec", "specification", "工具说明"];
  if (/resultText$/.test(path)) return ["tool_result", "actual", "工具返回"];
  if (/rules/.test(path)) return ["rule", "specification", "系统规则"];
  if (/history|earlierTurns|priorSteps/.test(path)) return ["history", "actual", "历史材料"];
  if (/knowledge/.test(path)) return ["retrieval", "actual", "检索材料"];
  if (/taskState/.test(path)) return ["state", "actual", "任务状态"];
  if (nodeId === "E1") return ["environment", "actual", "运行记录"];
  if (/task/.test(path)) return ["task", "expectation", "任务与反馈"];
  return ["material", "actual", "本步材料"];
}

export function prepareSourceBundle({ nodeId = "", materials = {}, issueBrief = "", criteriaText, context = {}, requestId, mode = "short_quote" } = {}) {
  mode = REFERENCE_MODES.includes(mode) ? mode : "short_quote";
  const bundle = { version: CITATION_VERSION, nodeId, requestId: requestId || uid(), snapshotId: uid(), mode, sources: [], materials: structuredClone(materials), issueBrief, criteriaText };
  if (mode === "off") return bundle;
  function register(value, path, parentId, origin = {}) {
    const text = sourceText(value);
    if (!text.trim()) return null;
    const namespace = bundle.snapshotId.replace(/[^a-zA-Z0-9]/g, "").slice(-12);
    const sourceId = `R${namespace}_${String(bundle.sources.length + 1).padStart(4, "0")}`;
    const [kind, role, label] = classify(path, value, nodeId);
    const name = typeof value === "object" && value ? value.label || value.name || value.title : "";
    const entry = {
      sourceId, parentId: parentId || undefined, kind, role,
      title: `${label}${name ? ` · ${name}` : ""}`, text,
      origin: { ...context, ...origin, path: value?.sourcePath || origin.path || path,
        ...(value?.observationId ? { observationId: value.observationId } : {}) },
      sourceFingerprint: context.sourceFingerprint || "", contentHash: hash(text),
      coverage: kind.endsWith("summary") ? "summary" : "provided",
    };
    if (kind === "trace_summary") entry.origin.traceId = value.id;
    if (kind === "step_summary") entry.origin.positionKey = value.positionKey;
    bundle.sources.push(entry);
    return sourceId;
  }
  function visit(value, path, parentId) {
    if (Array.isArray(value)) return value.map((item, i) => visit(item, `${path}.${i}`, parentId));
    if (value && typeof value === "object") {
      const isRecord = /(?:tools|history|knowledge|taskState|items|calls|priorSteps|earlierTurns|entries|traces|steps|orphanResults)\.\d+$/.test(path)
        || /^(decision|selection|assembly|taskFeedback|stepBackground)$/.test(path)
        || /\.task$/.test(path)
        || /\.stepOutput$/.test(path);
      const id = isRecord ? register(value, path, parentId) : null;
      const next = {};
      const fields = {};
      for (const [key, item] of Object.entries(value)) {
        if (metadata.has(key)) { next[key] = structuredClone(item); continue; }
        if (typeof item === "string" && /^(argsText|resultText|catalogText|catalogNote)$/.test(key) && item.trim()) {
          const fieldId = register(item, `${path}.${key}`, id || parentId, { path: value.fieldOrigins?.[key] || `${value.sourcePath || path}.${key}` });
          next[key] = item;
          if (fieldId) fields[key] = fieldId;
        } else if (typeof item === "object") next[key] = visit(item, `${path}.${key}`, id || parentId);
        else next[key] = item;
      }
      if (id) next.sourceId = id;
      if (Object.keys(fields).length) next.fieldSourceIds = fields;
      return next;
    }
    if (typeof value === "string" && value.trim() && (/^rules\.\d+$/.test(path) || /^(decision\.reply|summary|assembly\.specText)$/.test(path))) {
      const ruleOrigin = /^rules\.\d+$/.test(path) ? materials.rulesOrigins?.[Number(path.split(".")[1])] : undefined;
      const id = register(value, path, parentId, ruleOrigin?.sourcePath ? {path:ruleOrigin.sourcePath} : {});
      return `[${id}] ${value}`;
    }
    return value;
  }
  bundle.materials = Object.fromEntries(Object.entries(materials).map(([key, value]) => [key, visit(value, key)]));
  if (issueBrief) {
    const id = register(issueBrief, "task.request");
    bundle.issueBrief = `[${id}] ${issueBrief}`;
  }
  if (criteriaText) {
    const id = register(criteriaText, "rules.criteria");
    bundle.criteriaText = `[${id}] ${criteriaText}`;
  }
  return bundle;
}

export const DEFAULT_SOURCE_REFERENCE_RULES = '只引用本次 User 中实际提供并带编号的材料，通常选择 1～3 条关键依据。引用原文时逐字摘录完整判据句，建议 60～150 字；引用整份材料可用 null。证据不足时不补造引用。';
export function sourceReferenceInstructions(nodeId,mode,{includeGuidance=true}={}) {
  if(mode==="off")return "";
  return `# ${includeGuidance?"来源引用说明":"来源引用协议（只读）"}\n材料正文前的 [R…_0001] 是本次材料编号，不是 Trace 或步骤 id。${nodeId.startsWith("locate")?"每个 candidate":"结果对象"}增加 references 数组，每项形如 {"sourceId":"材料编号","quote":"逐字原文或 null"}。${includeGuidance?DEFAULT_SOURCE_REFERENCE_RULES:""}${mode==="source_only"?"本次只选材料编号，quote 一律为 null。":"quote 必须为逐字原文或 null。"}证据不足可以 references=[]。定位节点输出 version=2；判断节点输出 version=3，保留本节点原有输出字段。`;
}
export function bindSourcePrompt(prompt,bundle,{instructionsIncluded=false}={}) {
  if(bundle.mode==="off")return prompt;
  const visibleIds=new Set(Array.from(prompt.user.matchAll(/(?:"|\[)(R[a-zA-Z0-9_]{4,})(?:"|\])/g),match=>match[1]));
  bundle.sources=bundle.sources.filter(source=>visibleIds.has(source.sourceId));
  if(instructionsIncluded)return prompt;
  return {...prompt,system:prompt.system+"\n\n"+sourceReferenceInstructions(bundle.nodeId,bundle.mode)};
}

export function parseSourceReferences(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return [{ sourceId: "", quote: "", invalid: true }];
  return value.map(item => item && typeof item.sourceId === "string" && (item.quote === null || typeof item.quote === "string")
    ? { sourceId: item.sourceId.trim(), quote: item.quote }
    : { sourceId: str(item?.sourceId), quote: "", invalid: true });
}

function findAll(text, query) {
  const ranges = [];
  if (!query) return ranges;
  let from = 0, start;
  while ((start = text.indexOf(query, from)) !== -1) {
    ranges.push({ start, end: start + query.length });
    from = start + query.length;
  }
  return ranges;
}

function normalizeWhitespace(text) {
  let value = "";
  const starts = [], ends = [];
  for (let i = 0; i < text.length;) {
    const start = i;
    if (/\s/.test(text[i])) {
      while (i < text.length && /\s/.test(text[i])) i++;
      value += " "; starts.push(start); ends.push(i);
    } else { value += text[i]; starts.push(i); ends.push(++i); }
  }
  return { value, starts, ends };
}

export function matchSourceQuote(text, quote) {
  if (quote === null) return { status: "source_only", ranges: [] };
  if (typeof quote !== "string" || !quote.trim()) return { status: "quote_unmatched", ranges: [] };
  const ranges = findAll(text, quote);
  if (ranges.length) return { status: ranges.length > 1 ? "multiple_matches" : "matched", ranges };
  const normalized = normalizeWhitespace(text);
  const query = normalizeWhitespace(quote).value.trim();
  const hits = findAll(normalized.value, query);
  return hits.length ? { status: "normalized", ranges: hits.map(r => ({ start: normalized.starts[r.start], end: normalized.ends[r.end - 1] })) }
    : { status: "quote_unmatched", ranges: [] };
}

export function resolveSourceReferences(result, bundle) {
  const base = { version: CITATION_VERSION, requestId: bundle.requestId, snapshotId: bundle.snapshotId, mode: bundle.mode, state: "ready", sources: [], resolutions: [], groups: [] };
  if (bundle.mode === "off") return base;
  const sources = new Map(bundle.sources.map(s => [s.sourceId, s]));
  const included = new Set();
  const include = source => {
    if (!source || included.has(source.sourceId)) return;
    included.add(source.sourceId); base.sources.push(source);
    include(sources.get(source.parentId));
  };
  const subjects = Array.isArray(result.candidates) ? result.candidates : [result];
  subjects.forEach((subject, index) => {
    const candidateIndex = Array.isArray(result.candidates) ? index : undefined;
    const refs = parseSourceReferences(subject.references);
    const expectedVersion = bundle.nodeId.startsWith("locate") ? 2 : 3;
    let state = refs === undefined ? (Number(result.version ?? expectedVersion) < expectedVersion ? "legacy" : "needs_review") : refs.length ? "ready" : "needs_review";
    for (const ref of refs || []) {
      const source = sources.get(ref.sourceId);
      const match = source && !ref.invalid ? matchSourceQuote(source.text, ref.quote) : { status: "invalid_source", ranges: [] };
      if (match.status === "invalid_source" || match.status === "quote_unmatched") state = "needs_review";
      include(source);
      base.resolutions.push({ sourceId: ref.sourceId, quote: ref.quote, candidateIndex, ...match });
    }
    if (result.askUser || subject.askUser || subject.decision === "unknown") state = "pending";
    base.groups.push({ candidateIndex, state });
  });
  if (result.askUser) base.state = "pending";
  else if (base.groups.some(g => g.state === "needs_review")) base.state = "needs_review";
  else if (base.groups.some(g => g.state === "legacy")) base.state = "legacy";
  else if (base.groups.some(g => g.state === "pending") || !subjects.length) base.state = "pending";
  return base;
}

export function canApplyCitations(context, candidateIndex) {
  if (!context) return false;
  if (context.mode === "off") return true;
  return (candidateIndex === undefined ? context.state : context.groups?.find(g => g.candidateIndex === candidateIndex)?.state) === "ready";
}

export function stripCitationBodies(context) {
  return { ...context, sources: context.sources.map(({ text, ...source }) => source) };
}

export function citationsForCandidate(context, candidateIndex) {
  if (!context) return undefined;
  const group = context.groups.find(item => item.candidateIndex === candidateIndex);
  const resolutions = context.resolutions.filter(ref => ref.candidateIndex === candidateIndex);
  const ids = new Set(resolutions.map(ref => ref.sourceId));
  for (const source of context.sources) if (ids.has(source.sourceId) && source.parentId) ids.add(source.parentId);
  return { ...context, snapshotId: `${context.snapshotId}:candidate:${candidateIndex}`, state: group?.state || "needs_review",
    groups: group ? [group] : [], resolutions, sources: context.sources.filter(source => ids.has(source.sourceId)) };
}

export function mockSourceReferences(result, bundle) {
  const pick = (subject) => {
    const relevant = bundle.sources.filter(source => !["expectation", "specification"].includes(source.role)
      && (!subject.traceId || source.origin.traceId === subject.traceId)
      && (!subject.positionKey || source.origin.positionKey === subject.positionKey));
    const source = relevant[0] || bundle.sources[0];
    return source ? [{ sourceId: source.sourceId, quote: null }] : [];
  };
  if (Array.isArray(result.candidates)) return { ...result, version: 2, candidates: result.candidates.map(candidate => ({ ...candidate, references: pick(candidate) })) };
  return { ...result, version: 3, references: result.decision === "unknown" || result.askUser ? [] : pick(result) };
}
