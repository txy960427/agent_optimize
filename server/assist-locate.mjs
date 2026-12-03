import {
  buildLocatePrompt,
  normalizeLocateIssue,
  parseLocateResult,
  requireLocateIssue,
} from '../shared/assist-locate-trace.mjs';
import {
  buildLocateStepPrompt,
  parseLocateStepResult,
  summarizeStepsForAssist,
} from '../shared/assist-locate-step.mjs';
import {
  buildGatePrompt,
  parseGateResult,
  summarizeGateMaterials,
} from '../shared/assist-gate.mjs';
import {
  buildDecisionPrompt,
  parseDecisionResult,
  summarizeDecisionMaterials,
} from '../shared/assist-decision.mjs';
import {
  buildAssemblyPrompt,
  parseAssemblyResult,
  summarizeAssemblyMaterials,
} from '../shared/assist-assembly.mjs';
import {
  buildSelectionPrompt,
  parseSelectionResult,
  summarizeSelectionMaterials,
} from '../shared/assist-selection.mjs';
import {
  buildExecutionPrompt,
  parseExecutionResult,
  summarizeExecutionMaterials,
} from '../shared/assist-execution.mjs';
import {
  buildHistoryPrompt,
  parseHistoryResult,
  summarizeHistoryMaterials,
} from '../shared/assist-history.mjs';
import {
  buildEnvironmentPrompt,
  parseEnvironmentResult,
  summarizeEnvironmentMaterials,
} from '../shared/assist-environment.mjs';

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

async function readChatCompletion(config, { system, user }) {
  if (config.assist?.mode === 'mock') {
    return { text: null, mock: true };
  }
  const endpoint = `${config.assist.baseUrl}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.assist.timeoutMs);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.assist.apiKey}`,
      },
      body: JSON.stringify({
        model: config.assist.model,
        temperature: 0,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      }),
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
    return { text: String(text), mock: false };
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

  const prompt = buildLocatePrompt({
    issue: text,
    sessionId,
    traces,
    system,
    userTemplate,
  });
  const completion = await chat(config, prompt);
  const raw =
    completion.mock
      ? mockLocateCompletion({ issue: text, traces })
      : completion.text;
  const parsed = parseLocateResult(raw, traces);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw };
  }
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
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
  const summary = summarizeStepsForAssist(steps);
  if (!summary.length) {
    return { ok: false, code: 'not_found', error: '当前 Trace 没有可定位的步骤。' };
  }

  const prompt = buildLocateStepPrompt({
    issue: text,
    traceId,
    steps: summary,
    requestPreview,
    outputPreview,
    system,
    userTemplate,
  });
  const completion = await chat(config, prompt);
  const raw =
    completion.mock
      ? mockLocateStepCompletion({ issue: text, steps: summary })
      : completion.text;
  const parsed = parseLocateStepResult(raw, summary);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw };
  }
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    raw,
  };
}

