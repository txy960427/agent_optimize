/** 本机模拟 deploy：静态 dist + /api 反代到独立 API。不用 vite preview。 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'apps/web/dist');
const api = process.env.VITE_API_PROXY || 'http://127.0.0.1:4280';
const port = Number(process.env.WEB_PORT || 8088);
const host = process.env.HOST || '127.0.0.1';
const token = process.env.GATEWAY_TOKEN || '';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  if (url.pathname.startsWith('/data/')) {
    res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ error: '原始数据目录不直接提供文件访问。' }));
    return;
  }
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') {
    const target = new URL(url.pathname + url.search, api);
    const headers = { ...req.headers, host: target.host };
    if (token) headers['x-gateway-token'] = token;
    delete headers['content-length'];
    const upstream = await fetch(target, {
      method: req.method,
      headers,
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : req,
      duplex: 'half',
    });
    res.writeHead(upstream.status, Object.fromEntries(upstream.headers));
    const buf = Buffer.from(await upstream.arrayBuffer());
    res.end(buf);
    return;
  }
  let filePath = path.join(dist, url.pathname === '/' ? 'index.html' : url.pathname);
  if (!filePath.startsWith(dist)) {
    res.writeHead(403);
    res.end('forbidden');
    return;
  }
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(dist, 'index.html');
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(port, host, () => {
  console.log(`prod-like web http://${host}:${port}/ -> api ${api}`);
});
