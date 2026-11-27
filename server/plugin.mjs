import { createExportStore } from './export-store.mjs';
import { createLangfuseStore } from './langfuse-store.mjs';
import { loadConfig } from './config.mjs';
import { LangfuseApiError } from './langfuse-client.mjs';

// 数据源由 DATA_SOURCE 决定默认：live=内网Langfuse v4 API（默认），export=本地离线导出。
// 每个请求可用 ?source=live|export 运行时切换（右上角开关），无需重启；凭据只在服务端。
// 路由保持 /api/local-data/ 不变，前端契约不动。
export function localDataPlugin({ store, stores, config } = {}) {
  const resolved = config ?? loadConfig();
  const registry = stores ?? {
    live: resolved.langfuse?.baseUrl ? createLangfuseStore({ config: resolved }) : undefined,
    export: createExportStore(),
  };
  if (store) registry[resolved.dataSource] = store;
  const available = Object.keys(registry).filter(key => registry[key]);
  const defaultSource = available.includes(resolved.dataSource) ? resolved.dataSource : available[0];
  const pickStore = url => {
    const requested = url.searchParams.get('source');
    if (requested == null || requested === '') return { store: registry[defaultSource], source: defaultSource };
    if (!available.includes(requested)) {
      const error = new Error(`source 只支持 ${available.join(' 或 ')}，当前为 ${JSON.stringify(requested)}。`);
      error.statusCode = 400;
      throw error;
    }
    return { store: registry[requested], source: requested };
  };
  const install = server => {
    server.middlewares.use(async (req, res, next) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      let decoded;
      try { decoded = decodeURIComponent(url.pathname).replaceAll('\\', '/'); } catch { res.statusCode = 400; res.end('Invalid path'); return; }
      if (decoded.startsWith('/data/') || decoded.startsWith('/@fs/') && /\/data\//i.test(decoded)) {
        res.statusCode = 403; res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.end(JSON.stringify({ error: '原始数据目录不直接提供文件访问，请通过只读Trace接口读取。' })); return;
      }
      if (!url.pathname.startsWith('/api/local-data/')) return next();
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (req.method !== 'GET') { res.statusCode = 405; res.setHeader('Allow', 'GET'); res.end(JSON.stringify({ error: '此数据接口只允许只读GET请求。' })); return; }
      try {
        const route = url.pathname.slice('/api/local-data/'.length);
        let result;
        if (route === 'sources') {
          result = { default: defaultSource, available };
        } else {
          const { store: dataStore } = pickStore(url);
          // source 只用于选择数据源，不进入查询过滤参数。
          const query = new URLSearchParams(url.searchParams);
          query.delete('source');
          if (route === 'manifest') result = (await dataStore.load()).manifest;
          else if (route === 'traces') result = await dataStore.list(query);
          else if (route === 'sessions') result = await dataStore.sessions(query);
          else if (/^sessions\/[^/]+$/.test(route)) { result = await dataStore.session(decodeURIComponent(route.split('/')[1])); if (!result) { res.statusCode = 404; result = { error: '当前数据范围内没有这个Session。' }; } }
          else if (route === 'cases') result = (await dataStore.load()).cases;
          else if (route === 'guide-example') { result = await dataStore.guideExample(); if (!result) { res.statusCode = 404; result = { error: '当前数据中暂时没有可呈现的工具参数案例。' }; } }
          else if (/^traces\/[^/]+(?:\/raw)?$/.test(route)) {
            const id = decodeURIComponent(route.split('/')[1]);
            if (route.endsWith('/raw')) result = dataStore.raw ? await dataStore.raw(id) : (await dataStore.load()).records.get(id)?.raw;
            else result = await dataStore.detail(id);
            if (!result) { res.statusCode = 404; result = { error: '当前数据范围内没有这条Trace。请重新查询或核对数据来源。' }; }
          } else { res.statusCode = 404; result = { error: '没有这个数据读取入口。' }; }
        }
        res.end(JSON.stringify(result));
      } catch (error) {
        if (error instanceof LangfuseApiError) {
          res.statusCode = error.kind === 'auth' ? 502 : error.kind === 'timeout' ? 504 : 503;
        } else {
          res.statusCode = error.statusCode ?? 503;
        }
        let message = error instanceof Error ? error.message : String(error);
        // 兜底：任何报错文本不得回显凭据。
        for (const secret of [resolved?.langfuse?.secretKey, resolved?.langfuse?.publicKey]) {
          if (secret) message = message.replaceAll(secret, '[已隐藏凭据]');
        }
        res.end(JSON.stringify({ error: '数据读取失败：' + message }));
      }
    });
  };
  return { name: 'local-langfuse-data', configureServer: install, configurePreviewServer: install };
}