export function mockGateCompletion({ issueBrief = '', materials = null } = {}) {
  const summary = materials || { taskFeedback: { task: null, priorSteps: [] }, usedTools: [], tools: [] };
  const hasTask = !!summary?.taskFeedback?.task?.text;
  if (!hasTask) {
    return JSON.stringify({
      version: 1,
      gate: 'no',
      hint: 'missing',
      confidence: 'medium',
      checks: {
        complete: { ok: false, note: '本轮任务未见（mock）' },
        precise: { ok: null, note: '' },
        consistent: { ok: null, note: '' },
      },
      evidence: [{ part: 'taskFeedback', ref: 'task', point: '摘要中无本轮任务' }],
      reason: 'mock：本轮任务缺失，建议选「否」。',
      askUser: null,
      notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
    });
  }
  const used = Array.isArray(summary.usedTools) ? summary.usedTools.join('、') : '';
  return JSON.stringify({
    version: 1,
    gate: 'yes',
    hint: null,
    confidence: 'low',
    checks: {
      complete: { ok: true, note: '任务与材料摘要可见（mock）' },
      precise: { ok: true, note: 'mock 不深挖对错' },
      consistent: { ok: true, note: 'mock 未发现材料互斥' },
    },
    evidence: [
      {
        part: 'taskFeedback',
        ref: 'task',
        point: String(summary.taskFeedback.task.text).slice(0, 80),
      },
      ...(used
        ? [{ part: 'tools', ref: 'used', point: `本轮用过：${used}` }]
        : []),
      {
        part: 'issueBrief',
        ref: 'issueBrief',
        point: String(issueBrief || '').slice(0, 80) || '（未填问题与预期）',
      },
    ],
    reason: 'mock：材料摘要看起来齐全，建议选「是」；请人工核对精准与一致。',
    askUser: null,
    notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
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
  traceRequestPreview,
  traceOutputPreview,
  sessionNeighborsSummary,
  criteriaText,
  materials,
  breakdown,
  system,
  userTemplate,
  chat = readChatCompletion,
}) {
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
  const prompt = buildGatePrompt({
    issueBrief: text,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    traceRequestPreview,
    traceOutputPreview,
    sessionNeighborsSummary,
    criteriaText,
    materials: summary,
    system,
    userTemplate,
  });
  const completion = await chat(config, prompt);
  const raw =
    completion.mock
      ? mockGateCompletion({ issueBrief: text, materials: summary })
      : completion.text;
  const parsed = parseGateResult(raw);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw };
  }
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    raw,
  };
}

export function mockDecisionCompletion({ issueBrief = '', materials = null } = {}) {
  const summary = materials || { decision: { reply: '', calls: [], empty: true }, tools: [], stepUsedTools: [] };
  const calls = Array.isArray(summary?.decision?.calls) ? summary.decision.calls : [];
  if (!calls.length && !summary?.decision?.reply) {
    return JSON.stringify({
      version: 1,
      decision: 'unknown',
      confidence: 'low',
      checks: {
        decision: { ok: null, note: '未见本步发言或调用（mock）' },
        selection: { ok: null, note: '' },
        boundary: { ok: null, note: '' },
      },
      evidence: [{ part: 'decision', ref: 'empty', point: '本步决策摘要为空' }],
      reason: 'mock：本步决策材料不足，建议选「不清楚」。',
      askUser: null,
      notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
    });
  }
  const first = calls[0];
  return JSON.stringify({
    version: 1,
    decision: 'no',
    confidence: 'low',
    checks: {
      decision: { ok: false, note: 'mock：请人工核对是否符合预期' },
      selection: { ok: null, note: first ? `调用了 ${first.name}` : '' },
      boundary: { ok: true, note: 'mock 不因工具结果判否' },
    },
    evidence: [
      ...(first
        ? [{ part: 'decision', ref: `call:${first.index || 1}`, point: `调用 ${first.name}` }]
        : []),
      {
        part: 'issueBrief',
        ref: 'issueBrief',
        point: String(issueBrief || '').slice(0, 80) || '（未填问题与预期）',
      },
    ],
    reason: 'mock：已给出本步决策摘要，建议先按「否」核对选型是否符合预期；请人工确认。',
    askUser: null,
    notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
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
  criteriaText,
  materials,
  decisionBreakdown,
  system,
  userTemplate,
  chat = readChatCompletion,
}) {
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
  const prompt = buildDecisionPrompt({
    issueBrief: text,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    criteriaText,
    materials: summary,
    system,
    userTemplate,
  });
  const completion = await chat(config, prompt);
  const raw =
    completion.mock
      ? mockDecisionCompletion({ issueBrief: text, materials: summary })
      : completion.text;
  const parsed = parseDecisionResult(raw);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw };
  }
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    raw,
  };
}

