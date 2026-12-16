import { randomUUID, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import { localDataPlugin } from './plugin.mjs';

// 默认 30 次/分：一次完整级联最多 9+1 次调用，加上前置两个定位与网络重试，
// 20 偏紧（mock 模式下连续两次级联即触顶）；需要更紧可设 ASSIST_RATE_LIMIT。
const DEFAULT_RATE_LIMIT = 30;
const DEFAULT_RATE_WINDOW_MS = 60_000;

function positiveInt(raw, name, fallback) {
  if (raw == null || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} 必须是正整数，当前值不合法。`);
  }
  return value;
}

function clientAddress(req, trustProxy) {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim()) {
      return forwarded.split(',')[0].trim();
    }
  }
  return req.socket?.remoteAddress || 'unknown';
}

function presentedToken(req) {
  const header = req.headers['x-gateway-token'];
  if (typeof header === 'string' && header) return header;
  const authorization = req.headers.authorization;
  if (typeof authorization === 'string' && authorization.startsWith('Bearer ')) {
    return authorization.slice('Bearer '.length);
  }
  return '';
}

function tokenMatches(presented, expected) {
  const actual = Buffer.from(presented);
  const wanted = Buffer.from(expected);
  if (actual.length === 0 || actual.length !== wanted.length) return false;
  return timingSafeEqual(actual, wanted);
}

function takeRateSlot(buckets, key, limit, windowMs, now) {
  const recent = (buckets.get(key) ?? []).filter((at) => now - at < windowMs);
  if (recent.length >= limit) {
    buckets.set(key, recent);
    return false;
  }
  recent.push(now);
  buckets.set(key, recent);
  if (buckets.size > 10000) {
    const oldest = buckets.keys().next().value;
    if (oldest) buckets.delete(oldest);
  }
  return true;
}

function sendJson(res, status, body) {
  res.statusCode = status;
  if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

/**
 * 独立 HTTP 进程。路由仍由 localDataPlugin 处理，便于和 Vite 内嵌模式共用契约。
 * 健康检查不要求网关令牌；/api/local-data 与 /api/assist 在设置 GATEWAY_TOKEN 后必须带令牌。
 */
export async function startHttpServer({
  port = 4174,
  host = '127.0.0.1',
  gatewayToken = process.env.GATEWAY_TOKEN ?? '',
  trustProxy = process.env.TRUST_PROXY === '1',
  rateLimit = positiveInt(process.env.ASSIST_RATE_LIMIT, 'ASSIST_RATE_LIMIT', DEFAULT_RATE_LIMIT),
  rateWindowMs = positiveInt(process.env.ASSIST_RATE_WINDOW_MS, 'ASSIST_RATE_WINDOW_MS', DEFAULT_RATE_WINDOW_MS),
  pluginOptions = {},
  log = console.log,
} = {}) {
  const plugin = localDataPlugin(pluginOptions);
  let handler;
  plugin.configureServer({ middlewares: { use: (fn) => { handler = fn; } } });
  const buckets = new Map();
  const dataSource = pluginOptions.config?.dataSource ?? null;
  const server = http.createServer(async (req, res) => {
    const requestId = randomUUID();
    const started = Date.now();
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    res.setHeader('X-Request-Id', requestId);
    const finish = (status) => {
      log(JSON.stringify({
        time: new Date().toISOString(),
        requestId,
        method: req.method,
        path: url.pathname,
        status,
        ms: Date.now() - started,
      }));
    };
    const end = res.end.bind(res);
    let logged = false;
    res.end = (...args) => {
      if (!logged) {
        logged = true;
        finish(res.statusCode || 200);
      }
      return end(...args);
    };
    try {
      if (url.pathname === '/health' || url.pathname === '/api/health') {
        sendJson(res, 200, { ok: true, dataSource });
        return;
      }
      const guarded = url.pathname.startsWith('/api/local-data/') || url.pathname.startsWith('/api/assist/');
      if (guarded && gatewayToken && !tokenMatches(presentedToken(req), gatewayToken)) {
        sendJson(res, 401, { error: '未通过访问控制。' });
        return;
      }
      if (url.pathname.startsWith('/api/assist/') && !(url.pathname === '/api/assist/status' && req.method === 'GET')) {
        const key = clientAddress(req, trustProxy);
        if (!takeRateSlot(buckets, key, rateLimit, rateWindowMs, Date.now())) {
          res.setHeader('Retry-After', String(Math.ceil(rateWindowMs / 1000)));
          sendJson(res, 429, { error: '辅助接口请求过于频繁，请稍后再试（可用环境变量 ASSIST_RATE_LIMIT 调整上限）。' });
          return;
        }
      }
      await handler(req, res, () => {
        sendJson(res, 404, { error: '没有这个接口。' });
      });
    } catch (error) {
      if (res.headersSent || res.writableEnded) return;
      sendJson(res, 500, { error: '接口处理失败。' });
    }
  });
  const requestTimeout = positiveInt(process.env.HTTP_REQUEST_TIMEOUT_MS, 'HTTP_REQUEST_TIMEOUT_MS', 310000);
  server.requestTimeout = requestTimeout;
  server.headersTimeout = Math.min(requestTimeout, 20000);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve());
  });
  const address = server.address();
  return {
    server,
    host,
    port: typeof address === 'object' && address ? address.port : port,
    rateLimit,
    rateWindowMs,
  };
}
