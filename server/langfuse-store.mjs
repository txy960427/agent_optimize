// 实时数据源：内网 Langfuse v4 observations-first API。
// 与 createExportStore 实现同一组读取接口（load/list/sessions/session/detail/raw/guideExample），
// 前端契约不变。凭据只在服务端；关键词全量扫描有界并如实声明覆盖范围。
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { mapTrace, defaultDataDirectory } from './export-store.mjs';
import { deriveSemanticTree } from './derive-semantic-tree.mjs';
import { createLangfuseClient, normalizeObservation, buildTrace, traceSummary, generationCalls } from './langfuse-client.mjs';
import { filterSummaries, paginate, groupSessions, autoMode, resolveWindow, anchorWindow, withoutTime } from './trace-queries.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const str = value => typeof value === 'string' ? value : JSON.stringify(value) ?? '';
const timeOf = o => new Date(o.startTime ?? 0).getTime() || 0;

const groupByTrace = rows => {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.traceId)) groups.set(row.traceId, []);
    groups.get(row.traceId).push(normalizeObservation(row));
  }
  return groups;
};

// 案例附带材料（summary/sop_conclusion）只存在于本地导出，继续从 data 目录读取，不伪造平台数据。
async function loadCaseFiles(dataDirectory) {
  let names = [];
  try {
    names = (await fs.readdir(dataDirectory)).filter(n => n.endsWith('.json') && n !== 'traces.json').sort();
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  const cases = [];
  for (const name of names) {
    const parsed = JSON.parse(await fs.readFile(path.join(dataDirectory, name), 'utf8'));
    const traces = Array.isArray(parsed) ? null : parsed.traces;
    if (!Array.isArray(parsed) && parsed.anomaly_id && Array.isArray(traces)) {
      cases.push({ id: parsed.anomaly_id, file: name, summary: parsed.summary ?? '', traceIds: traces.map(t => t.id), analysis: parsed.sop_conclusion ?? null });
    }
  }
  return cases;
}

export function createLangfuseStore({
  client,
  config,
  dataDirectory = defaultDataDirectory,
  cacheTtlMs,
  defaultDays = 3,
  maxLookbackDays = 365,
  maxObservationScan = 3000,
  maxIdentityRoots = 2000,
  now = () => Date.now(),
} = {}) {
  const api = client ?? createLangfuseClient(config.langfuse);
  const ttl = cacheTtlMs ?? config?.langfuse?.cacheTtlMs ?? 60000;
  // 窗口缓存：key=窗口起止ISO。默认窗口锚定"最新有数据的一天"，避免每次全量90天拉取。
  const windowCache = new Map();
  const pendingLoads = new Map();

  async function latestDataTime() {
    // v4 observations 默认 startTime 倒序：取1条根记录即最新数据时间。
    const rows = await api.listObservations({ isRootObservation: true, fields: 'core', limit: 1, maxRows: 1 });
    return rows.length ? timeOf(rows[0]) : now();
  }

  async function resolveDefaultWindow() {
    const latest = await latestDataTime();
    const { fromTime, toTime, anchorDay, days } = anchorWindow(latest, defaultDays);
    return { fromTime, toTime, anchorDay, days };
  }

  async function loadWindow(fromTime, toTime, meta = {}) {
    const fromStartTime = new Date(fromTime).toISOString();
    const toStartTime = new Date(toTime).toISOString();
    const key = fromStartTime + '|' + toStartTime;
    const hit = windowCache.get(key);
    if (hit && now() - hit.loadedAt < ttl) return hit.store;
    if (pendingLoads.has(key)) return pendingLoads.get(key);
    const task = (async () => {
      const window = { fromStartTime, toStartTime, ...meta };
      // 第一阶段：根记录（=旧Trace列表）带io，用于摘要与关键词，就绪即可返回。
      const [rootRows, cases] = await Promise.all([
        api.listObservations({ isRootObservation: true, fields: 'core,basic,io,usage', fromStartTime, toStartTime }),
        loadCaseFiles(dataDirectory),
      ]);
      const records = new Map();
      for (const [traceId, observations] of groupByTrace(rootRows)) {
        const trace = buildTrace(observations);
        const mapping = mapTrace(trace);
        const caseIds = cases.filter(c => c.traceIds.includes(traceId)).map(c => c.id);
        const summary = traceSummary(trace, mapping, caseIds);
        summary.rootsOnly = true;
        trace.rootsOnly = true;
        records.set(traceId, { trace, mapping, summary, fingerprint: null });
      }
      const summaries = [...records.values()].map(e => e.summary).sort((a, b) => b.startTime.localeCompare(a.startTime));
      const manifest = {
        version: hash(JSON.stringify([fromStartTime, toStartTime, summaries.map(t => [t.id, t.startTime])])),
        traceCount: records.size,
        sessionCount: new Set(summaries.map(t => t.sessionId).filter(Boolean)).size,
        tracesWithoutSession: summaries.filter(t => !t.sessionId).length,
        observationCount: summaries.reduce((n, t) => n + t.observationCount, 0),
        errorCount: summaries.reduce((n, t) => n + t.errorCount, 0),
        earliest: summaries.at(-1)?.startTime ?? '',
        latest: summaries[0]?.startTime ?? '',
        sources: [{ name: 'langfuse', bytes: 0, modifiedAt: new Date(toTime).toISOString() }],
        conflicts: [],
        caseCount: cases.length,
        mode: 'langfuse-live',
      };
      const store = { records, summaries, cases, manifest, window, observationCounts: new Map(), statsPending: true };
      windowCache.set(key, { store, loadedAt: now() });
      if (windowCache.size > 8) windowCache.delete(windowCache.keys().next().value);
      // 第二阶段：逐Trace统计（记录数/模型数/循环锚点/错误）后台补齐，不阻塞首屏。
      // v4 禁止按 traceId 高基数分组，用窗口内 core,basic 轻量行在服务端聚合。
      const countQuery = filters => api.metrics({
        view: 'observations', metrics: [{ measure: 'count', aggregation: 'count' }],
        dimensions: [], filters, fromTimestamp: fromStartTime, toTimestamp: toStartTime,
      });
      const stringFilter = (column, value) => ({ column, operator: '=', value, type: 'string' });
      store.statsReady = (async () => {
        const [coreRows, countRows, errorRows] = await Promise.all([
          api.listCoreObservations({ fromStartTime, toStartTime }),
          countQuery([]),
          countQuery([stringFilter('level', 'ERROR')]),
        ]);
        const bump = (map, key) => map.set(key, (map.get(key) ?? 0) + 1);
        const generationCounts = new Map(), modelCounts = new Map(), errorCounts = new Map(), warningCounts = new Map();
        for (const r of coreRows) {
          bump(store.observationCounts, r.traceId);
          if (r.type === 'GENERATION') bump(generationCounts, r.traceId);
          if (r.type === 'CHAIN' && r.name === 'model') bump(modelCounts, r.traceId);
          if (r.level === 'ERROR') bump(errorCounts, r.traceId);
          if (r.level === 'WARNING') bump(warningCounts, r.traceId);
        }
        for (const [traceId, entry] of records) {
          const s = entry.summary;
          const count = store.observationCounts.get(traceId);
          if (count != null) { s.observationCount = count; s.rootsOnly = count > entry.trace.observations.length; entry.trace.rootsOnly = s.rootsOnly; }
          // 根记录列表不含子记录：以下计数为服务端聚合近似，打开详情后以完整映射为准。
          s.loopCount = modelCounts.get(traceId) ?? s.loopCount;
          s.generationCount = generationCounts.get(traceId) ?? s.generationCount;
          s.errorCount = errorCounts.get(traceId) ?? s.errorCount;
          s.warningCount = warningCounts.get(traceId) ?? s.warningCount;
        }
        manifest.observationCount = Number(countRows[0]?.count_count ?? 0) || summaries.reduce((n, t) => n + t.observationCount, 0);
        manifest.errorCount = Number(errorRows[0]?.count_count ?? 0) || summaries.reduce((n, t) => n + t.errorCount, 0);
        store.statsPending = false;
        return store;
      })();
      // 后台统计失败不影响已就绪的列表；错误在下次load或显式await时暴露。
      store.statsReady.catch(() => { store.statsPending = false; store.statsError = true; });
      apiRef.statsReady = store.statsReady;
      return store;
    })();
    pendingLoads.set(key, task);
    try { return await task; } finally { pendingLoads.delete(key); }
  }

  // 默认窗口：最新有数据的一天往前 defaultDays 天（UTC+8日界），首屏不再全量90天。
  // 显式 from/to 或 days 参数：按用户窗口查询，超上限时如实截断到 maxLookbackDays。
  let anchorCache;
  async function defaultWindow() {
    if (anchorCache && now() - anchorCache.at < ttl) return anchorCache;
    anchorCache = { ...(await resolveDefaultWindow()), at: now() };
    return anchorCache;
  }
  async function load(force = false, query = null) {
    const explicit = query ? resolveWindow(query) : null;
    if (explicit?.fromTime != null) {
      const toTime = Math.min(explicit.toTime, now() + 86400000);
      const fromTime = Math.max(explicit.fromTime, toTime - maxLookbackDays * 86400000);
      return loadWindow(fromTime, toTime, { days: null, custom: true });
    }
    const base = await defaultWindow();
    const days = explicit?.days ?? base.days;
    const fromTime = Math.max(base.toTime - days * 86400000, base.toTime - maxLookbackDays * 86400000);
    return loadWindow(fromTime, base.toTime, { days, anchorDay: base.anchorDay });
  }

  // 单Trace完整读取：全部observation含io，归一化后重建，与离线导出同构。
  const traceCache = new Map();
  async function fullTrace(id) {
    const hit = traceCache.get(id);
    if (hit && now() - hit.at < ttl) return hit;
    const rows = await api.listObservations({ traceId: id, fields: 'core,basic,io' });
    if (!rows.length) return null;
    const trace = buildTrace(rows.map(normalizeObservation));
    const mapping = mapTrace(trace);
    const fingerprint = hash(JSON.stringify(trace));
    const entry = { trace, mapping, fingerprint, at: now() };
    traceCache.set(id, entry);
    if (traceCache.size > 16) traceCache.delete(traceCache.keys().next().value);
    return entry;
  }

  const coverageOf = (store, scope, scanned, extra = {}) => ({
    scope: scope === 'all'
      ? 'Trace与时间窗口内有界扫描的Observation原文；不代表内网全库'
      : '查询窗口内Trace根记录的名称、原始输入与原始输出',
    scanned,
    timezone: 'Asia/Shanghai',
    window: store.window,
    ...extra,
  });

  async function list(query, all = false) {
    const store = await load(false, query);
    const q = (query.get('q') ?? '').trim().toLowerCase();
    const scope = query.get('scope') ?? 'summary';
    const hits = new Map();
    const scanAll = !!q && scope === 'all' && (query.get('mode') ?? 'keyword') !== 'session';
    // scope=all：根记录字段也按observation路径扫描，再对候选Trace有界拉取子记录原文；不宣称全库检索。
    // scope=all时根记录里没有子记录原文，不能用根字段预过滤候选，否则子记录命中会被提前排除。
    const candidateQuery = scanAll ? (() => { const n = new URLSearchParams(query); n.delete('q'); return n; })() : query;
    let items = filterSummaries(store.summaries, candidateQuery, { rawOf: id => store.records.get(id).trace, hits, includeObservations: !scanAll });
    let scanned = store.summaries.length;
    let truncated = false;
    if (scanAll) {
      let budget = maxObservationScan;
      scanned = 0;
      for (const summary of items) {
        // 预算按聚合计数预估：剩余预算装不下下一条Trace时停止并声明截断；
        // 预算内的Trace（含单条超预算的首条）始终完整扫描，不割裂上下文。
        const expected = store.observationCounts.get(summary.id) ?? summary.observationCount;
        if (scanned > 0 && expected > budget) { truncated = true; break; }
        const entry = await fullTrace(summary.id);
        if (!entry) continue;
        const cost = entry.trace.observations.length;
        budget -= cost;
        scanned += cost;
        const trace = entry.trace;
        const rootFields = [['trace.id', trace.id], ['trace.name', trace.name], ['trace.input', trace.input], ['trace.output', trace.output]];
        for (const [field, value] of rootFields) {
          const text = str(value);
          const index = text.toLowerCase().indexOf(q);
          if (index >= 0) { hits.set(summary.id, { field, snippet: (index > 60 ? '…' : '') + text.slice(Math.max(0, index - 60), index + q.length + 100) + (index + q.length + 100 < text.length ? '…' : '') }); break; }
        }
        if (hits.has(summary.id)) { if (truncated) break; continue; }
        for (const o of entry.trace.observations) {
          const fields = [[`observation:${o.id}.name`, o.name], [`observation:${o.id}.input`, o.input], [`observation:${o.id}.output`, o.output], [`observation:${o.id}.statusMessage`, o.statusMessage]];
          let found = false;
          for (const [field, value] of fields) {
            const text = str(value);
            const index = text.toLowerCase().indexOf(q);
            if (index >= 0) {
              hits.set(summary.id, { field, snippet: (index > 60 ? '…' : '') + text.slice(Math.max(0, index - 60), index + q.length + 100) + (index + q.length + 100 < text.length ? '…' : '') });
              found = true;
              break;
            }
          }
          if (found) break;
        }
        if (truncated) break;
      }
      items = items.filter(t => hits.has(t.id));
    }
    const result = paginate(items, query, {
      hits, manifest: store.manifest,
      cases: store.cases.map(({ analysis, ...c }) => c),
      coverage: coverageOf(store, scope, scanned, scope === 'all' && q ? { truncated, maxObservationScan } : {}),
    });
    if (all) result.items = items.map(t => ({ ...t, match: hits.get(t.id) }));
    return result;
  }

  function packaged(rows, cases) {
    if (!rows.length) return [];
    return [...groupByTrace(rows)].map(([traceId, observations]) => {
      const trace = buildTrace(observations);
      trace.rootsOnly = observations.every(o => o.isRootObservation);
      const caseIds = cases.filter(c => c.traceIds.includes(traceId)).map(c => c.id);
      const summary = traceSummary(trace, mapTrace(trace), caseIds);
      summary.rootsOnly = trace.rootsOnly;
      return { summary, trace };
    });
  }

  // 这三个条件按 ID 或原文去查，不带 fromStartTime / toStartTime。
  async function summariesForSession(id, cases) {
    const rows = await api.listObservations({ sessionId: id, fields: 'core,basic,io' });
    return packaged(rows, cases);
  }
  async function summariesForUser(id, cases) {
    const rows = await api.listObservations({ userId: id, fields: 'core,basic,io' });
    return packaged(rows, cases);
  }
  async function summariesForTrace(id, cases) {
    const rows = await api.listObservations({ traceId: id, fields: 'core,basic,io' });
    return packaged(rows, cases);
  }

  async function collectIdentity(query, cases) {
    const sid = (query.get('sid') ?? '').trim();
    const user = (query.get('user') ?? '').trim();
    const q = (query.get('q') ?? '').trim();
    const mode = query.get('mode') ?? 'keyword';
    let truncated = false;
    let fetched = [];
    if (sid) fetched = await summariesForSession(sid, cases);
    else if (user) fetched = await summariesForUser(user, cases);
    else if (mode === 'session') {
      const [bySession, byTrace] = await Promise.all([summariesForSession(q, cases), summariesForTrace(q, cases)]);
      const seen = new Set();
      fetched = [...bySession, ...byTrace].filter(item => seen.has(item.summary.id) ? false : seen.add(item.summary.id));
    } else {
      const rows = await api.listObservations({ isRootObservation: true, fields: 'core,basic,io', maxRows: maxIdentityRoots });
      truncated = rows.length >= maxIdentityRoots;
      fetched = packaged(rows, cases);
    }
    return {
      summaries: fetched.map(item => item.summary),
      traces: new Map(fetched.map(item => [item.summary.id, item.trace])),
      truncated,
    };
  }

  // 根记录没命中时，再按扫描上限补读子记录。status=error 以补读后的错误数为准。
  async function hitsFor(summaries, traces, query) {
    const hits = new Map();
    const q = (query.get('q') ?? '').trim();
    const deep = !!q && (query.get('scope') ?? 'summary') === 'all' && (query.get('mode') ?? 'keyword') !== 'session';
    const rawOf = id => traces.get(id);
    if (!deep) {
      const localHits = new Map();
      for (const item of filterSummaries(summaries, query, { rawOf, hits: localHits, includeObservations: true })) {
        hits.set(item.id, { ...item, match: localHits.get(item.id) });
      }
      return { hits, scanned: summaries.length, truncated: false };
    }
    const structural = new URLSearchParams(query);
    structural.delete('q');
    structural.delete('status');
    const candidates = filterSummaries(summaries, structural, { rawOf, hits: new Map(), includeObservations: false })
      .sort((a, b) => b.startTime.localeCompare(a.startTime));
    const pending = [];
    for (const summary of candidates) {
      const trace = traces.get(summary.id);
      const rootHits = new Map();
      const matched = filterSummaries([summary], query, { rawOf: () => trace, hits: rootHits, includeObservations: true });
      if (matched.length && !(query.get('status') === 'error' && trace?.rootsOnly)) {
        hits.set(summary.id, { ...summary, match: rootHits.get(summary.id) });
      } else pending.push(summary);
    }
    // 根记录已经能对上的不再逐条补读。只有落在子记录里的词，才从新到旧继续扫。
    let budget = maxObservationScan;
    let scanned = 0;
    let truncated = false;
    for (const summary of pending) {
      if (scanned > 0 && budget <= 0) { truncated = true; break; }
      const entry = await fullTrace(summary.id);
      if (!entry) continue;
      const cost = entry.trace.observations.length;
      scanned += cost;
      budget -= cost;
      const trace = entry.trace;
      traces.set(summary.id, trace);
      summary.errorCount = trace.observations.filter(o => (o.level ?? 'DEFAULT') === 'ERROR').length;
      summary.warningCount = trace.observations.filter(o => (o.level ?? 'DEFAULT') === 'WARNING').length;
      summary.rootsOnly = false;
      const deepHits = new Map();
      const matched = filterSummaries([summary], query, { rawOf: () => trace, hits: deepHits, includeObservations: true });
      if (matched.length) hits.set(summary.id, { ...summary, match: deepHits.get(summary.id) });
      if (budget <= 0) { truncated = true; break; }
    }
    return { hits, scanned, truncated };
  }

  async function sessions(query) {
    const normalized = autoMode(query);
    const identity = ['q', 'sid', 'user'].some(key => (normalized.get(key) ?? '').trim());
    if (!identity) {
      const store = await load(false, query);
      const matches = await list(normalized, true);
      const hits = new Map(matches.items.map(t => [t.id, t]));
      return groupSessions(store.summaries, normalized, { hits, manifest: store.manifest, cases: matches.cases, coverage: matches.coverage });
    }
    // 关键词、Session ID、用户 ID 不看时间预设，也不看自定义起止日期。
    // 定位查询和默认窗口并行，避免为了查一个 ID 先把最近 3 天拉完。
    const free = withoutTime(normalized);
    const [store, collected] = await Promise.all([
      load(false, null),
      collectIdentity(free, []),
    ]);
    for (const summary of collected.summaries) {
      summary.caseIds = store.cases.filter(c => c.traceIds.includes(summary.id)).map(c => c.id);
    }
    const matched = await hitsFor(collected.summaries, collected.traces, free);
    const page = groupSessions(collected.summaries, free, {
      hits: matched.hits,
      manifest: store.manifest,
      cases: store.cases.map(({ analysis, ...c }) => c),
      coverage: coverageOf(store, free.get('scope') ?? 'summary', matched.scanned, {
        identityLookup: true,
        ...(collected.truncated || matched.truncated ? { truncated: true, maxObservationScan, maxIdentityRoots } : {}),
      }),
    });
    return page;
  }

  async function session(id) {
    if (!id) return null;
    const store = await load();
    let traces = store.summaries.filter(t => t.sessionId === id);
    if (!traces.length) {
      // 窗口外的会话：直接按sessionId查询根记录，如实标注来源。
      const rows = await api.listObservations({ sessionId: id, isRootObservation: true, fields: 'core,basic,io' });
      traces = [...groupByTrace(rows)].map(([traceId, observations]) => {
        const trace = buildTrace(observations);
        return traceSummary(trace, mapTrace(trace), store.cases.filter(c => c.traceIds.includes(traceId)).map(c => c.id));
      });
    }
    traces = traces.sort((a, b) => a.startTime.localeCompare(b.startTime));
    return traces.length ? { id, traces, coverage: '查询窗口内该会话的Trace；不代表内网全部运行' } : null;
  }

  async function detail(id) {
    const store = await load();
    const entry = await fullTrace(id);
    if (!entry) return null;
    const { trace, mapping, fingerprint } = entry;
    const known = store.records.get(id);
    const caseIds = store.cases.filter(c => c.traceIds.includes(id)).map(c => c.id);
    const summary = known?.summary ?? traceSummary(trace, mapping, caseIds);
    // 错误/警告/记录数以本次完整读取为准（根记录阶段缺basic字段组，level全为DEFAULT），
    // 并回写窗口摘要与会话列表，避免"外层有异常、详情无异常"的口径漂移。
    const errorCount = trace.observations.filter(o => (o.level ?? 'DEFAULT') === 'ERROR').length;
    const warningCount = trace.observations.filter(o => (o.level ?? 'DEFAULT') === 'WARNING').length;
    const fresh = { observationCount: trace.observations.length, loopCount: mapping.loops.length, generationCount: trace.observations.filter(o => o.type === 'GENERATION').length, errorCount, warningCount, rootsOnly: false };
    if (known) Object.assign(known.summary, fresh);
    const full = { ...summary, ...fresh };
    let semanticTree = null;
    try { semanticTree = deriveSemanticTree(trace.observations); } catch { semanticTree = null; }
    return {
      ...full,
      rawInput: trace.input, rawOutput: trace.output, observations: trace.observations,
      loops: mapping.loops,
      requestId: mapping.requestIds[0] ?? mapping.containerIds[0] ?? '',
      deliveryId: mapping.deliveryIds.at(-1) ?? mapping.containerIds[0] ?? '',
      mapping,
      semanticTree,
      source: {
        version: store.manifest.version, fingerprint,
        origins: [{ file: 'langfuse', index: 0, fingerprint }],
        observationCount: trace.observations.length,
        platform: '内网 Langfuse v4 API',
      },
      related: trace.sessionId ? store.summaries.filter(x => x.sessionId === trace.sessionId && x.id !== id) : [],
      caseReferences: store.cases.filter(c => c.traceIds.includes(id)),
    };
  }

  async function raw(id) {
    const entry = await fullTrace(id);
    return entry?.trace ?? null;
  }

  async function guideExample() {
    const store = await load();
    const c = store.cases.find(item => item.file.includes('tool-arg-mismatch'));
    if (!c) return null;
    for (const id of c.traceIds) {
      const entry = await fullTrace(id);
      if (!entry) continue;
      for (const o of entry.trace.observations) {
        const calls = o.type === 'GENERATION' ? generationCalls(o.output) : [];
        const index = calls.findIndex(call => call.name === 'open_app' && call.args?.appName != null);
        if (index < 0) continue;
        const call = calls[index];
        return {
          caseId: c.id, traceId: id, observationId: o.id, toolName: call.name,
          argumentKey: 'appName', argumentValue: call.args.appName,
          fieldPath: `observation:${o.id}.output.tool_calls[${index}].args.appName`,
          sourceFile: 'langfuse', caseFile: c.file,
        };
      }
    }
    return null;
  }

  const apiRef = {
    load, list, sessions, session, detail, raw, guideExample,
    // 后台逐Trace统计的就绪Promise；测试与验收脚本可显式等待。
    get statsReady() { return this._statsReady ?? Promise.resolve(cached); },
    set statsReady(value) { this._statsReady = value; },
  };
  return apiRef;
}
