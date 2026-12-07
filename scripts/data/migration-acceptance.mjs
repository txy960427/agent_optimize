/**
 * 生产迁移验收打点：步骤 0–9 中可用脚本复现的项。
 * 运行：node scripts/data/migration-acceptance.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createExportStore } from '../../services/api/export-store.mjs';
import { startHttpServer } from '../../services/api/http.mjs';
import {
  exportInvestigationBundle,
  parseInvestigationBundle,
} from '@agent-optimize/shared/investigation-transfer.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const results = [];

function record(id, ok, detail) {
  results.push({ id, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${detail}`);
}

async function get(port, pathname, headers) {
  const response = await fetch(`http://127.0.0.1:${port}${pathname}`, { headers });
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: response.status, json, text };
}

// 1.3 agent-lab 不在生产默认目标
{
  const rootPkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
  const compose = await fs.readFile(path.join(root, 'deploy/docker-compose.yml'), 'utf8');
  const dockerWeb = await fs.readFile(path.join(root, 'deploy/Dockerfile.web'), 'utf8');
  const ok = !JSON.stringify(rootPkg.scripts).includes('agent-lab')
    && !compose.includes('agent-lab')
    && !dockerWeb.includes('agent-lab');
  record('1.3', ok, '生产脚本与镜像不含 apps/agent-lab');
}

// 2.1 不再使用 ../../shared 相对路径（源码）
{
  const hits = [];
  async function walk(dir) {
    for (const ent of await fs.readdir(dir, { withFileTypes: true })) {
      if (['node_modules', 'dist', '.git', 'web'].includes(ent.name)) continue;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) await walk(p);
      else if (/\.(ts|tsx|mjs)$/.test(ent.name)) {
        const text = await fs.readFile(p, 'utf8');
        if (/from ['"](?:\.\.\/)+shared\//.test(text) || /from ['"]\.\.\/\.\.\/shared\//.test(text)) {
          hits.push(path.relative(root, p));
        }
      }
    }
  }
  await walk(path.join(root, 'apps/web/src'));
  await walk(path.join(root, 'services/api'));
  record('2.1', hits.length === 0, hits.length ? `仍有相对 shared：${hits.join(', ')}` : '已用 @agent-optimize/shared');
}

// 4.2 / 6.2 dist 无密钥与服务端模块名
{
  const assets = path.join(root, 'apps/web/dist/assets');
  const files = await fs.readdir(assets);
  const js = files.filter((name) => name.endsWith('.js'));
  assert.ok(js.length, '需要先 npm run build');
  const needles = ['LANGFUSE_SECRET', 'ASSIST_LLM', 'langfuse-client', 'loadConfig', 'LANGFUSE_PUBLIC_KEY'];
  const found = [];
  for (const name of js) {
    const text = await fs.readFile(path.join(assets, name), 'utf8');
    for (const needle of needles) {
      if (text.includes(needle)) found.push(`${name}:${needle}`);
    }
  }
  record('4.2', found.length === 0, found.length ? found.join(', ') : 'dist 无密钥/服务端模块名');
  record('6.2-bundle', found.length === 0, '同 4.2 bundle 检查');
}

// 3.x / 7.x / 9.x 独立 API
{
  const dir = await fs.mkdtemp(path.join(root, 'tmp-accept-'));
  await fs.writeFile(path.join(dir, 'traces.json'), JSON.stringify({
    traces: [{
      id: 't-accept',
      name: 'accept',
      sessionId: 's-accept',
      timestamp: '2026-12-07T00:00:00.000Z',
      latency: 1,
      input: 'hello',
      output: 'ok',
      observations: [],
    }],
  }));
  const store = createExportStore(dir);
  const started = await startHttpServer({
    port: 0,
    host: '127.0.0.1',
    gatewayToken: 'accept-token',
    rateLimit: 20,
    rateWindowMs: 60_000,
    log: () => {},
    pluginOptions: {
      config: { dataSource: 'export', langfuse: { projects: [] }, assist: { configured: false, mode: 'off', model: null } },
      stores: { export: store },
    },
  });
  try {
    const health = await get(started.port, '/api/health');
    record('9.1', health.status === 200 && health.json?.ok === true, JSON.stringify(health.json));

    const denied = await get(started.port, '/api/local-data/manifest');
    record('7.1', denied.status === 401, `status=${denied.status}`);

    const headers = { 'X-Gateway-Token': 'accept-token' };
    const manifest = await get(started.port, '/api/local-data/manifest', headers);
    record('3.1', manifest.status === 200 && manifest.json?.mode === 'local-export' && manifest.json?.traceCount === 1,
      JSON.stringify({ mode: manifest.json?.mode, traceCount: manifest.json?.traceCount }));

    const sessions = await get(started.port, '/api/local-data/sessions', headers);
    const detail = await get(started.port, '/api/local-data/traces/t-accept', headers);
    record('3.2-read', sessions.status === 200 && detail.status === 200 && detail.json?.id === 't-accept',
      `sessions=${sessions.status} detail=${detail.status}`);
    record('7.2', sessions.status === 200 && detail.status === 200,
      '带 GATEWAY_TOKEN 后 sessions/trace 可读');

    const lost = await get(started.port, '/api/local-data/manifest');
    record('7.4', lost.status === 401, `失去令牌后 status=${lost.status}`);

    const assistHeaders = { ...headers, 'Content-Type': 'application/json' };
    let limited = false;
    for (let i = 0; i < 21; i += 1) {
      const response = await fetch(`http://127.0.0.1:${started.port}/api/assist/judge-gate`, {
        method: 'POST',
        headers: assistHeaders,
        body: '{}',
      });
      if (response.status === 429) {
        limited = true;
        break;
      }
      await response.arrayBuffer();
    }
    record('9.2', limited, '60 秒内第 21 次 assist 返回 429');
  } finally {
    started.server.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
}

// 3.3 PORT/HOST/DATA_SOURCE
{
  const child = spawn(process.execPath, ['services/api/main.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      DATA_SOURCE: 'export',
      PORT: '0',
      HOST: '127.0.0.1',
    },
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const listening = /API listening on http:\/\/127\.0\.0\.1:\d+/.test(output);
  record('3.3', listening, output.trim().split('\n').slice(0, 2).join(' | '));
  child.kill();
  record('3.4', listening, '不启动 Vite 时 API 可独立监听');
}

// 6.1 缺密钥拒绝启动
{
  const child = spawn(process.execPath, ['services/api/main.mjs'], {
    cwd: root,
    env: {
      ...process.env,
      DATA_SOURCE: 'live',
      LANGFUSE_BASE_URL: '',
      LANGFUSE_PUBLIC_KEY: '',
      LANGFUSE_SECRET_KEY: '',
      PORT: '0',
      HOST: '127.0.0.1',
    },
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const code = await new Promise((resolve) => child.on('exit', resolve));
  record('6.1', code !== 0 && /LANGFUSE_/.test(output) && !/sk-|pk-lf-/.test(output),
    `exit=${code}`);
}

// 8.x 导出导入
{
  const bundle = exportInvestigationBundle([{
    id: 'inv-1',
    traceId: 'trace-1',
    sourceFingerprint: 'fp-1',
    issueBrief: '应前台打开',
    answers: { D2: 'no' },
    notes: { D2: '后台打开了' },
    observations: [{ id: 'o1', input: '全文' }],
    apiKey: 'sk-test',
  }]);
  const text = JSON.stringify(bundle);
  const parsed = parseInvestigationBundle(text);
  record('8.2', !text.includes('sk-test') && !text.includes('全文') && !parsed.investigations[0].observations,
    '导出无密钥与 Trace 原文');
  record('8.1-fields', parsed.investigations[0].traceId === 'trace-1'
    && parsed.investigations[0].sourceFingerprint === 'fp-1'
    && parsed.investigations[0].answers?.D2 === 'no',
    '结论字段保留');
  record('8.3-design', parsed.droppedEmbeddedTrace === true || !parsed.investigations[0].observations,
    '导入后不含内嵌原文，需 API 重拉');
}

const failed = results.filter((item) => !item.ok);
console.log(`\n${results.length - failed.length}/${results.length} scripted checks passed`);
if (failed.length) {
  console.error(failed.map((item) => item.id).join(', '));
  process.exit(1);
}
