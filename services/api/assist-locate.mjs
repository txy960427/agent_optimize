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
  buildHarnessSpacePrompt,
  parseHarnessSpaceResult,
  summarizeHarnessSpaceMaterials,
} from '@agent-optimize/shared/assist-harness-space.mjs';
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
  buildExecutionPrompt,
  parseExecutionResult,
  summarizeExecutionMaterials,
} from '@agent-optimize/shared/assist-execution.mjs';
import {
  buildHistoryPrompt,
  parseHistoryResult,
  summarizeHistoryMaterials,
  summarizeRetrievalSide,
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

// —— 判断/定位公共骨架（十步单表驱动） ——
// 十步：配置覆盖判断标准 → 配置守卫 → 问题规范化与入参守卫（顺序按节点） → 材料摘要 →
// 来源捆绑 → 提示词构建 → 绑定+快照 → 调用+mock 分支 → 解析 → 引用+返回。
// 每节点差异收敛为一张规格（nodeId/守卫/材料摘要/构建/mock/解析/返回字段序）；
// 行为基线由 scripts/data/assist-locate-entry-parity.test.mjs 与提示词快照
// （measure-node-inputs --dump，12 节点 2627 条）钉死——改骨架不改行为。
const JUDGE_DISABLED_ERROR = 'LLM辅助判断尚未配置。请在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL。';
const LOCATE_DISABLED_ERROR = 'LLM辅助定位尚未配置。请在仓库根 .env 设置 ASSIST_LLM_MODE=mock，或配置 ASSIST_LLM_BASE_URL / ASSIST_LLM_API_KEY / ASSIST_LLM_MODEL。';

function criteriaTextFromSettings(config, nodeId) {
  const node = config.assist.settings.nodes[nodeId];
  return node.sections.find((s) => s.title === '怎么判断')?.text ?? node.sections.find((s) => s.title === '排查步骤')?.text ?? '';
}

// 判断节点共用：问题校验在前、traceId 在后（与原实现顺序一致）
function judgeValidate(input) {
  const text = normalizeLocateIssue(input.issueBrief);
  const issueError = requireLocateIssue(text);
  if (issueError) return { error: { ok: false, code: 'bad_request', error: issueError } };
  if (!input.traceId) return { error: { ok: false, code: 'bad_request', error: '缺少 traceId。' } };
  return { text };
}

// 判断节点共用：提示词构建的 13 个公共字段（默认值语义与原解构默认一致：仅 undefined 取默认）
function judgeBuildArgs(input, bundle) {
  return {
    issueBrief: bundle.issueBrief,
    sessionId: input.sessionId,
    traceId: input.traceId,
    stepLabel: input.stepLabel,
    stepIndex: input.stepIndex,
    stepCount: input.stepCount,
    observationName: input.observationName,
    traceStepsJson: input.traceStepsJson === undefined ? [] : input.traceStepsJson,
    sessionNeighborsJson: input.sessionNeighborsJson === undefined ? [] : input.sessionNeighborsJson,
    cascadePriorJson: input.cascadePriorJson === undefined ? [] : input.cascadePriorJson,
    criteriaText: bundle.criteriaText,
    materials: bundle.materials,
  };
}

// 判断节点共用的规格默认值（守卫文案/判断标准覆盖/校验/构建参数/来源上下文）
function judgeSpec(spec) {
  return {
    disabledMessage: JUDGE_DISABLED_ERROR,
    criteriaFromSettings: true,
    validate: judgeValidate,
    buildArgs: judgeBuildArgs,
    context: (input) => ({ ...input.sourceContext, sessionId: input.sessionId, traceId: input.traceId, stepIndex: input.stepIndex, observationName: input.observationName }),
    ...spec,
  };
}

async function runAssistNode(spec, input) {
  const { config, system, userTemplate, referenceMode, requestId, chat = readChatCompletion } = input;
  let criteriaText = input.criteriaText;
  if (spec.criteriaFromSettings && config?.assist?.settings) criteriaText = criteriaTextFromSettings(config, spec.nodeId);
  if (!config?.assist?.configured) {
    return { ok: false, code: 'disabled', error: spec.disabledMessage };
  }
  const validated = spec.validate(input);
  if (validated.error) return validated.error;
  const text = validated.text;
  const materials = spec.summarize(input);
  const emptyError = spec.emptyGuard ? spec.emptyGuard(materials) : null;
  if (emptyError) return emptyError;
  const sourceStarted = performance.now();
  const bundle = prepareSourceBundle({
    nodeId: spec.nodeId, materials, issueBrief: text, criteriaText,
    context: spec.context(input), requestId, mode: referenceMode || config.assist?.referenceMode,
  });
  const prompt = spec.build({
    ...spec.buildArgs(input, bundle),
    ...configuredNodePrompt(config, spec.nodeId, { system, userTemplate }),
  });
  const boundPrompt = promptSnapshot(bindSourcePrompt(prompt, bundle, { instructionsIncluded: !!config.assist?.settings }), config, bundle.materials);
  const modelStarted = performance.now();
  const completion = await chat(config, boundPrompt);
  const modelMs = performance.now() - modelStarted;
  let raw = completion.mock ? spec.mock(text, materials, input) : completion.text;
  if (completion.mock && bundle.mode !== 'off') raw = JSON.stringify(mockSourceReferences(JSON.parse(raw), bundle));
  const parsed = spec.parse(raw, materials, input);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw, prompt: boundPrompt };
  }
  const validationStarted = performance.now();
  const citationContext = resolveSourceReferences(parsed.value, bundle);
  const validationMs = performance.now() - validationStarted;
  const head = { ok: true, mode: config.assist.mode, model: config.assist.model, value: parsed.value, citationContext };
  const timings = { prepareMs: modelStarted - sourceStarted, modelMs, validationMs, totalMs: performance.now() - sourceStarted };
  const usage = completion.usage || null;
  return spec.promptBeforeTimings
    ? { ...head, prompt: boundPrompt, timings, usage, raw }
    : { ...head, timings, usage, raw, prompt: boundPrompt };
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
          `input: ${String(row.input ?? '')}`,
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

