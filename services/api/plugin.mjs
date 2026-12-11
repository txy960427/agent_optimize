import { createExportStore } from './export-store.mjs';
import { createLangfuseStore } from './langfuse-store.mjs';
import { loadConfig } from './config.mjs';
import {createAssistSettingsStore} from './assist-settings-store.mjs';
import {ASSIST_CAPABILITIES,assistVariableDescription,validateAssistSettings,assistValueFingerprint,compileAssistSettingsPrompt} from '@agent-optimize/shared/assist-settings.mjs';
import {fillAssistTemplate} from '@agent-optimize/shared/assist-template.mjs';
import { createLangfuseClient, LangfuseApiError } from './langfuse-client.mjs';
import { createDebugConsoleClient } from './debug-console.mjs';
import {
  judgeAssemblyInput,
  judgeDecisionInput,
  judgeEnvironmentInput,
  judgeExecutionInput,
  judgeGateInput,
  judgeHarnessSpaceInput,
  judgeHistoryActionInput,
  judgeHistoryInput,
  judgeSelectionInput,
  judgeToolRuntimeInput,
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

export function localDataPlugin({ store, stores, config, liveStores, settingsStore, settingsPath, debugConsole } = {}) {
  const resolved = config ?? loadConfig();
  // 调试台客户端：优先注入（测试），否则按 DEBUG_CONSOLE_URL 创建；未配置为 null（路由返回 503 提示）。
  const debugConsoleClient = debugConsole ?? (resolved.debugConsole?.baseUrl
    ? createDebugConsoleClient({
        baseUrl: resolved.debugConsole.baseUrl,
        timeoutMs: resolved.debugConsole.timeoutMs,
        chatPageUrl: resolved.debugConsole.chatPageUrl,
      })
    : null);
  const assistSettings = settingsStore ?? createAssistSettingsStore({config:resolved,filePath:settingsPath});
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
      const isDebugConsole = url.pathname.startsWith('/api/debug-console/');
      if (!isLocalData && !isAssist && !isDebugConsole) return next();
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      try {
        // DEBUG 控制台只读代理：healthz 附带 iframe 地址；state/mode-catalog 原样透传。
        if (isDebugConsole) {
          if (req.method !== 'GET') { res.statusCode = 405; res.setHeader('Allow', 'GET'); res.end(JSON.stringify({ error: '调试台接口只允许只读GET请求。' })); return; }
          if (!debugConsoleClient) { res.statusCode = 503; res.end(JSON.stringify({ error: '未配置 DEBUG_CONSOLE_URL，调试台代理不可用。请在仓库根 .env 配置后重启服务。' })); return; }
          const route = url.pathname.slice('/api/debug-console/'.length);
          let result;
          if (route === 'healthz') result = await debugConsoleClient.healthz();
          else if (route === 'state') result = await debugConsoleClient.state();
          else if (route === 'mode-catalog') result = await debugConsoleClient.modeCatalog();
          else { res.statusCode = 404; result = { error: '没有这个调试台读取入口。' }; }
          res.end(JSON.stringify(result));
          return;
        }
        if (isAssist) {
          const route = url.pathname.slice('/api/assist/'.length);
          const snapshot=assistSettings.getSnapshot();
          const assistConfig=snapshot.config;
          if(route==='config' && req.method==='GET'){
            res.end(JSON.stringify({...assistSettings.readPublic(),capabilities:ASSIST_CAPABILITIES.map(c=>({id:c.id,label:c.label,variables:c.variables.map(name=>({name,description:assistVariableDescription(name)})),protocol:c.defaultSystem.slice(c.defaultSystem.indexOf('# 输出格式'))}))}));return;
          }
          if(route==='config' && req.method==='PUT'){
            const body=await readRequestBody(req);
            try{res.end(JSON.stringify(assistSettings.save(body.settings)));}catch(error){error.statusCode=400;throw error;}return;
          }
          if(route==='config/reload' && req.method==='POST'){
            try{res.end(JSON.stringify(assistSettings.reload()));}catch(error){error.statusCode=400;throw error;}return;
          }
          if(route==='config/preview' && req.method==='POST'){
            const body=await readRequestBody(req);
            const methods={'locate-trace':locateSessionTrace,'locate-step':locateTraceStep,D1:judgeGateInput,H1:judgeHistoryInput,H1A:judgeHistoryActionInput,H2:judgeAssemblyInput,H3:judgeSelectionInput,H4:judgeExecutionInput,H4E:judgeToolRuntimeInput,E1:judgeEnvironmentInput,D2:judgeDecisionInput,D2S:judgeHarnessSpaceInput};
            if(!Object.hasOwn(methods,body.nodeId)){res.statusCode=400;res.end(JSON.stringify({error:'请选择有效的核对节点'}));return;}
            let settings;
            try{settings=body.settings?validateAssistSettings(body.settings):snapshot.settings;}catch(error){error.statusCode=400;throw error;}
            const compiled=compileAssistSettingsPrompt(settings,body.nodeId);
            if(body.previewMode==='template'||!body.context){res.end(JSON.stringify({prompt:{system:compiled.system,user:compiled.userTemplate,composition:compiled.composition,variables:{},model:settings.global.model,configRevision:assistValueFingerprint(settings)},preview:true,previewMode:'template',draft:!!body.settings}));return;}
            const context={...body.context};
            if(body.nodeId==='locate-trace'&&context.sessionId){const {store:previewStore}=pickStore(url);context.traces=(await previewStore.session(context.sessionId))?.traces??[];}
            const previewConfig={...assistConfig,assist:{...assistConfig.assist,...settings.global,referenceMode:settings.common.referenceMode,settings,configured:true,mode:'mock',configRevision:assistValueFingerprint(settings)}};
            const result=await methods[body.nodeId]({...context,config:previewConfig,chat:async()=>({mock:true})});
            if(!result.ok){res.statusCode=400;res.end(JSON.stringify({error:result.error}));return;}
            const renderedComposition=Object.fromEntries(Object.entries(compiled.composition).map(([message,blocks])=>[message,blocks.map(block=>({...block,text:fillAssistTemplate(block.text,result.prompt.variables)}))]));
            res.end(JSON.stringify({prompt:{...result.prompt,composition:renderedComposition},preview:true,previewMode:'actual',draft:!!body.settings}));return;
          }
          if (route === 'status' && req.method === 'GET') {
            res.end(JSON.stringify({
              configured: !!assistConfig.assist?.configured,
              mode: assistConfig.assist?.mode ?? 'off',
              referenceMode: assistConfig.assist?.referenceMode ?? 'short_quote',
              model: assistConfig.assist?.configured ? assistConfig.assist.model : null,
              configRevision:snapshot.revision,
              unifiedConfig:true,
            }));
            return;
          }
          if (route === 'locate-trace' && req.method === 'POST') {
            const body = await readRequestBody(req);
            if(body.configRevision && body.configRevision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置已重新加载，请重新开始本次核对。',configRevision:snapshot.revision}));return;
            }
            const sourceParam = new URLSearchParams();
            if (body.source) sourceParam.set('source', String(body.source));
            if (body.project) sourceParam.set('project', String(body.project));
            const pickUrl = new URL(`http://127.0.0.1/?${sourceParam}`);
            const { store: dataStore } = pickStore(pickUrl);
            const session = body.sessionId ? await dataStore.session(String(body.sessionId)) : null;
            const result = await locateSessionTrace({
              config: assistConfig,
              sessionId: body.sessionId,
              issue: body.issue,
              issueBrief: body.issueBrief,
              symptom: body.symptom,
              expected: body.expected,
              traces: session?.traces ?? [],
              referenceMode: assistConfig.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if(assistSettings.getSnapshot().revision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置在核对期间已重新加载，本次结果未采纳。',configRevision:assistSettings.getSnapshot().revision}));return;
            }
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
            if(body.configRevision && body.configRevision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置已重新加载，请重新开始本次核对。',configRevision:snapshot.revision}));return;
            }
            const result = await locateTraceStep({
              config: assistConfig,
              traceId: body.traceId,
              issue: body.issue,
              steps: body.steps,
              requestPreview: body.requestPreview,
              outputPreview: body.outputPreview,
              referenceMode: assistConfig.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if(assistSettings.getSnapshot().revision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置在核对期间已重新加载，本次结果未采纳。',configRevision:assistSettings.getSnapshot().revision}));return;
            }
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
            if(body.configRevision && body.configRevision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置已重新加载，请重新开始本次核对。',configRevision:snapshot.revision}));return;
            }
            const result = await judgeGateInput({
              config: assistConfig,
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
              referenceMode: assistConfig.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if(assistSettings.getSnapshot().revision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置在核对期间已重新加载，本次结果未采纳。',configRevision:assistSettings.getSnapshot().revision}));return;
            }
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
            if(body.configRevision && body.configRevision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置已重新加载，请重新开始本次核对。',configRevision:snapshot.revision}));return;
            }
            const result = await judgeDecisionInput({
              config: assistConfig,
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
              referenceMode: assistConfig.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if(assistSettings.getSnapshot().revision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置在核对期间已重新加载，本次结果未采纳。',configRevision:assistSettings.getSnapshot().revision}));return;
            }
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
          if (route === 'judge-harness-space' && req.method === 'POST') {
            const body = await readRequestBody(req);
            if(body.configRevision && body.configRevision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置已重新加载，请重新开始本次核对。',configRevision:snapshot.revision}));return;
            }
            const result = await judgeHarnessSpaceInput({
              config: assistConfig,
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
              inputBreakdown: body.inputBreakdown,
              stepOutput: body.stepOutput,
              referenceMode: assistConfig.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if(assistSettings.getSnapshot().revision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置在核对期间已重新加载，本次结果未采纳。',configRevision:assistSettings.getSnapshot().revision}));return;
            }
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
            if(body.configRevision && body.configRevision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置已重新加载，请重新开始本次核对。',configRevision:snapshot.revision}));return;
            }
            const result = await judgeAssemblyInput({
              config: assistConfig,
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
              referenceMode: assistConfig.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if(assistSettings.getSnapshot().revision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置在核对期间已重新加载，本次结果未采纳。',configRevision:assistSettings.getSnapshot().revision}));return;
            }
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
            if(body.configRevision && body.configRevision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置已重新加载，请重新开始本次核对。',configRevision:snapshot.revision}));return;
            }
            const result = await judgeSelectionInput({
              config: assistConfig,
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
              referenceMode: assistConfig.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if(assistSettings.getSnapshot().revision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置在核对期间已重新加载，本次结果未采纳。',configRevision:assistSettings.getSnapshot().revision}));return;
            }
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
            if(body.configRevision && body.configRevision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置已重新加载，请重新开始本次核对。',configRevision:snapshot.revision}));return;
            }
            const result = await judgeExecutionInput({
              config: assistConfig,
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
              referenceMode: assistConfig.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if(assistSettings.getSnapshot().revision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置在核对期间已重新加载，本次结果未采纳。',configRevision:assistSettings.getSnapshot().revision}));return;
            }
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
            if(body.configRevision && body.configRevision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置已重新加载，请重新开始本次核对。',configRevision:snapshot.revision}));return;
            }
            const result = await judgeHistoryInput({
              config: assistConfig,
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
              historyActionBreakdown: body.historyActionBreakdown,
              referenceMode: assistConfig.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if(assistSettings.getSnapshot().revision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置在核对期间已重新加载，本次结果未采纳。',configRevision:assistSettings.getSnapshot().revision}));return;
            }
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
          if (route === 'judge-history-action' && req.method === 'POST') {
            const body = await readRequestBody(req);
            if(body.configRevision && body.configRevision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置已重新加载，请重新开始本次核对。',configRevision:snapshot.revision}));return;
            }
            const result = await judgeHistoryActionInput({
              config: assistConfig,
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
              historyActionBreakdown: body.historyActionBreakdown,
              referenceMode: assistConfig.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if(assistSettings.getSnapshot().revision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置在核对期间已重新加载，本次结果未采纳。',configRevision:assistSettings.getSnapshot().revision}));return;
            }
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
          if (route === 'judge-tool-runtime' && req.method === 'POST') {
            const body = await readRequestBody(req);
            if(body.configRevision && body.configRevision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置已重新加载，请重新开始本次核对。',configRevision:snapshot.revision}));return;
            }
            const result = await judgeToolRuntimeInput({
              config: assistConfig,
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
              toolRuntimeBreakdown: body.toolRuntimeBreakdown,
              referenceMode: assistConfig.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if(assistSettings.getSnapshot().revision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置在核对期间已重新加载，本次结果未采纳。',configRevision:assistSettings.getSnapshot().revision}));return;
            }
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
            if(body.configRevision && body.configRevision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置已重新加载，请重新开始本次核对。',configRevision:snapshot.revision}));return;
            }
            const result = await judgeEnvironmentInput({
              config: assistConfig,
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
              referenceMode: assistConfig.assist?.referenceMode,
              requestId: body.requestId,
              sourceContext: { ...body.sourceContext, source: body.source, project: body.project },
              system: body.promptOverride?.system,
              userTemplate: body.promptOverride?.userTemplate,
            });
            if(assistSettings.getSnapshot().revision!==snapshot.revision){
              res.statusCode=409;res.end(JSON.stringify({ok:false,code:'config_changed',error:'配置在核对期间已重新加载，本次结果未采纳。',configRevision:assistSettings.getSnapshot().revision}));return;
            }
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
        res.end(JSON.stringify({ error: (isAssist ? '辅助定位失败：' : isDebugConsole ? '调试台读取失败：' : '数据读取失败：') + message }));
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
