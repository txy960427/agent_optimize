// DEBUG 控制台只读代理客户端：透传部署侧的 /healthz 与 /api/console/state|mode-catalog。
// 调试台 REST 对外只读、无凭据，本客户端只做地址归一、超时与错误分类；
// 状态码映射沿用 langfuse-client 口径：timeout→504、network→503、上游HTTP错误→502，
// 由 plugin 的统一 catch 兜底（error.statusCode ?? 503）。
// 计划与验收见 docs/product/DEBUG-CONSOLE-INTEGRATION-PLAN.md Step 1。

export class DebugConsoleApiError extends Error {
  constructor(message, { kind, status = null } = {}) {
    super(message);
    this.name = 'DebugConsoleApiError';
    this.kind = kind;
    this.status = status;
    this.statusCode = kind === 'timeout' ? 504 : kind === 'network' ? 503 : 502;
  }
}

export function createDebugConsoleClient({ baseUrl, chatPageUrl, timeoutMs = 8000 } = {}) {
  const base = String(baseUrl ?? '').trim().replace(/\/+$/, '');
  if (!base) throw new Error('createDebugConsoleClient 需要 baseUrl（在仓库根 .env 配置 DEBUG_CONSOLE_URL）。');
  if (!/^https?:\/\//i.test(base)) throw new Error('DEBUG_CONSOLE_URL 必须以 http:// 或 https:// 开头。');
  // 聊天页地址（跳转重跑用）：显式 CHAT_PAGE_URL 优先，缺省按调试台同源推导 /ucopilot-ui?debug。
  const chatUrl = String(chatPageUrl ?? '').trim() || `${new URL(base).origin}/ucopilot-ui?debug`;

  async function request(path) {
    let response;
    try {
      response = await fetch(base + path, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { accept: 'application/json' },
      });
    } catch (error) {
      if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
        throw new DebugConsoleApiError(
          `调试台请求超时（${timeoutMs}ms），请检查内网连通性或调大 DEBUG_CONSOLE_TIMEOUT_MS。`,
          { kind: 'timeout' },
        );
      }
      throw new DebugConsoleApiError('无法连接调试台，请检查网络与 DEBUG_CONSOLE_URL。', { kind: 'network' });
    }
    if (!response.ok) {
      throw new DebugConsoleApiError(
        `调试台返回 HTTP ${response.status}，请确认地址与网关前缀（如 /ucopilot-debug）。`,
        { kind: 'unavailable', status: response.status },
      );
    }
    try {
      return await response.json();
    } catch {
      throw new DebugConsoleApiError(
        '调试台返回了非 JSON 内容，请确认地址指向调试台部署（含 /ucopilot-debug 前缀）而非聊天页。',
        { kind: 'unavailable', status: response.status },
      );
    }
  }

  return {
    baseUrl: base,
    /** healthz 附带前端所需地址（baseUrl/testtoolUrl/chatUrl），前端不硬编码内网地址。 */
    async healthz() {
      const body = await request('/healthz');
      return { ...body, baseUrl: base, testtoolUrl: `${base}/testtool`, chatUrl };
    },
    state: () => request('/api/console/state'),
    modeCatalog: () => request('/api/console/mode-catalog'),
  };
}
