// 内网 Langfuse v4 observations-first API 适配层。
// v4 已移除 GET /traces、/sessions、/observations（404），读取统一走 /api/public/v2/observations，
// 按 traceId / sessionId 分组重建 Trace 与 Session。凭据只保存在服务端，绝不进入URL或报错文本。
import { contentText, messagesOf, roleOf } from './message-text.mjs';

const clip = (value, max = 900) => value.length > max ? value.slice(0, max) + '…' : value;

function latest(value, role) {
  const messages = messagesOf(value);
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (roleOf(m) === role) {
      const text = contentText(m.content ?? m.kwargs?.content ?? m.data?.content);
      if (text.trim()) return text.trim();
      const calls = m.tool_calls ?? m.kwargs?.tool_calls;
      if (calls?.length) return '工具调用：' + calls.map(c => c.name ?? c.function?.name ?? '未命名').join('、');
    }
  }
  return typeof value === 'string' ? value : '';
}

export class LangfuseApiError extends Error {
  constructor(message, { kind, status = null, retryable = false } = {}) {
    super(message);
    this.name = 'LangfuseApiError';
    this.kind = kind;
    this.status = status;
    this.retryable = retryable;
  }
}

// v4 的 input/output/metadata 是JSON字符串；对象、数组还原为结构，普通文本与标量字符串保留原文。
export function parseIo(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trimStart();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[') && !trimmed.startsWith('"')) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

// GENERATION 输出兼容两种真实形态：旧导出的 {tool_calls:[...]} 与 v4 的 {role:'assistant',content,tool_calls}。
export function generationCalls(output) {
  if (Array.isArray(output?.tool_calls)) return output.tool_calls;
  const messages = messagesOf(output);
  for (let i = messages.length - 1; i >= 0; i--) {
    const calls = messages[i]?.tool_calls ?? messages[i]?.kwargs?.tool_calls;
    if (Array.isArray(calls) && calls.length) return calls;
  }
  return [];
}

export function normalizeObservation(row) {
  const out = { ...row };
  for (const field of ['input', 'output', 'metadata']) {
    if (field in out) out[field] = parseIo(out[field]);
  }
  return out;
}

const timeOf = (o) => new Date(o.startTime ?? 0).getTime() || 0;

// 按 traceId 分组后的 observation 行重建旧导出 Trace 形状：根记录提供会话、名称、时延与顶层输入输出。
export function buildTrace(observations) {
  if (!observations.length) throw new Error('无法从空observation列表重建Trace。');
  const traceId = observations[0].traceId;
  const ordered = [...observations].sort((a, b) => timeOf(a) - timeOf(b) || String(a.id).localeCompare(String(b.id)));
  const root = ordered.find(o => o.isRootObservation) ?? ordered.find(o => !o.parentObservationId) ?? ordered[0];
  return {
    id: traceId,
    sessionId: root.sessionId ?? '',
    name: root.name ?? '',
    timestamp: root.startTime ?? ordered[0].startTime ?? '',
    latency: root.isRootObservation && Number.isFinite(root.latency) ? root.latency : null,
    input: root.input,
    output: root.output,
    observations: ordered,
  };
}

export function traceSummary(trace, mapping, caseIds = [], sourceName = 'langfuse') {
  const input = latest(trace.input, 'user');
  const output = latest(trace.output, 'assistant');
  // v4 的 level/statusMessage 只在 basic 字段组返回；字段组未请求时缺省为 DEFAULT/空，不伪造。
  const errors = trace.observations.filter(o => (o.level ?? 'DEFAULT') === 'ERROR').length;
  const warnings = trace.observations.filter(o => (o.level ?? 'DEFAULT') === 'WARNING').length;
  return {
    id: trace.id, sessionId: trace.sessionId ?? '', name: trace.name ?? '', startTime: trace.timestamp ?? '',
    duration: Number.isFinite(trace.latency) ? trace.latency : null,
    input: clip(input), output: clip(output),
    inputSummaryTruncated: input.length > 900, outputSummaryTruncated: output.length > 900,
    userId: trace.observations.find(o => o.userId)?.userId ?? '',
    observationCount: trace.observations.length, loopCount: mapping.loops.length,
    generationCount: trace.observations.filter(o => o.type === 'GENERATION').length,
    errorCount: errors, warningCount: warnings,
    caseIds, sources: [sourceName],
  };
}

export function createLangfuseClient({ baseUrl, publicKey, secretKey, timeoutMs = 15000, retries = 2, retryDelayMs = 400, fetchImpl = globalThis.fetch }) {
  const authorization = 'Basic ' + Buffer.from(`${publicKey}:${secretKey}`).toString('base64');
  const root = baseUrl.replace(/\/+$/, '');

  async function request(path, params = new URLSearchParams()) {
    const url = `${root}${path}${[...params].length ? '?' + params.toString() : ''}`;
    let lastError;
    for (let attempt = 0; attempt <= retries; attempt++) {
      if (attempt) await new Promise(resolve => setTimeout(resolve, retryDelayMs * attempt));
      try {
        const response = await fetchImpl(url, {
          headers: { Authorization: authorization, Accept: 'application/json' },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.ok) return await response.json();
        if (response.status === 401 || response.status === 403) {
          throw new LangfuseApiError('Langfuse凭据无效或无项目权限，请核对 .env 中的 LANGFUSE_PUBLIC_KEY / LANGFUSE_SECRET_KEY。', { kind: 'auth', status: response.status });
        }
        if (response.status === 404) {
          throw new LangfuseApiError('Langfuse接口不存在（404）。本站按 v4 observations-first API 读取，请确认实例版本 ≥ 4.59。', { kind: 'not-found', status: 404 });
        }
        if (response.status === 400) {
          throw new LangfuseApiError('Langfuse拒绝了查询参数（400），请核对字段组、过滤条件或分组维度是否被该版本支持。', { kind: 'bad-request', status: 400 });
        }
        lastError = new LangfuseApiError(`Langfuse服务暂时不可用（HTTP ${response.status}）。`, { kind: 'unavailable', status: response.status, retryable: true });
      } catch (error) {
        if (error instanceof LangfuseApiError && !error.retryable) throw error;
        if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
          lastError = new LangfuseApiError(`Langfuse请求超时（${timeoutMs}ms），请检查内网连通性或调大 LANGFUSE_TIMEOUT_MS。`, { kind: 'timeout', retryable: true });
        } else if (error instanceof LangfuseApiError) {
          lastError = error;
        } else {
          lastError = new LangfuseApiError('无法连接内网Langfuse，请检查网络与 LANGFUSE_BASE_URL。', { kind: 'network', retryable: true });
        }
      }
    }
    throw lastError;
  }

  return {
    async health() {
      return request('/api/public/health');
    },
    async projects() {
      return (await request('/api/public/projects')).data ?? [];
    },
    // cursor翻页：meta.cursor 缺失才结束；空data仍可能带cursor，必须继续。
    async listObservations({ traceId, sessionId, userId, isRootObservation, type, fields = 'core,basic', fromStartTime, toStartTime, filter, limit = 100, maxRows = Infinity } = {}) {
      const rows = [];
      let cursor;
      do {
        const params = new URLSearchParams({ limit: String(limit), fields });
        if (traceId) params.set('traceId', traceId);
        if (sessionId) params.set('sessionId', sessionId);
        if (userId) params.set('userId', userId);
        if (isRootObservation != null) params.set('isRootObservation', String(isRootObservation));
        if (type) params.set('type', type);
        if (fromStartTime) params.set('fromStartTime', fromStartTime);
        if (toStartTime) params.set('toStartTime', toStartTime);
        if (filter) params.set('filter', JSON.stringify(filter));
        if (cursor) params.set('cursor', cursor);
        const body = await request('/api/public/v2/observations', params);
        rows.push(...(body.data ?? []));
        cursor = body.meta?.cursor;
        if (rows.length >= maxRows) break;
      } while (cursor);
      return rows;
    },
    // core+basic 行（无io）：v4禁止按traceId等高基数维度分组，
    // 逐Trace的记录数/错误数/循环锚点数改为拉取轻量行后在服务端聚合。
    async listCoreObservations({ fromStartTime, toStartTime, fields = 'core,basic', maxRows = Infinity } = {}) {
      return this.listObservations({ fields, fromStartTime, toStartTime, maxRows });
    },
    async metrics(query) {
      return (await request('/api/public/v2/metrics', new URLSearchParams({ query: JSON.stringify(query) }))).data ?? [];
    },
  };
}
