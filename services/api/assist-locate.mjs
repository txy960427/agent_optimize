import {compileAssistSettingsPrompt,assistValueFingerprint} from "@agent-optimize/shared/assist-settings.mjs";
import { prepareSourceBundle, bindSourcePrompt, resolveSourceReferences, mockSourceReferences } from "@agent-optimize/shared/assist-sources.mjs";
import {
  buildLocatePrompt,
  summarizeTracesForAssist,
  normalizeLocateIssue,
  parseLocateResult,
  requireLocateIssue,
} from '@agent-optimize/shared/assist-locate-trace.mjs';
import {
  buildLocateStepPrompt,
  parseLocateStepResult,
  summarizeStepsForAssist,
} from '@agent-optimize/shared/assist-locate-step.mjs';
import {
  buildGatePrompt,
  parseGateResult,
  summarizeGateMaterials,
} from '@agent-optimize/shared/assist-gate.mjs';
import {
  buildDecisionPrompt,
  parseDecisionResult,
  summarizeDecisionMaterials,
} from '@agent-optimize/shared/assist-decision.mjs';
import {
  buildAssemblyPrompt,
  parseAssemblyResult,
  summarizeAssemblyMaterials,
} from '@agent-optimize/shared/assist-assembly.mjs';
import {
  buildSelectionPrompt,
  parseSelectionResult,
  summarizeSelectionMaterials,
} from '@agent-optimize/shared/assist-selection.mjs';
import {
  buildToolSelectionPrompt,
  parseToolSelectionResult,
  summarizeToolSelectionMaterials,
} from '@agent-optimize/shared/assist-tool-selection.mjs';
import {
  buildExecutionPrompt,
  parseExecutionResult,
  summarizeExecutionMaterials,
} from '@agent-optimize/shared/assist-execution.mjs';
import {
  buildHistoryPrompt,
  parseHistoryResult,
  summarizeHistoryMaterials,
} from '@agent-optimize/shared/assist-history.mjs';
import {
  buildHistoryActionPrompt,
  mockHistoryActionCompletion,
  parseHistoryActionResult,
  summarizeHistoryActionMaterials,
} from '@agent-optimize/shared/assist-history-action.mjs';
import {
  buildToolRuntimePrompt,
  mockToolRuntimeCompletion,
  parseToolRuntimeResult,
  summarizeToolRuntimeMaterials,
} from '@agent-optimize/shared/assist-tool-runtime.mjs';
import {
  buildEnvironmentPrompt,
  parseEnvironmentResult,
  summarizeEnvironmentMaterials,
} from '@agent-optimize/shared/assist-environment.mjs';

function configuredNodePrompt(config,nodeId,legacy) {
  return config.assist?.settings ? compileAssistSettingsPrompt(config.assist.settings,nodeId,{referenceMode:config.assist.referenceMode??config.assist.settings.common.referenceMode}) : legacy;
}
function promptSnapshot(prompt,config,materials) {
  return {...prompt, configRevision:config.assist?.configRevision??null, model:config.assist?.model??null,
    materialFingerprint:assistValueFingerprint(materials)};
}

export function mockLocateCompletion({ issue = '', traces = [] }) {
  const firstErrorIndex = traces.findIndex((trace) => Number(trace.errorCount ?? 0) > 0);
  const index = firstErrorIndex >= 0 ? firstErrorIndex : Math.max(0, traces.length - 1);
  const row = traces[index];
  if (!row) {
    return JSON.stringify({
      version: 1,
      tasks: [],
      selectedTaskId: null,
      candidates: [],
      focus: null,
      askUser: '当前会话没有可定位的 Trace。',
      notes: '',
    });
  }
  const traceIndex = index + 1;
  return JSON.stringify({
    version: 1,
    tasks: [
      {
        id: 'T1',
        title: '用户描述的相关任务',
        traceIndexes: traces.map((_, i) => i + 1),
        summary: String(issue || '按会话顺序排查'),
      },
    ],
    selectedTaskId: 'T1',
    candidates: [
      {
        rank: 1,
        traceIndex,
        traceId: row.id,
        role: 'first_unexpected',
        confidence: firstErrorIndex >= 0 ? 'medium' : 'low',
        reason:
          firstErrorIndex >= 0
            ? '按时间顺序，这是第一条带异常埋点的 Trace（mock）。'
            : '会话内没有 ERROR 埋点，mock 回落到较后一条供联调。',
        evidence: [
          `input: ${String(row.input ?? '').slice(0, 80)}`,
          `errorCount: ${Number(row.errorCount ?? 0)}`,
        ],
      },
    ],
    focus: { traceIndex, traceId: row.id, action: 'select_and_scroll' },
    askUser: null,
    notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
  });
}

function isAbortError(error) {
  return (
    error?.name === 'AbortError' ||
    error?.code === 20 ||
    /operation was aborted|aborted/i.test(String(error?.message ?? error ?? ''))
  );
}

function assistHostOf(baseUrl) {
  try {
    return baseUrl ? new URL(baseUrl).host : '未配置';
  } catch {
    return String(baseUrl || '未配置');
  }
}

export function isAssistNetworkError(error) {
  if (!error || isAbortError(error)) return false;
  const message = String(error?.message ?? error ?? '');
  const causeMessage = String(error?.cause?.message ?? '');
  const causeCode = String(error?.cause?.code ?? error?.code ?? '');
  return (
    error?.name === 'TypeError' ||
    /fetch failed|network|ECONNRESET|ENOTFOUND|ECONNREFUSED|EAI_AGAIN|CERT_|unable to verify/i.test(
      `${message} ${causeMessage} ${causeCode}`,
    )
  );
}

/** 把 Node/undici 的「fetch failed」收成可操作的中文说明（不回显密钥）。 */
export function describeAssistFetchFailure(error, baseUrl) {
  const host = assistHostOf(baseUrl);
  const cause = error?.cause;
  const detail = [cause?.code, cause?.message || (error?.message && error.message !== 'fetch failed' ? error.message : null)]
    .filter(Boolean)
    .join(' · ');
  return `无法连接辅助模型（${host}）${detail ? `：${detail}` : '：网络请求失败'}。请检查 ASSIST_LLM_BASE_URL 是否可达，或稍后重试。`;
}

