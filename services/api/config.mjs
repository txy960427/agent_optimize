import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const envFilePath = fileURLToPath(new URL('../../.env', import.meta.url));

// 读取仓库根 .env（Node 20.12+ 内置），已存在的环境变量优先，便于临时覆盖。
function readEnvFile(path = envFilePath) {
  try {
    process.loadEnvFile(path);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  return process.env;
}

function langfuseProjectId(publicKey) {
  return createHash('sha256').update(publicKey).digest('hex').slice(0, 8);
}

// 191 整轮视图开关：LANGFUSE_191_TRACE_MODE 只认 merged，其余（含未配置/非法值）一律 raw；
// LANGFUSE_191_PROJECT_ID 绑定实际项目 ID，避免仅凭项目名启用。
export function readRoundView(env) {
  const mode = (env.LANGFUSE_191_TRACE_MODE ?? '').trim().toLowerCase();
  return {
    mode: mode === 'merged' ? 'merged' : 'raw',
    projectId: (env.LANGFUSE_191_PROJECT_ID ?? '').trim(),
  };
}

export function roundViewFor(project, roundView) {
  return Boolean(
    roundView && roundView.mode === 'merged' && roundView.projectId &&
    project?.name === '10.8.167.191' && project?.id === roundView.projectId,
  );
}

// 通用语义解析开关：默认 legacy；仅显式 v2 且绑定白名单项目/来源才启用。shadow 供旁路对照，不改变主响应。
export function readTraceSemantic(env) {
  const raw = (env.TRACE_SEMANTIC_MODE ?? '').trim().toLowerCase();
  const mode = ['legacy', 'shadow', 'v2'].includes(raw) ? raw : 'legacy';
  const projects = String(env.TRACE_SEMANTIC_PROJECTS ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return { mode, projects };
}

export function traceSemanticModeFor(project, policy, source = 'live') {
  if (!policy || !['shadow', 'v2'].includes(policy.mode)) return 'legacy';
  const allow = policy.projects ?? [];
  if (!allow.length) return 'legacy';
  if (allow.includes('*')) return policy.mode;
  if (source === 'export' && allow.includes('export')) return policy.mode;
  if (project && allow.includes(project.id)) return policy.mode;
  if (project?.name && allow.includes(project.name)) return policy.mode;
  return 'legacy';
}

const positiveInt = (env, name, fallback) => {
  const raw = env[name];
  if (raw == null || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0 || !Number.isInteger(value)) {
    throw new Error(`${name} 必须是正整数毫秒数，当前值不合法。`);
  }
  return value;
};

export function loadConfig(env = readEnvFile()) {
  const dataSource = (env.DATA_SOURCE ?? 'live').trim().toLowerCase();
  if (!['live', 'export'].includes(dataSource)) {
    throw new Error(`DATA_SOURCE 只支持 live 或 export，当前为 ${JSON.stringify(env.DATA_SOURCE)}。`);
  }
  const baseUrl = (env.LANGFUSE_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const publicKey = (env.LANGFUSE_PUBLIC_KEY ?? '').trim();
  const secretKey = (env.LANGFUSE_SECRET_KEY ?? '').trim();
  if (dataSource === 'live') {
    const missing = [
      ['LANGFUSE_BASE_URL', baseUrl],
      ['LANGFUSE_PUBLIC_KEY', publicKey],
      ['LANGFUSE_SECRET_KEY', secretKey],
    ].filter(([, value]) => !value).map(([name]) => name);
    // 只报变量名，不回显任何已配置的密钥值。
    if (missing.length) throw new Error(`实时模式缺少环境变量：${missing.join('、')}。请在仓库根 .env 中配置。`);
  }
  const projects = readProjects(env, baseUrl, publicKey, secretKey);
  return {
    dataSource,
    // 191 整轮视图开关：默认 raw；只有显式 merged 且绑定项目 ID 与配置名匹配才启用。
    roundView: readRoundView(env),
    traceSemantic: readTraceSemantic(env),
    langfuse: {
      baseUrl,
      publicKey,
      secretKey,
      timeoutMs: positiveInt(env, 'LANGFUSE_TIMEOUT_MS', 15000),
      cacheTtlMs: positiveInt(env, 'LANGFUSE_CACHE_TTL_MS', 60000),
      projects,
    },
    // DEBUG 控制台只读代理（可选）：未配置时 /api/debug-console/* 返回 503 提示，不影响其他接口。
    debugConsole: {
      baseUrl: (env.DEBUG_CONSOLE_URL ?? '').trim().replace(/\/+$/, ''),
      timeoutMs: positiveInt(env, 'DEBUG_CONSOLE_TIMEOUT_MS', 8000),
      // 聊天页地址（可选）：缺省由调试台地址同源推导 /ucopilot-ui?debug。
      chatPageUrl: (env.CHAT_PAGE_URL ?? '').trim(),
    },
    assist: readAssist(env),
  };
}

// 辅助定位 LLM：可选。mode=mock 不需密钥，便于本地联调；live 走 OpenAI 兼容接口。
function readAssist(env) {
  const mode = (env.ASSIST_LLM_MODE ?? '').trim().toLowerCase() || (
    (env.ASSIST_LLM_BASE_URL ?? '').trim() || (env.ASSIST_LLM_API_KEY ?? '').trim() ? 'live' : 'off'
  );
  const baseUrl = (env.ASSIST_LLM_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const apiKey = (env.ASSIST_LLM_API_KEY ?? '').trim();
  const model = (env.ASSIST_LLM_MODEL ?? '').trim() || (mode === 'mock' ? 'mock-model' : '');
  const configured = mode === 'mock' || (mode === 'live' && !!baseUrl && !!apiKey && !!model);
  return {
    mode: configured ? mode : 'off',
    configured,
    baseUrl,
    apiKey,
    model,
    timeoutMs: positiveInt(env, 'ASSIST_LLM_TIMEOUT_MS', 300000),
    referenceMode: ['short_quote', 'source_only', 'off'].includes(env.ASSIST_REFERENCE_MODE) ? env.ASSIST_REFERENCE_MODE : 'short_quote',
  };
}

// 默认项目用 LANGFUSE_PUBLIC_KEY；其余项目用 LANGFUSE_PROJECT_2_*、_3_*……
// 同名变量在 .env 里只会留下一组，所以不能靠重复粘贴密钥来接多个项目。
function readProjects(env, baseUrl, publicKey, secretKey) {
  const projects = [];
  const seen = new Set();
  const add = (key, secret, url, name) => {
    if (!key || seen.has(key)) return;
    seen.add(key);
    projects.push({
      id: langfuseProjectId(key),
      name: (name ?? '').trim(),
      publicKey: key,
      secretKey: secret,
      baseUrl: (url || baseUrl).trim().replace(/\/+$/, ''),
    });
  };
  if (publicKey && secretKey) add(publicKey, secretKey, baseUrl, env.LANGFUSE_PROJECT_NAME);
  const indexes = new Set();
  for (const key of Object.keys(env)) {
    const match = /^LANGFUSE_PROJECT_(\d+)_(?:PUBLIC_KEY|SECRET_KEY)$/.exec(key);
    if (match) indexes.add(Number(match[1]));
  }
  for (const index of [...indexes].sort((a, b) => a - b)) {
    const prefix = `LANGFUSE_PROJECT_${index}_`;
    const key = (env[prefix + 'PUBLIC_KEY'] ?? '').trim();
    const secret = (env[prefix + 'SECRET_KEY'] ?? '').trim();
    if (!key || !secret) {
      const missing = [!key && prefix + 'PUBLIC_KEY', !secret && prefix + 'SECRET_KEY'].filter(Boolean);
      throw new Error(`缺少环境变量：${missing.join('、')}。请在仓库根 .env 中配置。`);
    }
    add(key, secret, env[prefix + 'BASE_URL'] ?? baseUrl, env[prefix + 'NAME']);
  }
  return projects;
}