export function mockAssemblyCompletion({ issueBrief = '', materials = null } = {}) {
  const summary = materials || {
    assembly: { summary: '', slots: [], specPending: true, specText: '', boundary: '' },
    rules: [],
    historyRelated: [],
    taskFeedback: { task: null, priorSteps: [] },
    tools: [],
  };
  const filled = Array.isArray(summary?.assembly?.slots)
    ? summary.assembly.slots.filter((slot) => slot?.filled).map((slot) => slot.short || slot.label)
    : [];
  const hasRules = Array.isArray(summary?.rules) && summary.rules.length > 0;
  if (!hasRules && !filled.length) {
    return JSON.stringify({
      version: 1,
      assembly: 'unknown',
      confidence: 'low',
      checks: {
        complete: { ok: null, note: '未见装配材料（mock）' },
        accurate: { ok: null, note: '' },
        structure: { ok: null, note: '' },
      },
      evidence: [{ part: 'structure', ref: 'empty', point: '装配摘要为空' }],
      reason: 'mock：装配材料不足，建议选「不清楚」。',
      askUser: null,
      notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
    });
  }
  const specPending = summary?.assembly?.specPending !== false;
  return JSON.stringify({
    version: 1,
    assembly: 'unknown',
    confidence: 'low',
    checks: {
      complete: { ok: hasRules, note: hasRules ? '已见系统提示词（mock）' : '未见系统提示词（mock）' },
      accurate: { ok: null, note: '无源版本可对（mock）' },
      structure: {
        ok: null,
        note: specPending ? '暂无装配规范（mock）' : '有规范但 mock 不自动判是',
      },
    },
    evidence: [
      ...(filled.length
        ? [{ part: 'structure', ref: 'slots', point: `有：${filled.join('、')}` }]
        : []),
      {
        part: 'issueBrief',
        ref: 'issueBrief',
        point: String(issueBrief || '').slice(0, 80) || '（未填问题与预期）',
      },
    ],
    reason: specPending
      ? 'mock：暂无装配规范文档，建议先选「不清楚」；请人工确认齐全与结构。'
      : 'mock：已见装配材料，但建议人工核对后确认；当前先选「不清楚」。',
    askUser: null,
    notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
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
  criteriaText,
  materials,
  breakdown,
  structure,
  system,
  userTemplate,
  chat = readChatCompletion,
}) {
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
  const prompt = buildAssemblyPrompt({
    issueBrief: text,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    criteriaText,
    materials: summary,
    system,
    userTemplate,
  });
  const completion = await chat(config, prompt);
  const raw =
    completion.mock
      ? mockAssemblyCompletion({ issueBrief: text, materials: summary })
      : completion.text;
  const parsed = parseAssemblyResult(raw);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw };
  }
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    raw,
  };
}

export function mockSelectionCompletion({ issueBrief = '', materials = null } = {}) {
  const summary = materials || {
    selection: { scene: '', hasSkill: false, calls: [], empty: true },
    tools: [],
    stepUsedTools: [],
  };
  const calls = Array.isArray(summary?.selection?.calls) ? summary.selection.calls : [];
  if (!calls.length) {
    return JSON.stringify({
      version: 1,
      decision: 'unknown',
      selectionFault: null,
      confidence: 'low',
      checks: {
        intent: { ok: null, note: '未见本步选用（mock）' },
        catalog: { ok: null, note: '' },
        boundary: { ok: null, note: '' },
      },
      evidence: [{ part: 'selection', ref: 'empty', point: '本步选用摘要为空' }],
      reason: 'mock：本步选用材料不足，建议选「不清楚」。',
      askUser: null,
      notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
    });
  }
  const first = calls[0];
  const hasSkill = !!summary?.selection?.hasSkill;
  return JSON.stringify({
    version: 1,
    decision: 'no',
    selectionFault: hasSkill ? 'skill' : 'tool',
    confidence: 'low',
    checks: {
      intent: { ok: false, note: 'mock：请人工核对选用是否符合预期' },
      catalog: { ok: null, note: first ? `首个选用 ${first.name}` : '' },
      boundary: { ok: true, note: 'mock 不因工具结果判否' },
    },
    evidence: [
      {
        part: 'selection',
        ref: `call:${first.index || 1}`,
        point: `选用 ${first.name}`,
      },
      {
        part: 'issueBrief',
        ref: 'issueBrief',
        point: String(issueBrief || '').slice(0, 80) || '（未填问题与预期）',
      },
    ],
    reason: 'mock：已给出本步选用顺序，建议先按「否」核对是否符合预期；请人工确认。',
    askUser: null,
    notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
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
  criteriaText,
  materials,
  selectionBreakdown,
  system,
  userTemplate,
  chat = readChatCompletion,
}) {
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
  const prompt = buildSelectionPrompt({
    issueBrief: text,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    criteriaText,
    materials: summary,
    system,
    userTemplate,
  });
  const completion = await chat(config, prompt);
  const raw =
    completion.mock
      ? mockSelectionCompletion({ issueBrief: text, materials: summary })
      : completion.text;
  const parsed = parseSelectionResult(raw);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw };
  }
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    raw,
  };
}