export async function readChatCompletion(config, { system, user }) {
  if (config.assist?.mode === 'mock') {
    return { text: null, mock: true };
  }
  const baseUrl = config.assist.baseUrl;
  const endpoint = `${baseUrl}/chat/completions`;
  const timeoutMs = Number(config.assist.timeoutMs) > 0 ? Number(config.assist.timeoutMs) : 300000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const body = JSON.stringify({
    model: config.assist.model,
    ...(config.assist.temperature == null && config.assist.settings ? {} : {temperature:config.assist.temperature??0}),
    ...(config.assist.maxOutputTokens ? {max_tokens:config.assist.maxOutputTokens} : {}),
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
  });

  const attemptOnce = async () => {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.assist.apiKey}`,
      },
      body,
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = payload?.error?.message || payload?.message || `HTTP ${response.status}`;
      const error = new Error(`辅助模型调用失败：${message}`);
      error.statusCode = response.status === 401 || response.status === 403 ? 502 : 503;
      throw error;
    }
    const text = payload?.choices?.[0]?.message?.content;
    if (!text) {
      const error = new Error('辅助模型没有返回可解析的文本。');
      error.statusCode = 503;
      throw error;
    }
    return { text: String(text), mock: false, usage: payload.usage || null };
  };

  try {
    const retries=Number.isInteger(config.assist.retryCount)?config.assist.retryCount:1;
    for(let attempt=0;;attempt++){
      try{return await attemptOnce();}catch(error){
        if(attempt>=retries||isAbortError(error)||!isAssistNetworkError(error)||controller.signal.aborted)throw error;
        await new Promise(resolve=>setTimeout(resolve,400));
        if(controller.signal.aborted)throw error;
      }
    }
  } catch (error) {
    if (isAbortError(error)) {
      const timedOut = new Error(
        `辅助模型调用超时（${Math.round(timeoutMs / 1000)} 秒）。可在统一 AI 配置中检查地址、模型和超时，保存后重新加载。`,
      );
      timedOut.statusCode = 504;
      throw timedOut;
    }
    if (isAssistNetworkError(error)) {
      const wrapped = new Error(describeAssistFetchFailure(error, baseUrl));
      wrapped.statusCode = 503;
      wrapped.cause = error;
      throw wrapped;
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function locateSessionTrace({
  config,
  sessionId,
  issue,
  issueBrief,
  symptom,
  expected,
  traces,
  system,
  userTemplate,
  referenceMode,
  requestId,
  sourceContext = {},
  chat = readChatCompletion,
}) {
  if (!config?.assist?.configured) {
    return {
      ok: false,
      code: 'disabled',
      error: 'LLM辅助定位尚未配置。请在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL。',
    };
  }
  if (!sessionId) {
    return { ok: false, code: 'bad_request', error: '缺少 sessionId。' };
  }
  const text =
    normalizeLocateIssue(issueBrief) ||
    normalizeLocateIssue(issue) ||
    normalizeLocateIssue([symptom, expected].filter(Boolean).join('；'));
  const issueError = requireLocateIssue(text);
  if (issueError) {
    return { ok: false, code: 'bad_request', error: issueError };
  }
  if (!Array.isArray(traces) || traces.length === 0) {
    return { ok: false, code: 'not_found', error: '当前会话没有可定位的 Trace。' };
  }

  const sourceStarted = performance.now();
  const bundle = prepareSourceBundle({
    nodeId: "locate-trace", materials: { traces: summarizeTracesForAssist(traces,config.assist?.settings?.common.traceSummaryLimit) }, issueBrief: text,
    context: { ...sourceContext, sessionId }, requestId, mode: referenceMode || config.assist?.referenceMode,
  });
  const prompt = buildLocatePrompt({
    issue: bundle.issueBrief,
    sessionId,
    traces: bundle.materials.traces,
    ...configuredNodePrompt(config, "locate-trace", {system,userTemplate}),
    summaryLimit:config.assist?.settings?.common.traceSummaryLimit,
  });
  const boundPrompt = promptSnapshot(bindSourcePrompt(prompt, bundle,{instructionsIncluded:!!config.assist?.settings}),config,bundle.materials);
  const modelStarted = performance.now();
  const completion = await chat(config, boundPrompt);
  const modelMs = performance.now() - modelStarted;
  let raw =
    completion.mock
      ? mockLocateCompletion({ issue: text, traces })
      : completion.text;
  if (completion.mock && bundle.mode !== "off") raw = JSON.stringify(mockSourceReferences(JSON.parse(raw), bundle));
  const parsed = parseLocateResult(raw, traces);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw, prompt: boundPrompt };
  }
  const validationStarted = performance.now();
  const citationContext = resolveSourceReferences(parsed.value, bundle);
  const validationMs = performance.now() - validationStarted;
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    citationContext,
    prompt: boundPrompt,
    timings: { prepareMs: modelStarted - sourceStarted, modelMs, validationMs, totalMs: performance.now() - sourceStarted },
    usage: completion.usage || null,
    raw,
  };
}

export function mockLocateStepCompletion({ issue = '', steps = [] }) {
  const rows = summarizeStepsForAssist(steps);
  const firstErrorIndex = rows.findIndex((step) => Number(step.errorCount ?? 0) > 0);
  const backgroundIndex = rows.findIndex((step) =>
    /background|后台/i.test(`${step.name} ${step.toolNames.join(' ')} ${step.textPreview}`),
  );
  const index =
    backgroundIndex >= 0 ? backgroundIndex : firstErrorIndex >= 0 ? firstErrorIndex : Math.max(0, rows.length - 1);
  const row = rows[index];
  if (!row) {
    return JSON.stringify({
      version: 1,
      entryUsed: 'compare',
      candidates: [],
      focus: null,
      askUser: '当前 Trace 没有可定位的步骤。',
      notes: '',
    });
  }
  return JSON.stringify({
    version: 1,
    entryUsed: backgroundIndex >= 0 ? 'keyword' : firstErrorIndex >= 0 ? 'status' : 'compare',
    candidates: [
      {
        rank: 1,
        stepIndex: row.index,
        positionKey: row.positionKey,
        role: 'first_fault',
        confidence: 'medium',
        reason:
          backgroundIndex >= 0
            ? 'mock：命中后台打开相关步骤，作为联调推荐。'
            : firstErrorIndex >= 0
              ? 'mock：按异常状态入口，推荐首条带异常埋点的步骤。'
              : 'mock：无异常锚点，回落到较后步骤供联调。',
        evidence: [
          `name: ${row.name}`,
          `errorCount: ${row.errorCount}`,
          `issue: ${String(issue || '').slice(0, 60)}`,
        ],
      },
    ],
    focus: {
      stepIndex: row.index,
      positionKey: row.positionKey,
      action: 'select_and_scroll',
    },
    askUser: null,
    notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
  });
}

export async function locateTraceStep({
  config,
  traceId,
  issue,
  steps,
  requestPreview,
  outputPreview,
  system,
  userTemplate,
  referenceMode,
  requestId,
  sourceContext = {},
  chat = readChatCompletion,
}) {
  if (!config?.assist?.configured) {
    return {
      ok: false,
      code: 'disabled',
      error: 'LLM辅助定位尚未配置。请在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL。',
    };
  }
  if (!traceId) {
    return { ok: false, code: 'bad_request', error: '缺少 traceId。' };
  }
  const text = normalizeLocateIssue(issue);
  const issueError = requireLocateIssue(text);
  if (issueError) {
    return { ok: false, code: 'bad_request', error: issueError };
  }
  const summary = summarizeStepsForAssist(steps,config.assist?.settings?.common.stepSummaryLimit);
  if (!summary.length) {
    return { ok: false, code: 'not_found', error: '当前 Trace 没有可定位的步骤。' };
  }

  const sourceStarted = performance.now();
  const bundle = prepareSourceBundle({
    nodeId: "locate-step", materials: { steps: summary }, issueBrief: text,
    context: { ...sourceContext, traceId }, requestId, mode: referenceMode || config.assist?.referenceMode,
  });
  const prompt = buildLocateStepPrompt({
    issue: bundle.issueBrief,
    traceId,
    steps: bundle.materials.steps,
    requestPreview,
    outputPreview,
    ...configuredNodePrompt(config, "locate-step", {system,userTemplate}),
    summaryLimit:config.assist?.settings?.common.stepSummaryLimit,
  });
  const boundPrompt = promptSnapshot(bindSourcePrompt(prompt, bundle,{instructionsIncluded:!!config.assist?.settings}),config,bundle.materials);
  const modelStarted = performance.now();
  const completion = await chat(config, boundPrompt);
  const modelMs = performance.now() - modelStarted;
  let raw =
    completion.mock
      ? mockLocateStepCompletion({ issue: text, steps: summary })
      : completion.text;
  if (completion.mock && bundle.mode !== "off") raw = JSON.stringify(mockSourceReferences(JSON.parse(raw), bundle));
  const parsed = parseLocateStepResult(raw, summary);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw, prompt: boundPrompt };
  }
  const validationStarted = performance.now();
  const citationContext = resolveSourceReferences(parsed.value, bundle);
  const validationMs = performance.now() - validationStarted;
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    citationContext,
    prompt: boundPrompt,
    timings: { prepareMs: modelStarted - sourceStarted, modelMs, validationMs, totalMs: performance.now() - sourceStarted },
    usage: completion.usage || null,
    raw,
  };
}

export function mockGateCompletion({ issueBrief = '', materials = null } = {}) {
  return JSON.stringify({
    version: 2,
    decision: 'yes',
    reason: 'mock：材料摘要看起来齐全，建议选「是」；请人工核对。',
    selectionFault: null,
    askUser: null,
  });
}


export async function judgeGateInput({
  config,
  issueBrief,
  sessionId,
  traceId,
  stepLabel,
  stepIndex,
  stepCount,
  observationName,
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
  criteriaText,
  materials,
  breakdown,
  system,
  userTemplate,
  referenceMode,
  requestId,
  sourceContext = {},
  chat = readChatCompletion,
}) {
  if(config?.assist?.settings){const node=config.assist.settings.nodes["D1"];criteriaText=node.sections.find(s=>s.title==="怎么判断")?.text??node.sections.find(s=>s.title==="排查步骤")?.text??"";}
  if (!config?.assist?.configured) {
    return {
      ok: false,
      code: 'disabled',
      error: 'LLM辅助判断尚未配置。请在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL。',
    };
  }
  const text = normalizeLocateIssue(issueBrief);
  const issueError = requireLocateIssue(text);
  if (issueError) {
    return { ok: false, code: 'bad_request', error: issueError };
  }
  if (!traceId) {
    return { ok: false, code: 'bad_request', error: '缺少 traceId。' };
  }
  const summary = materials || summarizeGateMaterials(breakdown || {});
  const sourceStarted = performance.now();
  const bundle = prepareSourceBundle({
    nodeId: "D1", materials: summary, issueBrief: text, criteriaText,
    context: { ...sourceContext, sessionId, traceId, stepIndex, observationName },
    requestId, mode: referenceMode || config.assist?.referenceMode,
  });
  const prompt = buildGatePrompt({
    issueBrief: bundle.issueBrief,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    traceStepsJson,
    sessionNeighborsJson,
    cascadePriorJson,
    criteriaText: bundle.criteriaText,
    materials: bundle.materials,
    ...configuredNodePrompt(config, "D1", {system,userTemplate}),
  });
  const boundPrompt = promptSnapshot(bindSourcePrompt(prompt, bundle,{instructionsIncluded:!!config.assist?.settings}),config,bundle.materials);
  const modelStarted = performance.now();
  const completion = await chat(config, boundPrompt);
  const modelMs = performance.now() - modelStarted;
  let raw =
    completion.mock
      ? mockGateCompletion({ issueBrief: text, materials: summary })
      : completion.text;
  if (completion.mock && bundle.mode !== "off") raw = JSON.stringify(mockSourceReferences(JSON.parse(raw), bundle));
  const parsed = parseGateResult(raw);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw, prompt: boundPrompt };
  }
  const validationStarted = performance.now();
  const citationContext = resolveSourceReferences(parsed.value, bundle);
  const validationMs = performance.now() - validationStarted;
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    citationContext,
    timings: { prepareMs: modelStarted - sourceStarted, modelMs, validationMs, totalMs: performance.now() - sourceStarted },
    usage: completion.usage || null,
    raw,
    prompt: boundPrompt,
  };
}

export function mockDecisionCompletion({ issueBrief = '', materials = null } = {}) {
  const calls = materials?.decision?.calls ?? [];
  const used = materials?.stepUsedTools ?? [];
  const names = calls.map((call) => call.name).filter(Boolean);
  const looksBackground = [...names, ...used].some((name) => /background|后台/i.test(String(name)));
  const wantsForeground = /前台|打开/.test(String(issueBrief));
  if (wantsForeground && looksBackground) {
    return JSON.stringify({
      version: 2,
      decision: 'no',
      reason: 'mock：调用了后台打开类工具，与「应前台打开」不符，建议选「否」。',
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 2,
    decision: 'yes',
    reason: 'mock：本步决策看起来合理，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}


export async function judgeDecisionInput({
  config,
  issueBrief,
  sessionId,
  traceId,
  stepLabel,
  stepIndex,
  stepCount,
  observationName,
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
  criteriaText,
  materials,
  decisionBreakdown,
  system,
  userTemplate,
  referenceMode,
  requestId,
  sourceContext = {},
  chat = readChatCompletion,
}) {
  if(config?.assist?.settings){const node=config.assist.settings.nodes["D2"];criteriaText=node.sections.find(s=>s.title==="怎么判断")?.text??node.sections.find(s=>s.title==="排查步骤")?.text??"";}
  if (!config?.assist?.configured) {
    return {
      ok: false,
      code: 'disabled',
      error: 'LLM辅助判断尚未配置。请在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL。',
    };
  }
  const text = normalizeLocateIssue(issueBrief);
  const issueError = requireLocateIssue(text);
  if (issueError) {
    return { ok: false, code: 'bad_request', error: issueError };
  }
  if (!traceId) {
    return { ok: false, code: 'bad_request', error: '缺少 traceId。' };
  }
  const summary = materials || summarizeDecisionMaterials(decisionBreakdown || {});
  const sourceStarted = performance.now();
  const bundle = prepareSourceBundle({
    nodeId: "D2", materials: summary, issueBrief: text, criteriaText,
    context: { ...sourceContext, sessionId, traceId, stepIndex, observationName },
    requestId, mode: referenceMode || config.assist?.referenceMode,
  });
  const prompt = buildDecisionPrompt({
    issueBrief: bundle.issueBrief,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    traceStepsJson,
    sessionNeighborsJson,
    cascadePriorJson,
    criteriaText: bundle.criteriaText,
    materials: bundle.materials,
    ...configuredNodePrompt(config, "D2", {system,userTemplate}),
  });
  const boundPrompt = promptSnapshot(bindSourcePrompt(prompt, bundle,{instructionsIncluded:!!config.assist?.settings}),config,bundle.materials);
  const modelStarted = performance.now();
  const completion = await chat(config, boundPrompt);
  const modelMs = performance.now() - modelStarted;
  let raw =
    completion.mock
      ? mockDecisionCompletion({ issueBrief: text, materials: summary })
      : completion.text;
  if (completion.mock && bundle.mode !== "off") raw = JSON.stringify(mockSourceReferences(JSON.parse(raw), bundle));
  const parsed = parseDecisionResult(raw);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw, prompt: boundPrompt };
  }
  const validationStarted = performance.now();
  const citationContext = resolveSourceReferences(parsed.value, bundle);
  const validationMs = performance.now() - validationStarted;
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    citationContext,
    timings: { prepareMs: modelStarted - sourceStarted, modelMs, validationMs, totalMs: performance.now() - sourceStarted },
    usage: completion.usage || null,
    raw,
    prompt: boundPrompt,
  };
}

export function mockAssemblyCompletion({ issueBrief = '', materials = null } = {}) {
  const slots = materials?.assembly?.slots ?? [];
  const missing = slots.filter((slot) => slot && slot.filled === false);
  if (materials?.assembly?.specPending || missing.length) {
    return JSON.stringify({
      version: 2,
      decision: 'unknown',
      assembly: 'unknown',
      reason: 'mock：装配规范或必选块证据不足，建议选「不清楚」。',
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 2,
    decision: 'yes',
    assembly: 'yes',
    reason: 'mock：装配块可见且未见硬伤，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}


export async function judgeAssemblyInput({
  config,
  issueBrief,
  sessionId,
  traceId,
  stepLabel,
  stepIndex,
  stepCount,
  observationName,
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
  criteriaText,
  materials,
  breakdown,
  structure,
  system,
  userTemplate,
  referenceMode,
  requestId,
  sourceContext = {},
  chat = readChatCompletion,
}) {
  if(config?.assist?.settings){const node=config.assist.settings.nodes["H2"];criteriaText=node.sections.find(s=>s.title==="怎么判断")?.text??node.sections.find(s=>s.title==="排查步骤")?.text??"";}
  const assemblySpec=config?.assist?.settings?.nodes.H2.assemblySpecText;
  if(assemblySpec){const base=materials??summarizeAssemblyMaterials(breakdown||{},{structure});materials={...base,assembly:{...base.assembly,specText:assemblySpec,specPending:false,specOrigin:"configured_standard"}};}

  if (!config?.assist?.configured) {
    return {
      ok: false,
      code: 'disabled',
      error: 'LLM辅助判断尚未配置。请在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL。',
    };
  }
  const text = normalizeLocateIssue(issueBrief);
  const issueError = requireLocateIssue(text);
  if (issueError) {
    return { ok: false, code: 'bad_request', error: issueError };
  }
  if (!traceId) {
    return { ok: false, code: 'bad_request', error: '缺少 traceId。' };
  }
  const summary = materials || summarizeAssemblyMaterials(breakdown || {}, { structure });
  const sourceStarted = performance.now();
  const bundle = prepareSourceBundle({
    nodeId: "H2", materials: summary, issueBrief: text, criteriaText,
    context: { ...sourceContext, sessionId, traceId, stepIndex, observationName },
    requestId, mode: referenceMode || config.assist?.referenceMode,
  });
  const prompt = buildAssemblyPrompt({
    issueBrief: bundle.issueBrief,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    traceStepsJson,
    sessionNeighborsJson,
    cascadePriorJson,
    criteriaText: bundle.criteriaText,
    materials: bundle.materials,
    ...configuredNodePrompt(config, "H2", {system,userTemplate}),
  });
  const boundPrompt = promptSnapshot(bindSourcePrompt(prompt, bundle,{instructionsIncluded:!!config.assist?.settings}),config,bundle.materials);
  const modelStarted = performance.now();
  const completion = await chat(config, boundPrompt);
  const modelMs = performance.now() - modelStarted;
  let raw =
    completion.mock
      ? mockAssemblyCompletion({ issueBrief: text, materials: summary })
      : completion.text;
  if (completion.mock && bundle.mode !== "off") raw = JSON.stringify(mockSourceReferences(JSON.parse(raw), bundle));
  const parsed = parseAssemblyResult(raw);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw, prompt: boundPrompt };
  }
  const validationStarted = performance.now();
  const citationContext = resolveSourceReferences(parsed.value, bundle);
  const validationMs = performance.now() - validationStarted;
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    citationContext,
    timings: { prepareMs: modelStarted - sourceStarted, modelMs, validationMs, totalMs: performance.now() - sourceStarted },
    usage: completion.usage || null,
    raw,
    prompt: boundPrompt,
  };
}

export function mockSelectionCompletion({ issueBrief = '', materials = null } = {}) {
  const used = materials?.stepUsedTools ?? [];
  const catalog = (materials?.tools ?? []).map((item) => item.label).filter(Boolean);
  const unknown = used.filter((name) => catalog.length && !catalog.includes(name));
  if (unknown.length || (used.length > 1 && /前台|打开/.test(String(issueBrief)))) {
    return JSON.stringify({
      version: 2,
      decision: 'no',
      reason: 'mock：Skill 侧选用或点名工具链可疑，建议选「否」。',
      selectionFault: null,
      askUser: null,
    });
  }
  if (materials?.selection && materials.selection.hasSkill === false) {
    return JSON.stringify({
      version: 2,
      decision: 'na',
      reason: 'mock：未见 Skill 说明，本题不适用。',
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 2,
    decision: 'yes',
    reason: 'mock：选用看起来合理，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}


export async function judgeSelectionInput({
  config,
  issueBrief,
  sessionId,
  traceId,
  stepLabel,
  stepIndex,
  stepCount,
  observationName,
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
  criteriaText,
  materials,
  selectionBreakdown,
  system,
  userTemplate,
  referenceMode,
  requestId,
  sourceContext = {},
  chat = readChatCompletion,
}) {
  if(config?.assist?.settings){const node=config.assist.settings.nodes["H3"];criteriaText=node.sections.find(s=>s.title==="怎么判断")?.text??node.sections.find(s=>s.title==="排查步骤")?.text??"";}
  if (!config?.assist?.configured) {
    return {
      ok: false,
      code: 'disabled',
      error: 'LLM辅助判断尚未配置。请在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL。',
    };
  }
  const text = normalizeLocateIssue(issueBrief);
  const issueError = requireLocateIssue(text);
  if (issueError) {
    return { ok: false, code: 'bad_request', error: issueError };
  }
  if (!traceId) {
    return { ok: false, code: 'bad_request', error: '缺少 traceId。' };
  }
  const summary = materials || summarizeSelectionMaterials(selectionBreakdown || {});
  const sourceStarted = performance.now();
  const bundle = prepareSourceBundle({
    nodeId: "H3", materials: summary, issueBrief: text, criteriaText,
    context: { ...sourceContext, sessionId, traceId, stepIndex, observationName },
    requestId, mode: referenceMode || config.assist?.referenceMode,
  });
  const prompt = buildSelectionPrompt({
    issueBrief: bundle.issueBrief,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    traceStepsJson,
    sessionNeighborsJson,
    cascadePriorJson,
    criteriaText: bundle.criteriaText,
    materials: bundle.materials,
    ...configuredNodePrompt(config, "H3", {system,userTemplate}),
  });
  const boundPrompt = promptSnapshot(bindSourcePrompt(prompt, bundle,{instructionsIncluded:!!config.assist?.settings}),config,bundle.materials);
  const modelStarted = performance.now();
  const completion = await chat(config, boundPrompt);
  const modelMs = performance.now() - modelStarted;
  let raw =
    completion.mock
      ? mockSelectionCompletion({ issueBrief: text, materials: summary })
      : completion.text;
  if (completion.mock && bundle.mode !== "off") raw = JSON.stringify(mockSourceReferences(JSON.parse(raw), bundle));
  const parsed = parseSelectionResult(raw);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw, prompt: boundPrompt };
  }
  const validationStarted = performance.now();
  const citationContext = resolveSourceReferences(parsed.value, bundle);
  const validationMs = performance.now() - validationStarted;
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    citationContext,
    timings: { prepareMs: modelStarted - sourceStarted, modelMs, validationMs, totalMs: performance.now() - sourceStarted },
    usage: completion.usage || null,
    raw,
    prompt: boundPrompt,
  };
}

export function mockToolSelectionCompletion({ issueBrief = '', materials = null } = {}) {
  const used = materials?.stepUsedTools ?? [];
  const empty = !!materials?.selection?.empty;
  if (empty || !used.length) {
    return JSON.stringify({
      version: 2,
      decision: 'na',
      reason: 'mock：本步无直连工具调用，本题不适用。',
      selectionFault: null,
      askUser: null,
    });
  }
  const catalog = (materials?.tools ?? []).map((item) => item.label).filter(Boolean);
  const unknown = used.filter((name) => catalog.length && !catalog.includes(name));
  if (unknown.length || /前台|打开/.test(String(issueBrief))) {
    return JSON.stringify({
      version: 2,
      decision: 'no',
      reason: 'mock：直连工具选用或顺序可疑，建议选「否」。',
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 2,
    decision: 'yes',
    reason: 'mock：直连工具选用可见且与目录自洽，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}

export async function judgeToolSelectionInput({
  config,
  issueBrief,
  sessionId,
  traceId,
  stepLabel,
  stepIndex,
  stepCount,
  observationName,
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
  criteriaText,
  materials,
  selectionBreakdown,
  system,
  userTemplate,
  referenceMode,
  requestId,
  sourceContext = {},
  chat = readChatCompletion,
}) {
  if (config?.assist?.settings) {
    const node = config.assist.settings.nodes["HT"];
    criteriaText =
      node?.sections?.find((s) => s.title === "怎么判断")?.text ??
      node?.sections?.find((s) => s.title === "排查步骤")?.text ??
      "";
  }
  if (!config?.assist?.configured) {
    return {
      ok: false,
      code: 'disabled',
      error: 'LLM辅助判断尚未配置。请在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL。',
    };
  }
  const text = normalizeLocateIssue(issueBrief);
  const issueError = requireLocateIssue(text);
  if (issueError) {
    return { ok: false, code: 'bad_request', error: issueError };
  }
  if (!traceId) {
    return { ok: false, code: 'bad_request', error: '缺少 traceId。' };
  }
  const summary = materials || summarizeToolSelectionMaterials(selectionBreakdown || {});
  const sourceStarted = performance.now();
  const bundle = prepareSourceBundle({
    nodeId: "HT", materials: summary, issueBrief: text, criteriaText,
    context: { ...sourceContext, sessionId, traceId, stepIndex, observationName },
    requestId, mode: referenceMode || config.assist?.referenceMode,
  });
  const prompt = buildToolSelectionPrompt({
    issueBrief: bundle.issueBrief,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    traceStepsJson,
    sessionNeighborsJson,
    cascadePriorJson,
    criteriaText: bundle.criteriaText,
    materials: bundle.materials,
    ...configuredNodePrompt(config, "HT", {system,userTemplate}),
  });
  const boundPrompt = promptSnapshot(bindSourcePrompt(prompt, bundle,{instructionsIncluded:!!config.assist?.settings}),config,bundle.materials);
  const modelStarted = performance.now();
  const completion = await chat(config, boundPrompt);
  const modelMs = performance.now() - modelStarted;
  let raw =
    completion.mock
      ? mockToolSelectionCompletion({ issueBrief: text, materials: summary })
      : completion.text;
  if (completion.mock && bundle.mode !== "off") raw = JSON.stringify(mockSourceReferences(JSON.parse(raw), bundle));
  const parsed = parseToolSelectionResult(raw);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw, prompt: boundPrompt };
  }
  const validationStarted = performance.now();
  const citationContext = resolveSourceReferences(parsed.value, bundle);
  const validationMs = performance.now() - validationStarted;
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    citationContext,
    timings: { prepareMs: modelStarted - sourceStarted, modelMs, validationMs, totalMs: performance.now() - sourceStarted },
    usage: completion.usage || null,
    raw,
    prompt: boundPrompt,
  };
}

export function mockExecutionCompletion({ issueBrief = '', materials = null } = {}) {
  return JSON.stringify({
    version: 2,
    decision: 'yes',
    reason: 'mock：执行返回可见，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}


export async function judgeExecutionInput({
  config,
  issueBrief,
  sessionId,
  traceId,
  stepLabel,
  stepIndex,
  stepCount,
  observationName,
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
  criteriaText,
  materials,
  executionBreakdown,
  system,
  userTemplate,
  referenceMode,
  requestId,
  sourceContext = {},
  chat = readChatCompletion,
}) {
  if(config?.assist?.settings){const node=config.assist.settings.nodes["H4"];criteriaText=node.sections.find(s=>s.title==="怎么判断")?.text??node.sections.find(s=>s.title==="排查步骤")?.text??"";}
  if (!config?.assist?.configured) {
    return {
      ok: false,
      code: 'disabled',
      error: 'LLM辅助判断尚未配置。请在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL。',
    };
  }
  const text = normalizeLocateIssue(issueBrief);
  const issueError = requireLocateIssue(text);
  if (issueError) {
    return { ok: false, code: 'bad_request', error: issueError };
  }
  if (!traceId) {
    return { ok: false, code: 'bad_request', error: '缺少 traceId。' };
  }
  const summary = materials || summarizeExecutionMaterials(executionBreakdown || {});
  const sourceStarted = performance.now();
  const bundle = prepareSourceBundle({
    nodeId: "H4", materials: summary, issueBrief: text, criteriaText,
    context: { ...sourceContext, sessionId, traceId, stepIndex, observationName },
    requestId, mode: referenceMode || config.assist?.referenceMode,
  });
  const prompt = buildExecutionPrompt({
    issueBrief: bundle.issueBrief,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    traceStepsJson,
    sessionNeighborsJson,
    cascadePriorJson,
    criteriaText: bundle.criteriaText,
    materials: bundle.materials,
    ...configuredNodePrompt(config, "H4", {system,userTemplate}),
  });
  const boundPrompt = promptSnapshot(bindSourcePrompt(prompt, bundle,{instructionsIncluded:!!config.assist?.settings}),config,bundle.materials);
  const modelStarted = performance.now();
  const completion = await chat(config, boundPrompt);
  const modelMs = performance.now() - modelStarted;
  let raw =
    completion.mock
      ? mockExecutionCompletion({ issueBrief: text, materials: summary })
      : completion.text;
  if (completion.mock && bundle.mode !== "off") raw = JSON.stringify(mockSourceReferences(JSON.parse(raw), bundle));
  const parsed = parseExecutionResult(raw);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw, prompt: boundPrompt };
  }
  const validationStarted = performance.now();
  const citationContext = resolveSourceReferences(parsed.value, bundle);
  const validationMs = performance.now() - validationStarted;
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    citationContext,
    timings: { prepareMs: modelStarted - sourceStarted, modelMs, validationMs, totalMs: performance.now() - sourceStarted },
    usage: completion.usage || null,
    raw,
    prompt: boundPrompt,
  };
}

export function mockHistoryCompletion({ issueBrief = '', materials = null } = {}) {
  return JSON.stringify({
    version: 2,
    decision: 'yes',
    reason: 'mock：历史材料可对照或本步可不依赖历史，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}


export async function judgeHistoryInput({
  config,
  issueBrief,
  sessionId,
  traceId,
  stepLabel,
  stepIndex,
  stepCount,
  observationName,
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
  criteriaText,
  materials,
  historyBreakdown,
  system,
  userTemplate,
  referenceMode,
  requestId,
  sourceContext = {},
  chat = readChatCompletion,
}) {
  if(config?.assist?.settings){const node=config.assist.settings.nodes["H1"];criteriaText=node.sections.find(s=>s.title==="怎么判断")?.text??node.sections.find(s=>s.title==="排查步骤")?.text??"";}
  if (!config?.assist?.configured) {
    return {
      ok: false,
      code: 'disabled',
      error: 'LLM辅助判断尚未配置。请在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL。',
    };
  }
  const text = normalizeLocateIssue(issueBrief);
  const issueError = requireLocateIssue(text);
  if (issueError) {
    return { ok: false, code: 'bad_request', error: issueError };
  }
  if (!traceId) {
    return { ok: false, code: 'bad_request', error: '缺少 traceId。' };
  }
  const summary = materials || summarizeHistoryMaterials(historyBreakdown || {});
  const sourceStarted = performance.now();
  const bundle = prepareSourceBundle({
    nodeId: "H1", materials: summary, issueBrief: text, criteriaText,
    context: { ...sourceContext, sessionId, traceId, stepIndex, observationName },
    requestId, mode: referenceMode || config.assist?.referenceMode,
  });
  const prompt = buildHistoryPrompt({
    issueBrief: bundle.issueBrief,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    traceStepsJson,
    sessionNeighborsJson,
    cascadePriorJson,
    criteriaText: bundle.criteriaText,
    materials: bundle.materials,
    ...configuredNodePrompt(config, "H1", {system,userTemplate}),
  });
  const boundPrompt = promptSnapshot(bindSourcePrompt(prompt, bundle,{instructionsIncluded:!!config.assist?.settings}),config,bundle.materials);
  const modelStarted = performance.now();
  const completion = await chat(config, boundPrompt);
  const modelMs = performance.now() - modelStarted;
  let raw =
    completion.mock
      ? mockHistoryCompletion({ issueBrief: text, materials: summary })
      : completion.text;
  if (completion.mock && bundle.mode !== "off") raw = JSON.stringify(mockSourceReferences(JSON.parse(raw), bundle));
  const parsed = parseHistoryResult(raw);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw, prompt: boundPrompt };
  }
  const validationStarted = performance.now();
  const citationContext = resolveSourceReferences(parsed.value, bundle);
  const validationMs = performance.now() - validationStarted;
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    citationContext,
    timings: { prepareMs: modelStarted - sourceStarted, modelMs, validationMs, totalMs: performance.now() - sourceStarted },
    usage: completion.usage || null,
    raw,
    prompt: boundPrompt,
  };
}

export function mockEnvironmentCompletion({ issueBrief = '', materials = null } = {}) {
  return JSON.stringify({
    version: 2,
    decision: 'unknown',
    reason: 'mock：环境材料不足时默认证据不足，不能默认通过。',
    selectionFault: null,
    askUser: null,
  });
}


export async function judgeEnvironmentInput({
  config,
  issueBrief,
  sessionId,
  traceId,
  stepLabel,
  stepIndex,
  stepCount,
  observationName,
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
  criteriaText,
  materials,
  environmentRecords,
  system,
  userTemplate,
  referenceMode,
  requestId,
  sourceContext = {},
  chat = readChatCompletion,
}) {
  if(config?.assist?.settings){const node=config.assist.settings.nodes["E1"];criteriaText=node.sections.find(s=>s.title==="怎么判断")?.text??node.sections.find(s=>s.title==="排查步骤")?.text??"";}
  if (!config?.assist?.configured) {
    return {
      ok: false,
      code: 'disabled',
      error: 'LLM辅助判断尚未配置。请在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL。',
    };
  }
  const text = normalizeLocateIssue(issueBrief);
  const issueError = requireLocateIssue(text);
  if (issueError) {
    return { ok: false, code: 'bad_request', error: issueError };
  }
  if (!traceId) {
    return { ok: false, code: 'bad_request', error: '缺少 traceId。' };
  }
  const summary = materials || summarizeEnvironmentMaterials(environmentRecords || []);
  const sourceStarted = performance.now();
  const bundle = prepareSourceBundle({
    nodeId: "E1", materials: summary, issueBrief: text, criteriaText,
    context: { ...sourceContext, sessionId, traceId, stepIndex, observationName },
    requestId, mode: referenceMode || config.assist?.referenceMode,
  });
  const prompt = buildEnvironmentPrompt({
    issueBrief: bundle.issueBrief,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    traceStepsJson,
    sessionNeighborsJson,
    cascadePriorJson,
    criteriaText: bundle.criteriaText,
    materials: bundle.materials,
    ...configuredNodePrompt(config, "E1", {system,userTemplate}),
  });
  const boundPrompt = promptSnapshot(bindSourcePrompt(prompt, bundle,{instructionsIncluded:!!config.assist?.settings}),config,bundle.materials);
  const modelStarted = performance.now();
  const completion = await chat(config, boundPrompt);
  const modelMs = performance.now() - modelStarted;
  let raw =
    completion.mock
      ? mockEnvironmentCompletion({ issueBrief: text, materials: summary })
      : completion.text;
  if (completion.mock && bundle.mode !== "off") raw = JSON.stringify(mockSourceReferences(JSON.parse(raw), bundle));
  const parsed = parseEnvironmentResult(raw);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw, prompt: boundPrompt };
  }
  const validationStarted = performance.now();
  const citationContext = resolveSourceReferences(parsed.value, bundle);
  const validationMs = performance.now() - validationStarted;
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    citationContext,
    timings: { prepareMs: modelStarted - sourceStarted, modelMs, validationMs, totalMs: performance.now() - sourceStarted },
    usage: completion.usage || null,
    raw,
    prompt: boundPrompt,
  };
}

export async function judgeHistoryActionInput({
  config,
  issueBrief,
  sessionId,
  traceId,
  stepLabel,
  stepIndex,
  stepCount,
  observationName,
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
  criteriaText,
  materials,
  historyActionBreakdown,
  system,
  userTemplate,
  referenceMode,
  requestId,
  sourceContext = {},
  chat = readChatCompletion,
}) {
  if (config?.assist?.settings) {
    const node = config.assist.settings.nodes["H1A"];
    criteriaText =
      node.sections.find((s) => s.title === "怎么判断")?.text ??
      node.sections.find((s) => s.title === "排查步骤")?.text ??
      "";
  }
  if (!config?.assist?.configured) {
    return {
      ok: false,
      code: "disabled",
      error:
        "LLM辅助判断尚未配置。请在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL。",
    };
  }
  const text = normalizeLocateIssue(issueBrief);
  const issueError = requireLocateIssue(text);
  if (issueError) {
    return { ok: false, code: "bad_request", error: issueError };
  }
  if (!traceId) {
    return { ok: false, code: "bad_request", error: "缺少 traceId。" };
  }
  const summary =
    materials || summarizeHistoryActionMaterials(historyActionBreakdown || {});
  const sourceStarted = performance.now();
  const bundle = prepareSourceBundle({
    nodeId: "H1A",
    materials: summary,
    issueBrief: text,
    criteriaText,
    context: { ...sourceContext, sessionId, traceId, stepIndex, observationName },
    requestId,
    mode: referenceMode || config.assist?.referenceMode,
  });
  const prompt = buildHistoryActionPrompt({
    issueBrief: bundle.issueBrief,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    traceStepsJson,
    sessionNeighborsJson,
    cascadePriorJson,
    criteriaText: bundle.criteriaText,
    materials: bundle.materials,
    ...configuredNodePrompt(config, "H1A", { system, userTemplate }),
  });
  const boundPrompt = promptSnapshot(
    bindSourcePrompt(prompt, bundle, {
      instructionsIncluded: !!config.assist?.settings,
    }),
    config,
    bundle.materials,
  );
  const modelStarted = performance.now();
  const completion = await chat(config, boundPrompt);
  const modelMs = performance.now() - modelStarted;
  let raw = completion.mock
    ? mockHistoryActionCompletion({ materials: summary })
    : completion.text;
  if (completion.mock && bundle.mode !== "off")
    raw = JSON.stringify(mockSourceReferences(JSON.parse(raw), bundle));
  const parsed = parseHistoryActionResult(raw);
  if (!parsed.ok) {
    return {
      ok: false,
      code: "parse_error",
      error: parsed.error,
      raw,
      prompt: boundPrompt,
    };
  }
  const validationStarted = performance.now();
  const citationContext = resolveSourceReferences(parsed.value, bundle);
  const validationMs = performance.now() - validationStarted;
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    citationContext,
    timings: {
      prepareMs: modelStarted - sourceStarted,
      modelMs,
      validationMs,
      totalMs: performance.now() - sourceStarted,
    },
    usage: completion.usage || null,
    raw,
    prompt: boundPrompt,
  };
}

export async function judgeToolRuntimeInput({
  config,
  issueBrief,
  sessionId,
  traceId,
  stepLabel,
  stepIndex,
  stepCount,
  observationName,
  traceStepsJson = [],
  sessionNeighborsJson = [],
  cascadePriorJson = [],
  criteriaText,
  materials,
  toolRuntimeBreakdown,
  system,
  userTemplate,
  referenceMode,
  requestId,
  sourceContext = {},
  chat = readChatCompletion,
}) {
  if (config?.assist?.settings) {
    const node = config.assist.settings.nodes["H4E"];
    criteriaText =
      node.sections.find((s) => s.title === "怎么判断")?.text ??
      node.sections.find((s) => s.title === "排查步骤")?.text ??
      "";
  }
  if (!config?.assist?.configured) {
    return {
      ok: false,
      code: "disabled",
      error:
        "LLM辅助判断尚未配置。请在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL。",
    };
  }
  const text = normalizeLocateIssue(issueBrief);
  const issueError = requireLocateIssue(text);
  if (issueError) {
    return { ok: false, code: "bad_request", error: issueError };
  }
  if (!traceId) {
    return { ok: false, code: "bad_request", error: "缺少 traceId。" };
  }
  const summary =
    materials || summarizeToolRuntimeMaterials(toolRuntimeBreakdown || {});
  const sourceStarted = performance.now();
  const bundle = prepareSourceBundle({
    nodeId: "H4E",
    materials: summary,
    issueBrief: text,
    criteriaText,
    context: { ...sourceContext, sessionId, traceId, stepIndex, observationName },
    requestId,
    mode: referenceMode || config.assist?.referenceMode,
  });
  const prompt = buildToolRuntimePrompt({
    issueBrief: bundle.issueBrief,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    traceStepsJson,
    sessionNeighborsJson,
    cascadePriorJson,
    criteriaText: bundle.criteriaText,
    materials: bundle.materials,
    ...configuredNodePrompt(config, "H4E", { system, userTemplate }),
  });
  const boundPrompt = promptSnapshot(
    bindSourcePrompt(prompt, bundle, {
      instructionsIncluded: !!config.assist?.settings,
    }),
    config,
    bundle.materials,
  );
  const modelStarted = performance.now();
  const completion = await chat(config, boundPrompt);
  const modelMs = performance.now() - modelStarted;
  let raw = completion.mock
    ? mockToolRuntimeCompletion({ materials: summary })
    : completion.text;
  if (completion.mock && bundle.mode !== "off")
    raw = JSON.stringify(mockSourceReferences(JSON.parse(raw), bundle));
  const parsed = parseToolRuntimeResult(raw);
  if (!parsed.ok) {
    return {
      ok: false,
      code: "parse_error",
      error: parsed.error,
      raw,
      prompt: boundPrompt,
    };
  }
  const validationStarted = performance.now();
  const citationContext = resolveSourceReferences(parsed.value, bundle);
  const validationMs = performance.now() - validationStarted;
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    citationContext,
    timings: {
      prepareMs: modelStarted - sourceStarted,
      modelMs,
      validationMs,
      totalMs: performance.now() - sourceStarted,
    },
    usage: completion.usage || null,
    raw,
    prompt: boundPrompt,
  };
}

function bodyLimit() {
  const raw = process.env.ASSIST_BODY_LIMIT_BYTES;
  if (raw == null || raw === '') return 8_000_000;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1024) {
    const error = new Error('ASSIST_BODY_LIMIT_BYTES 必须是不小于 1024 的整数。');
    error.statusCode = 500;
    throw error;
  }
  return value;
}

// 节点材料按全文送入，默认 8MB；可用 ASSIST_BODY_LIMIT_BYTES 调整。
export async function readRequestBody(req, limit = bodyLimit()) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) {
      const error = new Error('请求体过大。');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString('utf8').trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const error = new Error('请求体必须是 JSON。');
    error.statusCode = 400;
    throw error;
  }
}