export async function locateSessionTrace(input) {
  return runAssistNode({
    nodeId: 'locate-trace',
    disabledMessage: LOCATE_DISABLED_ERROR,
    // 守卫顺序与原实现一致：sessionId → 问题（issueBrief/issue/症状与预期回退）→ traces 非空
    validate: ({ sessionId, issueBrief, issue, symptom, expected, traces }) => {
      if (!sessionId) return { error: { ok: false, code: 'bad_request', error: '缺少 sessionId。' } };
      const text =
        normalizeLocateIssue(issueBrief) ||
        normalizeLocateIssue(issue) ||
        normalizeLocateIssue([symptom, expected].filter(Boolean).join('；'));
      const issueError = requireLocateIssue(text);
      if (issueError) return { error: { ok: false, code: 'bad_request', error: issueError } };
      if (!Array.isArray(traces) || traces.length === 0) {
        return { error: { ok: false, code: 'not_found', error: '当前会话没有可定位的 Trace。' } };
      }
      return { text };
    },
    summarize: ({ traces }) => ({ traces: summarizeTracesForAssist(traces) }),
    context: (input) => ({ ...input.sourceContext, sessionId: input.sessionId }),
    build: buildLocatePrompt,
    buildArgs: (input, bundle) => ({ issue: bundle.issueBrief, sessionId: input.sessionId, traces: bundle.materials.traces }),
    mock: (text, _materials, input) => mockLocateCompletion({ issue: text, traces: input.traces }),
    parse: (raw, _materials, input) => parseLocateResult(raw, input.traces),
    promptBeforeTimings: true,
  }, input);
}

