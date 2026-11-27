import { fileURLToPath } from 'node:url';

export const envFilePath = fileURLToPath(new URL('../.env', import.meta.url));

// 读取仓库根 .env（Node 20.12+ 内置），已存在的环境变量优先，便于临时覆盖。
export function readEnvFile(path = envFilePath) {
  try {
    process.loadEnvFile(path);
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  return process.env;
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
  return {
    dataSource,
    langfuse: {
      baseUrl,
      publicKey,
      secretKey,
      timeoutMs: positiveInt(env, 'LANGFUSE_TIMEOUT_MS', 15000),
      cacheTtlMs: positiveInt(env, 'LANGFUSE_CACHE_TTL_MS', 60000),
    },
  };
}
