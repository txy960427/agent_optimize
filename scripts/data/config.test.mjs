import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadConfig } from '../../server/config.mjs';

const credentials = {
  LANGFUSE_BASE_URL: 'http://10.8.167.16:30000/',
  LANGFUSE_PUBLIC_KEY: 'pk-lf-test',
  LANGFUSE_SECRET_KEY: 'sk-lf-test',
};

test('凭据文件不进入Git', () => {
  const ignore = readFileSync(new URL('../../.gitignore', import.meta.url), 'utf8');
  const lines = ignore.split(/\r?\n/).map((line) => line.trim());
  assert(lines.includes('.env'), '.gitignore 必须排除 .env');
});

test('默认读取实时数据源，归一化地址并保留凭据', () => {
  const config = loadConfig(credentials);
  assert.equal(config.dataSource, 'live');
  assert.equal(config.langfuse.baseUrl, 'http://10.8.167.16:30000');
  assert.equal(config.langfuse.publicKey, 'pk-lf-test');
  assert.equal(config.langfuse.secretKey, 'sk-lf-test');
  assert.equal(config.langfuse.timeoutMs, 15000);
  assert.equal(config.langfuse.cacheTtlMs, 60000);
});

test('DATA_SOURCE=export 切回离线导出', () => {
  const config = loadConfig({ ...credentials, DATA_SOURCE: 'export' });
  assert.equal(config.dataSource, 'export');
});

test('未知数据源立即报错，不静默回退', () => {
  assert.throws(() => loadConfig({ ...credentials, DATA_SOURCE: 'mock' }), /DATA_SOURCE/);
});

test('实时模式缺少凭据时列出缺失变量名，且不泄露已有密钥值', () => {
  let message = '';
  try {
    loadConfig({ LANGFUSE_BASE_URL: 'http://10.8.167.16:30000', LANGFUSE_SECRET_KEY: 'sk-lf-secret-value' });
  } catch (error) {
    message = error.message;
  }
  assert.match(message, /LANGFUSE_PUBLIC_KEY/);
  assert(!message.includes('sk-lf-secret-value'), '报错信息不得包含密钥值');
});

test('离线模式不要求Langfuse凭据', () => {
  const config = loadConfig({ DATA_SOURCE: 'export' });
  assert.equal(config.dataSource, 'export');
});

test('超时与缓存时长可配置，非法数值拒绝', () => {
  const config = loadConfig({ ...credentials, LANGFUSE_TIMEOUT_MS: '20000', LANGFUSE_CACHE_TTL_MS: '30000' });
  assert.equal(config.langfuse.timeoutMs, 20000);
  assert.equal(config.langfuse.cacheTtlMs, 30000);
  assert.throws(() => loadConfig({ ...credentials, LANGFUSE_TIMEOUT_MS: '-5' }), /LANGFUSE_TIMEOUT_MS/);
  assert.throws(() => loadConfig({ ...credentials, LANGFUSE_CACHE_TTL_MS: 'abc' }), /LANGFUSE_CACHE_TTL_MS/);
});