function mockLocateStepCompletion({ issue = '', steps = [] }) {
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

export async function locateTraceStep(input) {
  return runAssistNode({
    nodeId: 'locate-step',
    disabledMessage: LOCATE_DISABLED_ERROR,
    // 守卫顺序与原实现一致：traceId → 问题 → 步骤摘要非空（摘要后判）
    validate: ({ traceId, issue }) => {
      if (!traceId) return { error: { ok: false, code: 'bad_request', error: '缺少 traceId。' } };
      const text = normalizeLocateIssue(issue);
      const issueError = requireLocateIssue(text);
      if (issueError) return { error: { ok: false, code: 'bad_request', error: issueError } };
      return { text };
    },
    summarize: ({ steps }) => ({ steps: summarizeStepsForAssist(steps) }),
    emptyGuard: (materials) =>
      materials.steps.length ? null : { ok: false, code: 'not_found', error: '当前 Trace 没有可定位的步骤。' },
    context: (input) => ({ ...input.sourceContext, traceId: input.traceId }),
    build: buildLocateStepPrompt,
    buildArgs: (input, bundle) => ({
      issue: bundle.issueBrief,
      traceId: input.traceId,
      steps: bundle.materials.steps,
      requestPreview: input.requestPreview,
      outputPreview: input.outputPreview,
    }),
    mock: (text, materials) => mockLocateStepCompletion({ issue: text, steps: materials.steps }),
    parse: (raw, materials) => parseLocateStepResult(raw, materials.steps),
    promptBeforeTimings: true,
  }, input);
}

function mockGateCompletion({ issueBrief = '', materials = null } = {}) {
  return JSON.stringify({
    version: 2,
    decision: 'yes',
    reason: 'mock：材料摘要看起来齐全，建议选「是」；请人工核对。',
    selectionFault: null,
    askUser: null,
  });
}


export async function judgeGateInput(input) {
  return runAssistNode(judgeSpec({
    nodeId: 'D1',
    summarize: ({ materials, breakdown }) => materials || summarizeGateMaterials(breakdown || {}),
    build: buildGatePrompt,
    mock: (text, materials) => mockGateCompletion({ issueBrief: text, materials }),
    parse: (raw) => parseGateResult(raw),
  }), input);
}

function mockDecisionCompletion({ issueBrief = '', materials = null } = {}) {
  const calls = materials?.decision?.calls ?? [];
  const used = materials?.stepUsedTools ?? [];
  const names = calls.map((call) => call.name).filter(Boolean);
  const looksBackground = [...names, ...used].some((name) => /background|后台/i.test(String(name)));
  const wantsForeground = /前台|打开/.test(String(issueBrief));
  // mock 启发：问题简述直指本步决策/选型不当（真实数据没有 background 类调用可触发上一分支）→ 否
  const saysWrongDecision = /决策不对|决策错误|选错|判错|误判|本步不对/.test(String(issueBrief));
  if (saysWrongDecision) {
    return JSON.stringify({
      version: 4,
      checks: [
        { id: 'decision', verdict: 'no', note: 'mock：问题简述指向本步决策不当' },
        { id: 'toolChoice', verdict: 'yes', note: 'mock：选型本身未见异常' },
      ],
      reason: 'mock：问题简述指向本步决策不当，建议选「否」。',
      selectionFault: null,
      askUser: null,
    });
  }
  if (wantsForeground && looksBackground) {
    return JSON.stringify({
      version: 4,
      checks: [
        { id: 'decision', verdict: 'yes', note: 'mock：发言与调用意图对得上' },
        { id: 'toolChoice', verdict: 'no', note: 'mock：调用了后台打开类工具，与「应前台打开」不符' },
      ],
      reason: 'mock：调用了后台打开类工具，与「应前台打开」不符，建议选「否」。',
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 4,
    checks: [
      { id: 'decision', verdict: 'yes', note: 'mock：发言与调用意图对得上' },
      { id: 'toolChoice', verdict: 'yes', note: 'mock：选型看起来合理' },
    ],
    reason: 'mock：本步决策看起来合理，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}


export async function judgeDecisionInput(input) {
  return runAssistNode(judgeSpec({
    nodeId: 'D2',
    summarize: ({ materials, decisionBreakdown }) => materials || summarizeDecisionMaterials(decisionBreakdown || {}),
    build: buildDecisionPrompt,
    mock: (text, materials) => mockDecisionCompletion({ issueBrief: text, materials }),
    parse: (raw) => parseDecisionResult(raw),
  }), input);
}

function mockHarnessSpaceCompletion({ issueBrief = '', materials = null } = {}) {
  const text = String(issueBrief || '');
  // mock 启发：问题与预期指向「长/漏/没看到/找不到」类输入坑 → 是 + prompt（先精简/置顶关键约束）；默认否
  const hintsPit = /长|漏|没看到|找不到|淹没|缺失/.test(text);
  if (hintsPit) {
    return JSON.stringify({
      version: 3,
      decision: 'yes',
      secondary: 'prompt',
      reason: 'mock：问题指向约束被淹没/漏看/缺失，先精简或置顶关键约束可能避免这次错。',
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 3,
    decision: 'no',
    secondary: null,
    reason: 'mock：未见锚定本次错误的文本/配置级改动点，先改模型。',
    selectionFault: null,
    askUser: null,
  });
}

export async function judgeHarnessSpaceInput(input) {
  return runAssistNode(judgeSpec({
    nodeId: 'D2S',
    summarize: ({ materials, decisionBreakdown, inputBreakdown }) =>
      materials || summarizeHarnessSpaceMaterials({ decisionBreakdown, inputBreakdown }),
    build: buildHarnessSpacePrompt,
    buildArgs: (input, bundle) => ({ ...judgeBuildArgs(input, bundle), inputBreakdown: input.inputBreakdown, stepOutput: input.stepOutput }),
    mock: (text, materials) => mockHarnessSpaceCompletion({ issueBrief: text, materials }),
    parse: (raw) => parseHarnessSpaceResult(raw),
  }), input);
}

function mockAssemblyCompletion({ issueBrief = '', materials = null } = {}) {
  const slots = materials?.assembly?.slots ?? [];
  const missing = slots.filter((slot) => slot && slot.filled === false);
  if (materials?.assembly?.specPending || missing.length) {
    return JSON.stringify({
      version: 4,
      checks: [
        { id: 'completeness', verdict: 'unknown', note: 'mock：必选块证据不足' },
        { id: 'accuracy', verdict: 'yes', note: 'mock：未见装错版迹象' },
        { id: 'structure', verdict: 'yes', note: 'mock：未见结构硬伤' },
      ],
      reason: 'mock：装配规范或必选块证据不足，建议选「不清楚」。',
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 4,
    checks: [
      { id: 'completeness', verdict: 'yes', note: 'mock：常见装配块已装' },
      { id: 'accuracy', verdict: 'yes', note: 'mock：未见装错版/改坏' },
      { id: 'structure', verdict: 'yes', note: 'mock：未见结构硬伤' },
    ],
    reason: 'mock：装配块可见且未见硬伤，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}


export async function judgeAssemblyInput(input) {
  return runAssistNode(judgeSpec({
    nodeId: 'H2',
    // 配置里存过装配规格时，先把规格文本合进材料（与原实现一致：合并不覆盖调用方传入的材料）
    summarize: ({ config, materials, breakdown, structure }) => {
      let merged = materials;
      const assemblySpec = config?.assist?.settings?.nodes.H2.assemblySpecText;
      if (assemblySpec) {
        const base = merged ?? summarizeAssemblyMaterials(breakdown || {}, { structure });
        merged = { ...base, assembly: { ...base.assembly, specText: assemblySpec, specPending: false, specOrigin: 'configured_standard' } };
      }
      return merged || summarizeAssemblyMaterials(breakdown || {}, { structure });
    },
    build: buildAssemblyPrompt,
    mock: (text, materials) => mockAssemblyCompletion({ issueBrief: text, materials }),
    parse: (raw) => parseAssemblyResult(raw),
  }), input);
}

function mockSelectionCompletion({ issueBrief = '', materials = null } = {}) {
  const used = materials?.stepUsedTools ?? [];
  const catalog = (materials?.tools ?? []).map((item) => item.label).filter(Boolean);
  const unknown = used.filter((name) => catalog.length && !catalog.includes(name));
  if (unknown.length || (used.length > 1 && /前台|打开/.test(String(issueBrief)))) {
    return JSON.stringify({
      version: 4,
      checks: [
        { id: 'intent', verdict: 'no', note: 'mock：Skill 侧选用或点名工具链可疑' },
        { id: 'source', verdict: 'yes', note: 'mock：未见 Skill 源文写错迹象' },
      ],
      reason: 'mock：Skill 侧选用或点名工具链可疑，建议选「否」。',
      selectionFault: null,
      askUser: null,
    });
  }
  if (materials?.selection && materials.selection.hasSkill === false) {
    return JSON.stringify({
      version: 4,
      checks: [
        { id: 'intent', verdict: 'yes', note: 'mock：无 Skill 场景，不算问题' },
        { id: 'source', verdict: 'na', note: 'mock：无 Skill 源文可核' },
      ],
      reason: 'mock：未见 Skill 说明，无 Skill 场景不算问题，建议选「是」。',
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 4,
    checks: [
      { id: 'intent', verdict: 'yes', note: 'mock：选用及顺序对准预期' },
      { id: 'source', verdict: 'yes', note: 'mock：未见 Skill 源文写错迹象' },
    ],
    reason: 'mock：选用看起来合理，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}


export async function judgeSelectionInput(input) {
  return runAssistNode(judgeSpec({
    nodeId: 'H3',
    summarize: ({ materials, selectionBreakdown }) => materials || summarizeSelectionMaterials(selectionBreakdown || {}),
    build: buildSelectionPrompt,
    mock: (text, materials) => mockSelectionCompletion({ issueBrief: text, materials }),
    parse: (raw) => parseSelectionResult(raw),
  }), input);
}

function mockExecutionCompletion({ issueBrief = '', materials = null } = {}) {
  return JSON.stringify({
    version: 4,
    checks: [
      { id: 'selection', verdict: 'yes', note: 'mock：直连选用合理' },
      { id: 'contract', verdict: 'yes', note: 'mock：入参与返回在约定内' },
      { id: 'execution', verdict: 'yes', note: 'mock：按意图执行' },
      { id: 'usability', verdict: 'yes', note: 'mock：返回可供下游使用' },
      { id: 'capability', verdict: 'yes', note: 'mock：任务所需能力具备' },
    ],
    reason: 'mock：执行返回可见，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}


export async function judgeExecutionInput(input) {
  return runAssistNode(judgeSpec({
    nodeId: 'H4',
    summarize: ({ materials, executionBreakdown }) => materials || summarizeExecutionMaterials(executionBreakdown || {}),
    build: buildExecutionPrompt,
    mock: (text, materials) => mockExecutionCompletion({ issueBrief: text, materials }),
    parse: (raw) => parseExecutionResult(raw),
  }), input);
}

function mockHistoryCompletion({ issueBrief = '', materials = null } = {}) {
  return JSON.stringify({
    version: 2,
    decision: 'yes',
    reason: 'mock：历史材料可对照或本步可不依赖历史，建议选「是」。',
    selectionFault: null,
    askUser: null,
  });
}


export async function judgeHistoryInput(input) {
  return runAssistNode(judgeSpec({
    nodeId: 'H1',
    summarize: ({ materials, historyBreakdown, historyActionBreakdown }) =>
      materials || {
        ...summarizeHistoryMaterials(historyBreakdown || {}),
        retrievalSide: summarizeRetrievalSide(historyActionBreakdown),
      },
    build: buildHistoryPrompt,
    buildArgs: (input, bundle) => ({ ...judgeBuildArgs(input, bundle), historyActionBreakdown: input.historyActionBreakdown }),
    mock: (text, materials) => mockHistoryCompletion({ issueBrief: text, materials }),
    parse: (raw) => parseHistoryResult(raw),
  }), input);
}

function mockEnvironmentCompletion({ issueBrief = '', materials = null } = {}) {
  // mock 启发：对齐口径「无报错即通过；材料为空同样算 yes」——材料与问题简述里找运行类报错迹象，有迹象判否，无迹象默认通过
  const items = materials?.items ?? [];
  const texts = [...items.map((item) => `${item.name ?? ''} ${item.text ?? ''}`), String(issueBrief || '')];
  const hasErrorSign = texts.some((text) => /error|异常|报错|失败|超时|timeout|denied|refused|不可达|权限|依赖缺失|沙箱|资源耗尽|安全拦截/i.test(text));
  if (hasErrorSign) {
    return JSON.stringify({
      version: 2,
      decision: 'no',
      reason: 'mock：材料含运行类报错迹象，运行条件先于模型决策核对；请人工核对。',
      selectionFault: null,
      askUser: null,
    });
  }
  return JSON.stringify({
    version: 2,
    decision: 'yes',
    reason: 'mock：材料未见运行类报错迹象，按口径默认通过；请人工核对。',
    selectionFault: null,
    askUser: null,
  });
}


export async function judgeEnvironmentInput(input) {
  return runAssistNode(judgeSpec({
    nodeId: 'E1',
    summarize: ({ materials, environmentRecords }) => materials || summarizeEnvironmentMaterials(environmentRecords || []),
    build: buildEnvironmentPrompt,
    mock: (text, materials) => mockEnvironmentCompletion({ issueBrief: text, materials }),
    parse: (raw) => parseEnvironmentResult(raw),
  }), input);
}

export async function judgeHistoryActionInput(input) {
  return runAssistNode(judgeSpec({
    nodeId: 'H1A',
    summarize: ({ materials, historyActionBreakdown }) => materials || summarizeHistoryActionMaterials(historyActionBreakdown || {}),
    build: buildHistoryActionPrompt,
    mock: (text, materials) => mockHistoryActionCompletion({ materials }),
    parse: (raw) => parseHistoryActionResult(raw),
  }), input);
}

export async function judgeToolRuntimeInput(input) {
  return runAssistNode(judgeSpec({
    nodeId: 'H4E',
    summarize: ({ materials, toolRuntimeBreakdown }) => materials || summarizeToolRuntimeMaterials(toolRuntimeBreakdown || {}),
    build: buildToolRuntimePrompt,
    mock: (text, materials) => mockToolRuntimeCompletion({ materials }),
    parse: (raw) => parseToolRuntimeResult(raw),
  }), input);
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