export function mockExecutionCompletion({ issueBrief = '', materials = null } = {}) {
  const summary = materials || { summary: '', calls: [], orphanResults: [], empty: true };
  const calls = Array.isArray(summary?.calls) ? summary.calls : [];
  if (!calls.length) {
    return JSON.stringify({
      version: 1,
      decision: 'unknown',
      confidence: 'low',
      checks: {
        contract: { ok: null, note: '未见执行配对（mock）' },
        execution: { ok: null, note: '' },
        usability: { ok: null, note: '' },
      },
      evidence: [{ part: 'execution', ref: 'empty', point: '执行摘要为空' }],
      reason: 'mock：本步执行材料不足，建议选「不清楚」。',
      askUser: null,
      notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
    });
  }
  const first = calls[0];
  const failed = first.status === 'missing' || first.status === 'empty';
  return JSON.stringify({
    version: 1,
    decision: failed ? 'no' : 'yes',
    confidence: 'low',
    checks: {
      contract: { ok: null, note: first ? `调用 ${first.name}` : '' },
      execution: { ok: !failed, note: failed ? 'mock：返回缺失或为空' : 'mock：有返回' },
      usability: { ok: !failed, note: '' },
    },
    evidence: [
      {
        part: 'execution',
        ref: `call:${first.index || 1}`,
        point: `${first.name} · ${first.status}`,
      },
      {
        part: 'issueBrief',
        ref: 'issueBrief',
        point: String(issueBrief || '').slice(0, 80) || '（未填问题与预期）',
      },
    ],
    reason: failed
      ? 'mock：执行返回缺失或为空，建议按「否」核对约定内是否应成功；请人工确认。'
      : 'mock：已见执行返回，建议先按「是」；选用对错请回 H3 看。请人工确认。',
    askUser: null,
    notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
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
  criteriaText,
  materials,
  executionBreakdown,
  system,
  userTemplate,
  chat = readChatCompletion,
}) {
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
  const prompt = buildExecutionPrompt({
    issueBrief: text,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    criteriaText,
    materials: summary,
    system,
    userTemplate,
  });
  const completion = await chat(config, prompt);
  const raw =
    completion.mock
      ? mockExecutionCompletion({ issueBrief: text, materials: summary })
      : completion.text;
  const parsed = parseExecutionResult(raw);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw };
  }
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    raw,
  };
}

