import { createExportStore } from './export-store.mjs';
import { createLangfuseStore } from './langfuse-store.mjs';
import { loadConfig } from './config.mjs';
import { createLangfuseClient, LangfuseApiError } from './langfuse-client.mjs';
import {
  judgeAssemblyInput,
  judgeDecisionInput,
  judgeEnvironmentInput,
  judgeExecutionInput,
  judgeGateInput,
  judgeHistoryInput,
  judgeSelectionInput,
  locateSessionTrace,
  locateTraceStep,
  readRequestBody,
} from './assist-locate.mjs';

// 数据源由 DATA_SOURCE 决定默认：live=内网Langfuse v4 API（默认），export=本地离线导出。
// 每个请求可用 ?source=live|export 运行时切换（右上角开关），无需重启；凭据只在服务端。
// 多个 Langfuse 项目各自独立缓存，用 ?project= 切换，不把观测混在一起。
// 路由保持 /api/local-data/ 不变，前端契约不动。
function withProject(resolved, project) {
  return {
    ...resolved,
    langfuse: {
      ...resolved.langfuse,
      baseUrl: project.baseUrl,
      publicKey: project.publicKey,
      secretKey: project.secretKey,
    },
  };
}

export function localDataPlugin({ store, stores, config, liveStores } = {}) {
  const resolved = config ?? loadConfig();
  const projects = resolved.langfuse?.projects ?? [];
  const projectStores = liveStores ?? ((stores || store) ? new Map() : new Map(projects.map(project => [
    project.id,
    createLangfuseStore({ config: withProject(resolved, project) }),
  ])));
  const registry = stores ?? {
    live: projectStores.get(projects[0]?.id) ?? (resolved.langfuse?.baseUrl ? createLangfuseStore({ config: resolved }) : undefined),
    export: createExportStore(),
  };
  if (store) registry[resolved.dataSource] = store;
  const available = Object.keys(registry).filter(key => registry[key]);
  const defaultSource = available.includes(resolved.dataSource) ? resolved.dataSource : available[0];
  const defaultProject = projects.find(project => projectStores.has(project.id))?.id ?? null;
  let projectNames;
  const catalog = async () => {
    const visible = projects.filter(project => projectStores.has(project.id));
    if (visible.every(project => project.name)) return visible.map(project => ({ id: project.id, name: project.name }));
    projectNames ??= Promise.all(visible.map(async project => {
      if (project.name) return { id: project.id, name: project.name };
      try {
        const client = createLangfuseClient({
          baseUrl: project.baseUrl,
          publicKey: project.publicKey,
          secretKey: project.secretKey,
          timeoutMs: resolved.langfuse?.timeoutMs ?? 15000,
          retries: 1,
        });
        const list = await client.projects();
        return { id: project.id, name: list[0]?.name || project.id };
      } catch {
        return { id: project.id, name: project.id };
      }
    }));
    return projectNames;
  };
  const pickStore = url => {
    const requested = url.searchParams.get('source');
    const source = requested == null || requested === '' ? defaultSource : requested;
    if (!available.includes(source)) {
      const error = new Error(`source 只支持 ${available.join(' 或 ')}，当前为 ${JSON.stringify(requested)}。`);
      error.statusCode = 400;
      throw error;
    }
    let dataStore = registry[source];
    if (source === 'live') {
      const project = url.searchParams.get('project');
      if (project) {
        dataStore = projectStores.get(project);
        if (!dataStore) {
          const error = new Error(`project 不是已配置的 Langfuse 项目，当前为 ${JSON.stringify(project)}。`);
          error.statusCode = 400;
          throw error;
        }
      }
    }
    return { store: dataStore, source };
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
      const isLocalData = url.pathname.startsWith('/api/local-data/');
      const isAssist = url.pathname.startsWith('/api/assist/');
      if (!isLocalData && !isAssist) return next();
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      try {
        if (isAssist) {
          const route = url.pathname.slice('/api/assist/'.length);
          if (route === 'status' && req.method === 'GET') {
            res.end(JSON.stringify({
              configured: !!resolved.assist?.configured,
              mode: resolved.assist?.mode ?? 'off',
              referenceMode: resolved.assist?.referenceMode ?? 'short_quote',
              model: resolved.assist?.configured ? resolved.assist.model : null,
            }));
            return;
          }
          if (route === 'locate-trace' && req.method === 'POST') {
            const body = await readRequestBody(req);
            const sourceParam = new URLSearchParams();
            if (body.source) sourceParam.set('source', String(body.source));
            if (body.project) sourceParam.set('project', String(body.project));
            const pickUrl = new URL(`http://127.0.0.1/?${sourceParam}`);
            const { store: dataStore } = pickStore(pickUrl);
            const session = body.sessionId ? await dataStore.session(String(body.sessionId)) : null;
            const result = await locateSessionTrace({
              config: resolved,
              sessionId: body.sessionId,
              issue: body.issue,
              issueBrief: body.issueBrief,
              symptom: body.symptom,
              expected: body.expected,
              traces: session?.traces ?? [],
              referenceMode: resolved.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if (!result.ok) {
              res.statusCode = result.code === 'disabled' ? 503
                : result.code === 'bad_request' ? 400
                  : result.code === 'not_found' ? 404
                    : 422;
              res.end(JSON.stringify({
                ok: false,
                code: result.code,
                error: result.error,
                ...(result.raw ? { raw: result.raw } : {}),
              }));
              return;
            }
            res.end(JSON.stringify({
              ok: true,
              mode: result.mode,
              model: result.model,
              result: result.value,
              raw: result.raw,
              prompt: result.prompt,
              citationContext: result.citationContext,
              timings: result.timings,
              usage: result.usage,
            }));
            return;
          }
          if (route === 'locate-step' && req.method === 'POST') {
            const body = await readRequestBody(req);
            const result = await locateTraceStep({
              config: resolved,
              traceId: body.traceId,
              issue: body.issue,
              steps: body.steps,
              requestPreview: body.requestPreview,
              outputPreview: body.outputPreview,
              referenceMode: resolved.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if (!result.ok) {
              res.statusCode = result.code === 'disabled' ? 503
                : result.code === 'bad_request' ? 400
                  : result.code === 'not_found' ? 404
                    : 422;
              res.end(JSON.stringify({
                ok: false,
                code: result.code,
                error: result.error,
                ...(result.raw ? { raw: result.raw } : {}),
              }));
              return;
            }
            res.end(JSON.stringify({
              ok: true,
              mode: result.mode,
              model: result.model,
              result: result.value,
              raw: result.raw,
              prompt: result.prompt,
              citationContext: result.citationContext,
              timings: result.timings,
              usage: result.usage,
            }));
            return;
          }
          if (route === 'judge-gate' && req.method === 'POST') {
            const body = await readRequestBody(req);
            const result = await judgeGateInput({
              config: resolved,
              issueBrief: body.issueBrief ?? body.issue,
              sessionId: body.sessionId,
              traceId: body.traceId,
              stepLabel: body.stepLabel,
              stepIndex: body.stepIndex,
              stepCount: body.stepCount,
              observationName: body.observationName,
              traceStepsJson: body.traceStepsJson,
              sessionNeighborsJson: body.sessionNeighborsJson,
              cascadePriorJson: body.cascadePriorJson,
              criteriaText: body.criteriaText,
              materials: body.materials,
              breakdown: body.breakdown,
              referenceMode: resolved.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if (!result.ok) {
              res.statusCode = result.code === 'disabled' ? 503
                : result.code === 'bad_request' ? 400
                  : result.code === 'not_found' ? 404
                    : 422;
              res.end(JSON.stringify({
                ok: false,
                code: result.code,
                error: result.error,
                ...(result.raw ? { raw: result.raw } : {}),
              }));
              return;
            }
            res.end(JSON.stringify({
              ok: true,
              mode: result.mode,
              model: result.model,
              result: result.value,
              raw: result.raw,
              prompt: result.prompt,
              citationContext: result.citationContext,
              timings: result.timings,
              usage: result.usage,
            }));
            return;
          }
          if (route === 'judge-decision' && req.method === 'POST') {
            const body = await readRequestBody(req);
            const result = await judgeDecisionInput({
              config: resolved,
              issueBrief: body.issueBrief ?? body.issue,
              sessionId: body.sessionId,
              traceId: body.traceId,
              stepLabel: body.stepLabel,
              stepIndex: body.stepIndex,
              stepCount: body.stepCount,
              observationName: body.observationName,
              traceStepsJson: body.traceStepsJson,
              sessionNeighborsJson: body.sessionNeighborsJson,
              cascadePriorJson: body.cascadePriorJson,
              criteriaText: body.criteriaText,
              materials: body.materials,
              decisionBreakdown: body.decisionBreakdown,
              referenceMode: resolved.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if (!result.ok) {
              res.statusCode = result.code === 'disabled' ? 503
                : result.code === 'bad_request' ? 400
                  : result.code === 'not_found' ? 404
                    : 422;
              res.end(JSON.stringify({
                ok: false,
                code: result.code,
                error: result.error,
                ...(result.raw ? { raw: result.raw } : {}),
              }));
              return;
            }
            res.end(JSON.stringify({
              ok: true,
              mode: result.mode,
              model: result.model,
              result: result.value,
              raw: result.raw,
              prompt: result.prompt,
              citationContext: result.citationContext,
              timings: result.timings,
              usage: result.usage,
            }));
            return;
          }
          if (route === 'judge-assembly' && req.method === 'POST') {
            const body = await readRequestBody(req);
            const result = await judgeAssemblyInput({
              config: resolved,
              issueBrief: body.issueBrief ?? body.issue,
              sessionId: body.sessionId,
              traceId: body.traceId,
              stepLabel: body.stepLabel,
              stepIndex: body.stepIndex,
              stepCount: body.stepCount,
              observationName: body.observationName,
              traceStepsJson: body.traceStepsJson,
              sessionNeighborsJson: body.sessionNeighborsJson,
              cascadePriorJson: body.cascadePriorJson,
              criteriaText: body.criteriaText,
              materials: body.materials,
              breakdown: body.breakdown,
              structure: body.structure,
              referenceMode: resolved.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if (!result.ok) {
              res.statusCode = result.code === 'disabled' ? 503
                : result.code === 'bad_request' ? 400
                  : result.code === 'not_found' ? 404
                    : 422;
              res.end(JSON.stringify({
                ok: false,
                code: result.code,
                error: result.error,
                ...(result.raw ? { raw: result.raw } : {}),
              }));
              return;
            }
            res.end(JSON.stringify({
              ok: true,
              mode: result.mode,
              model: result.model,
              result: result.value,
              raw: result.raw,
              prompt: result.prompt,
              citationContext: result.citationContext,
              timings: result.timings,
              usage: result.usage,
            }));
            return;
          }
          if (route === 'judge-selection' && req.method === 'POST') {
            const body = await readRequestBody(req);
            const result = await judgeSelectionInput({
              config: resolved,
              issueBrief: body.issueBrief ?? body.issue,
              sessionId: body.sessionId,
              traceId: body.traceId,
              stepLabel: body.stepLabel,
              stepIndex: body.stepIndex,
              stepCount: body.stepCount,
              observationName: body.observationName,
              traceStepsJson: body.traceStepsJson,
              sessionNeighborsJson: body.sessionNeighborsJson,
              cascadePriorJson: body.cascadePriorJson,
              criteriaText: body.criteriaText,
              materials: body.materials,
              selectionBreakdown: body.selectionBreakdown,
              referenceMode: resolved.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if (!result.ok) {
              res.statusCode = result.code === 'disabled' ? 503
                : result.code === 'bad_request' ? 400
                  : result.code === 'not_found' ? 404
                    : 422;
              res.end(JSON.stringify({
                ok: false,
                code: result.code,
                error: result.error,
                ...(result.raw ? { raw: result.raw } : {}),
              }));
              return;
            }
            res.end(JSON.stringify({
              ok: true,
              mode: result.mode,
              model: result.model,
              result: result.value,
              raw: result.raw,
              prompt: result.prompt,
              citationContext: result.citationContext,
              timings: result.timings,
              usage: result.usage,
            }));
            return;
          }
          if (route === 'judge-execution' && req.method === 'POST') {
            const body = await readRequestBody(req);
            const result = await judgeExecutionInput({
              config: resolved,
              issueBrief: body.issueBrief ?? body.issue,
              sessionId: body.sessionId,
              traceId: body.traceId,
              stepLabel: body.stepLabel,
              stepIndex: body.stepIndex,
              stepCount: body.stepCount,
              observationName: body.observationName,
              traceStepsJson: body.traceStepsJson,
              sessionNeighborsJson: body.sessionNeighborsJson,
              cascadePriorJson: body.cascadePriorJson,
              criteriaText: body.criteriaText,
              materials: body.materials,
              executionBreakdown: body.executionBreakdown,
              referenceMode: resolved.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if (!result.ok) {
              res.statusCode = result.code === 'disabled' ? 503
                : result.code === 'bad_request' ? 400
                  : result.code === 'not_found' ? 404
                    : 422;
              res.end(JSON.stringify({
                ok: false,
                code: result.code,
                error: result.error,
                ...(result.raw ? { raw: result.raw } : {}),
              }));
              return;
            }
            res.end(JSON.stringify({
              ok: true,
              mode: result.mode,
              model: result.model,
              result: result.value,
              raw: result.raw,
              prompt: result.prompt,
              citationContext: result.citationContext,
              timings: result.timings,
              usage: result.usage,
            }));
            return;
          }
          if (route === 'judge-history' && req.method === 'POST') {
            const body = await readRequestBody(req);
            const result = await judgeHistoryInput({
              config: resolved,
              issueBrief: body.issueBrief ?? body.issue,
              sessionId: body.sessionId,
              traceId: body.traceId,
              stepLabel: body.stepLabel,
              stepIndex: body.stepIndex,
              stepCount: body.stepCount,
              observationName: body.observationName,
              traceStepsJson: body.traceStepsJson,
              sessionNeighborsJson: body.sessionNeighborsJson,
              cascadePriorJson: body.cascadePriorJson,
              criteriaText: body.criteriaText,
              materials: body.materials,
              historyBreakdown: body.historyBreakdown,
              referenceMode: resolved.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if (!result.ok) {
              res.statusCode = result.code === 'disabled' ? 503
                : result.code === 'bad_request' ? 400
                  : result.code === 'not_found' ? 404
                    : 422;
              res.end(JSON.stringify({
                ok: false,
                code: result.code,
                error: result.error,
                ...(result.raw ? { raw: result.raw } : {}),
              }));
              return;
            }
            res.end(JSON.stringify({
              ok: true,
              mode: result.mode,
              model: result.model,
              result: result.value,
              raw: result.raw,
              prompt: result.prompt,
              citationContext: result.citationContext,
              timings: result.timings,
              usage: result.usage,
            }));
            return;
          }
          if (route === 'judge-environment' && req.method === 'POST') {
            const body = await readRequestBody(req);
            const result = await judgeEnvironmentInput({
              config: resolved,
              issueBrief: body.issueBrief ?? body.issue,
              sessionId: body.sessionId,
              traceId: body.traceId,
              stepLabel: body.stepLabel,
              stepIndex: body.stepIndex,
              stepCount: body.stepCount,
              observationName: body.observationName,
              traceStepsJson: body.traceStepsJson,
              sessionNeighborsJson: body.sessionNeighborsJson,
              cascadePriorJson: body.cascadePriorJson,
              criteriaText: body.criteriaText,
              materials: body.materials,
              environmentRecords: body.environmentRecords,
              referenceMode: resolved.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if (!result.ok) {
              res.statusCode = result.code === 'disabled' ? 503
                : result.code === 'bad_request' ? 400
                  : result.code === 'not_found' ? 404
                    : 422;
              res.end(JSON.stringify({
                ok: false,
                code: result.code,
                error: result.error,
                ...(result.raw ? { raw: result.raw } : {}),
              }));
              return;
            }
            res.end(JSON.stringify({
              ok: true,
              mode: result.mode,
              model: result.model,
              result: result.value,
              raw: result.raw,
              prompt: result.prompt,
              citationContext: result.citationContext,
              timings: result.timings,
              usage: result.usage,
            }));
            return;
          }
          res.statusCode = req.method === 'GET' || req.method === 'POST' ? 404 : 405;
          if (res.statusCode === 405) res.setHeader('Allow', 'GET, POST');
          res.end(JSON.stringify({ error: res.statusCode === 405 ? '不支持此请求方法。' : '没有这个辅助接口。' }));
          return;
        }

        if (req.method !== 'GET') { res.statusCode = 405; res.setHeader('Allow', 'GET'); res.end(JSON.stringify({ error: '此数据接口只允许只读GET请求。' })); return; }
        const route = url.pathname.slice('/api/local-data/'.length);
        let result;
        if (route === 'sources') {
          result = { default: defaultSource, available, defaultProject, projects: await catalog() };
        } else {
          const { store: dataStore } = pickStore(url);
          // source / project 只用于选择数据源，不进入查询过滤参数。
          const query = new URLSearchParams(url.searchParams);
          query.delete('source');
          query.delete('project');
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
        const secrets = new Set([resolved?.langfuse?.secretKey, resolved?.langfuse?.publicKey, resolved?.assist?.apiKey]);
        for (const project of projects) secrets.add(project.secretKey).add(project.publicKey);
        for (const secret of secrets) {
          if (secret) message = message.replaceAll(secret, '[已隐藏凭据]');
        }
        res.end(JSON.stringify({ error: (isAssist ? '辅助定位失败：' : '数据读取失败：') + message }));
      }
    });
  };
  // 开发态仍可嵌进 Vite。生产与 vite preview 不再走这里，改由 server/main.mjs 独立监听。
  // 只有显式 VITE_PREVIEW_EMBED=1 时，preview 才继续内嵌，避免两套入口长期并列。
  const preview = process.env.VITE_PREVIEW_EMBED === '1' ? install : undefined;
  return {
    name: 'local-langfuse-data',
    configureServer: install,
    ...(preview ? { configurePreviewServer: preview } : {}),
  };
}
