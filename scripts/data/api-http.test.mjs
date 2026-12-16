import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createExportStore } from '../../services/api/export-store.mjs';
import { startHttpServer } from '../../services/api/http.mjs';

const config = {
  dataSource: 'export',
  langfuse: { projects: [] },
  assist: { configured: false, mode: 'off', model: null },
};

async function fixtureStore() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'api-http-'));
  await fs.writeFile(path.join(dir, 'traces.json'), JSON.stringify({
    traces: [{
      id: 't-smoke',
      name: 'smoke',
      sessionId: 's-smoke',
      timestamp: '2026-12-07T00:00:00.000Z',
      latency: 1,
      input: 'hello',
      output: 'ok',
      observations: [],
    }],
  }));
  return createExportStore(dir);
}

async function listen(extra = {}) {
  const store = await fixtureStore();
  return startHttpServer({
    port: 0,
    host: '127.0.0.1',
    gatewayToken: 'gate-test',
    rateLimit: 20,
    rateWindowMs: 60_000,
    log: () => {},
    pluginOptions: { config, stores: { export: store } },
    ...extra,
  });
}

async function get(port, pathname, headers) {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, { headers });
  const json = await response.json();
  return { status: response.status, json };
}

test('独立 API：健康检查、manifest 字段、会话与详情', async () => {
  const started = await listen();
  try {
    const health = await get(started.port, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
    assert.equal((await get(started.port, '/health')).status, 200);
    const denied = await get(started.port, '/api/local-data/manifest');
    assert.equal(denied.status, 401);
    const headers = { 'X-Gateway-Token': 'gate-test' };
    const manifest = await get(started.port, '/api/local-data/manifest', headers);
    assert.equal(manifest.status, 200);
    assert.equal(manifest.json.mode, 'local-export');
    assert.equal(manifest.json.traceCount, 1);
    assert.equal(typeof manifest.json.observationCount, 'number');
    const sessions = await get(started.port, '/api/local-data/sessions', headers);
    assert.equal(sessions.status, 200);
    const detail = await get(started.port, '/api/local-data/traces/t-smoke', headers);
    assert.equal(detail.status, 200);
    assert.equal(detail.json.id, 't-smoke');
  } finally {
    started.server.close();
  }
});

test('辅助接口超过 20 次/60 秒返回 429，且不带令牌仍是 401', async () => {
  const started = await listen();
  try {
    const headers = { 'X-Gateway-Token': 'gate-test', 'Content-Type': 'application/json' };
    for (let i = 0; i < 20; i += 1) {
      const response = await fetch(`http://127.0.0.1:${started.port}/api/assist/judge-gate`, {
        method: 'POST',
        headers,
        body: '{}',
      });
      assert.notEqual(response.status, 429);
      await response.arrayBuffer();
    }
    const limited = await fetch(`http://127.0.0.1:${started.port}/api/assist/judge-gate`, {
      method: 'POST',
      headers,
      body: '{}',
    });
    assert.equal(limited.status, 429);
    const body = await limited.json();
    assert.match(body.error, /频繁/);
    const blocked = await fetch(`http://127.0.0.1:${started.port}/api/assist/judge-gate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(blocked.status, 401);
  } finally {
    started.server.close();
  }
});

test('默认限流 30 次/60 秒：第 31 次才 429，文案提示可用 ASSIST_RATE_LIMIT 调整', async () => {
  // 一次完整级联最多 9+1 次调用，加上前置两个定位与网络重试，默认 20 偏紧；
  // 默认值提到 30（审查修复 #2）。显式传 rateLimit 的用例不受影响。
  const saved = process.env.ASSIST_RATE_LIMIT;
  delete process.env.ASSIST_RATE_LIMIT;
  const started = await listen({ rateLimit: undefined });
  try {
    const headers = { 'X-Gateway-Token': 'gate-test', 'Content-Type': 'application/json' };
    for (let i = 0; i < 30; i += 1) {
      const response = await fetch(`http://127.0.0.1:${started.port}/api/assist/judge-gate`, {
        method: 'POST',
        headers,
        body: '{}',
      });
      assert.notEqual(response.status, 429, `第 ${i + 1} 次不应 429`);
      await response.arrayBuffer();
    }
    const limited = await fetch(`http://127.0.0.1:${started.port}/api/assist/judge-gate`, {
      method: 'POST',
      headers,
      body: '{}',
    });
    assert.equal(limited.status, 429);
    const body = await limited.json();
    assert.match(body.error, /频繁/);
    assert.match(body.error, /ASSIST_RATE_LIMIT/, '429 文案应提示可用环境变量调整');
  } finally {
    if (saved !== undefined) process.env.ASSIST_RATE_LIMIT = saved;
    started.server.close();
  }
});

function runMain(env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['services/api/main.mjs'], {
      cwd: path.resolve(import.meta.dirname, '../..'),
      env: { ...process.env, ...env },
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('exit', (code) => resolve({ code, output }));
  });
}

test('缺 Langfuse 密钥时 API 进程拒绝启动，且不回显密钥', async () => {
  const { code, output } = await runMain({
    DATA_SOURCE: 'live',
    LANGFUSE_BASE_URL: '',
    LANGFUSE_PUBLIC_KEY: '',
    LANGFUSE_SECRET_KEY: '',
    PORT: '0',
    HOST: '127.0.0.1',
  });
  assert.notEqual(code, 0);
  assert.match(output, /LANGFUSE_/);
  assert.doesNotMatch(output, /sk-|pk-lf-/);
});

test('非法 PORT 时 API 进程拒绝启动', async () => {
  const { code, output } = await runMain({
    DATA_SOURCE: 'export',
    PORT: 'abc',
    HOST: '127.0.0.1',
  });
  assert.notEqual(code, 0);
  assert.match(output, /PORT/);
});
