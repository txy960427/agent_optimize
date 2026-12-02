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