export function mockHistoryCompletion({ issueBrief = '', materials = null } = {}) {
  const summary = materials || { history: [], knowledge: [], taskState: [], empty: true };
  const hasAny =
    (summary.history?.length || 0) +
      (summary.knowledge?.length || 0) +
      (summary.taskState?.length || 0) >
    0;
  if (!hasAny) {
    return JSON.stringify({
      version: 1,
      decision: 'yes',
      confidence: 'low',
      checks: {
        relevance: { ok: true, note: 'mock：未见历史依赖线索' },
        retrieval: { ok: true, note: '三块为空且先按不依赖处理' },
        boundary: { ok: true, note: '' },
      },
      evidence: [
        {
          part: 'issueBrief',
          ref: 'issueBrief',
          point: String(issueBrief || '').slice(0, 80) || '（未填问题与预期）',
        },
      ],
      reason: 'mock：历史三块为空；按「不依赖历史则空也算过」先建议「是」，请人工确认是否真的不需要历史。',
      askUser: null,
      notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
    });
  }
  return JSON.stringify({
    version: 1,
    decision: 'yes',
    confidence: 'low',
    checks: {
      relevance: { ok: true, note: 'mock：见历史材料' },
      retrieval: { ok: true, note: '' },
      boundary: { ok: true, note: '' },
    },
    evidence: [
      {
        part: 'issueBrief',
        ref: 'issueBrief',
        point: String(issueBrief || '').slice(0, 80) || '（未填问题与预期）',
      },
    ],
    reason: 'mock：已见历史相关材料，建议先按「是」；请人工确认取回是否对题。',
    askUser: null,
    notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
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
  criteriaText,
  materials,
  historyBreakdown,
  system,
  userTemplate,
  chat = readChatCompletion,
}) {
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
  const prompt = buildHistoryPrompt({
    issueBrief: text,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    criteriaText,
    materials: summary,
    system,
    userTemplate,
  });
  const completion = await chat(config, prompt);
  const raw =
    completion.mock
      ? mockHistoryCompletion({ issueBrief: text, materials: summary })
      : completion.text;
  const parsed = parseHistoryResult(raw);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw };
  }
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    raw,
  };
}

export function mockEnvironmentCompletion({ issueBrief = '', materials = null } = {}) {
  const summary = materials || { items: [], empty: true };
  const items = Array.isArray(summary?.items) ? summary.items : [];
  if (!items.length) {
    return JSON.stringify({
      version: 1,
      decision: 'unknown',
      confidence: 'low',
      checks: {
        condition: { ok: null, note: '无环境材料（mock）' },
        observation: { ok: false, note: '无材料不得默认通过' },
        boundary: { ok: true, note: '' },
      },
      evidence: [{ part: 'environment', ref: 'empty', point: '环境摘要为空' }],
      reason: 'mock：无环境观测，不能默认通过，建议选「不清楚」。',
      askUser: null,
      notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
    });
  }
  return JSON.stringify({
    version: 1,
    decision: 'yes',
    confidence: 'low',
    checks: {
      condition: { ok: true, note: 'mock：见环境材料' },
      observation: { ok: true, note: '' },
      boundary: { ok: true, note: '' },
    },
    evidence: [
      {
        part: 'environment',
        ref: `item:${items[0].index || 1}`,
        point: String(items[0].name || '').slice(0, 80),
      },
      {
        part: 'issueBrief',
        ref: 'issueBrief',
        point: String(issueBrief || '').slice(0, 80) || '（未填问题与预期）',
      },
    ],
    reason: 'mock：已见环境材料，建议先按「是」；请人工确认。',
    askUser: null,
    notes: '当前为 ASSIST_LLM_MODE=mock，结果仅供联调。',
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
  criteriaText,
  materials,
  environmentRecords,
  system,
  userTemplate,
  chat = readChatCompletion,
}) {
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
  const prompt = buildEnvironmentPrompt({
    issueBrief: text,
    sessionId,
    traceId,
    stepLabel,
    stepIndex,
    stepCount,
    observationName,
    criteriaText,
    materials: summary,
    system,
    userTemplate,
  });
  const completion = await chat(config, prompt);
  const raw =
    completion.mock
      ? mockEnvironmentCompletion({ issueBrief: text, materials: summary })
      : completion.text;
  const parsed = parseEnvironmentResult(raw);
  if (!parsed.ok) {
    return { ok: false, code: 'parse_error', error: parsed.error, raw };
  }
  return {
    ok: true,
    mode: config.assist.mode,
    model: config.assist.model,
    value: parsed.value,
    raw,
  };
}

export async function readRequestBody(req, limit = 1_000_000) {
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
