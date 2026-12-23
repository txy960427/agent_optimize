import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, roundViewFor } from '../../services/api/config.mjs';

const credentials = {
  LANGFUSE_BASE_URL: 'http://10.8.167.16:30000/',
  LANGFUSE_PUBLIC_KEY: 'pk-lf-test',
  LANGFUSE_SECRET_KEY: 'sk-lf-test',
};

test('191 整轮视图开关：默认原始，未配置/非法值都不启用', () => {
  const config = loadConfig(credentials);
  assert.deepEqual(config.roundView, { mode: 'raw', projectId: '' });
  assert.equal(roundViewFor({ id: 'f42e37d3', name: '10.8.167.191' }, config.roundView), false);
  const bad = loadConfig({ ...credentials, LANGFUSE_191_TRACE_MODE: 'auto', LANGFUSE_191_PROJECT_ID: 'f42e37d3' });
  assert.equal(bad.roundView.mode, 'raw');
  assert.equal(roundViewFor({ id: 'f42e37d3', name: '10.8.167.191' }, bad.roundView), false);
});

test('191 整轮视图开关：仅 merged + 项目 ID 精确匹配 191 时启用', () => {
  const config = loadConfig({ ...credentials, LANGFUSE_191_TRACE_MODE: 'merged', LANGFUSE_191_PROJECT_ID: 'f42e37d3' });
  assert.deepEqual(config.roundView, { mode: 'merged', projectId: 'f42e37d3' });
  assert.equal(roundViewFor({ id: 'f42e37d3', name: '10.8.167.191' }, config.roundView), true);
  assert.equal(roundViewFor({ id: 'other-id', name: '10.8.167.191' }, config.roundView), false);
  assert.equal(roundViewFor({ id: 'f42e37d3', name: '10.8.166.7' }, config.roundView), false);
  const unbound = loadConfig({ ...credentials, LANGFUSE_191_TRACE_MODE: 'merged' });
  assert.equal(unbound.roundView.mode, 'merged');
  assert.equal(roundViewFor({ id: 'f42e37d3', name: '10.8.167.191' }, unbound.roundView), false);
});
