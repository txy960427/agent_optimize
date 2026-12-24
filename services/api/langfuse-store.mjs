// 实时数据源：内网 Langfuse v4 observations-first API。
// 与 createExportStore 实现同一组读取接口（load/list/sessions/session/detail/raw/guideExample），
// 前端契约不变。凭据只在服务端；关键词全量扫描有界并如实声明覆盖范围。
import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { mapTrace, defaultDataDirectory } from './export-store.mjs';
import { deriveSemanticTree } from './derive-semantic-tree.mjs';
import { parseSemanticTrace } from './trace-semantic/index.mjs';
import { createLangfuseClient, normalizeObservation, buildTrace, traceSummary, generationCalls } from './langfuse-client.mjs';
import { toolNamesOfTrace } from './message-text.mjs';
import { groupRoundMembers, mergeRoundRootTrace, composeRoundTrace, roundKindOf, ROUND_VIEW_RULE } from './round-compose.mjs';
import { filterSummaries, paginate, groupSessions, autoMode, resolveWindow, anchorWindow, withoutTime } from './trace-queries.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
const str = value => typeof value === 'string' ? value : JSON.stringify(value) ?? '';
const timeOf = o => new Date(o.startTime ?? 0).getTime() || 0;

// 191 整轮视图（服务端开关，默认原始）：只有显式 merged 且项目 ID 匹配时启用，
// 其余（含未配置/非法值）一律逐条原始 Trace，不带任何轮次字段。
const groupByTrace = rows => {
  const groups = new Map();
  for (const row of rows) {
    if (!groups.has(row.traceId)) groups.set(row.traceId, []);
    groups.get(row.traceId).push(normalizeObservation(row));
  }
  return groups;
};

// 合并模式：把一批逐条 Trace 条目按会话分组成整轮条目（纯内存只读）；
// 单成员保持原条目，多成员用 mergeRoundRootTrace 合并成一条摘要/根级 Trace。
function groupEntriesIntoRuns(entries) {
  const out = new Map();
  const sessions = new Map();
  for (const [id, entry] of entries) {
    const sid = entry.trace?.sessionId ?? entry.summary?.sessionId ?? '';
    if (!sid) { out.set(id, entry); continue; }
    if (!sessions.has(sid)) sessions.set(sid, []);
    sessions.get(sid).push(entry);
  }
  for (const list of sessions.values()) {
    const ordered = [...list].sort((a, b) =>
      String(a.trace?.timestamp ?? a.summary?.startTime ?? '').localeCompare(String(b.trace?.timestamp ?? b.summary?.startTime ?? '')) ||
      String(a.trace?.id ?? a.summary?.id).localeCompare(String(b.trace?.id ?? b.summary?.id)));
    const byId = new Map(ordered.map(e => [e.trace?.id ?? e.summary.id, e]));
    for (const run of groupRoundMembers(ordered.map(e => ({ id: e.trace?.id ?? e.summary.id, input: e.trace?.input ?? e.summary?.input })))) {
      if (run.memberIds.length === 1) { out.set(run.headId, byId.get(run.headId)); continue; }
      const members = run.memberIds.map(id => byId.get(id));
      const trace = mergeRoundRootTrace(members.map(m => ({ trace: m.trace })));
      const mapping = mapTrace(trace);
      const caseIds = [...new Set(members.flatMap(m => m.summary?.caseIds ?? []))];
      const summary = traceSummary(trace, mapping, caseIds);
      summary.memberIds = run.memberIds;
      if (members.some(m => m.summary?.rootsOnly || m.trace?.rootsOnly)) { summary.rootsOnly = true; trace.rootsOnly = true; }
      out.set(run.headId, { trace, mapping, summary, fingerprint: null, memberIds: run.memberIds });
    }
  }
  return out;
}

// 由根记录列表构建逐条条目（窗口/会话直达共用的根级口径）。
function entriesFromRootRows(rows, cases) {
  const built = new Map();
  for (const [traceId, observations] of groupByTrace(rows)) {
    const trace = buildTrace(observations);
    const summary = traceSummary(trace, mapTrace(trace), cases.filter(c => c.traceIds.includes(traceId)).map(c => c.id));
    built.set(traceId, { trace, summary });
  }
  return built;
}

// 跨时间窗边界：窗口内出现续跑/连续碎片，或轮次位于窗口起止边缘时，
// 有界补取该会话完整根目录，回补成完整轮次；只纳入与窗口命中相交的轮，不引入窗口外无关问答。
const BOUNDARY_EDGE_MS = 5 * 60 * 1000;
const BOUNDARY_SESSION_CAP = 12;
async function supplementWindowRuns(records, cases, fromStartTime, toStartTime, api) {
  const fromMs = Date.parse(fromStartTime);
  const toMs = Date.parse(toStartTime);
  const sessions = new Map();
  for (const [id, entry] of records) {
    const sid = entry.trace?.sessionId ?? entry.summary?.sessionId;
    if (!sid) continue;
    let group = sessions.get(sid);
    if (!group) {
      group = { ids: new Set(), signal: false, near: false };
      sessions.set(sid, group);
    }
    group.ids.add(id);
    const kind = roundKindOf(entry.trace?.input ?? entry.summary?.input);
    if (kind === 'resume' || kind === 'cont') group.signal = true;
    const ms = Date.parse(entry.trace?.timestamp ?? entry.summary?.startTime ?? '');
    if (Number.isFinite(ms) && (ms <= fromMs + BOUNDARY_EDGE_MS || ms >= toMs - BOUNDARY_EDGE_MS)) group.near = true;
  }
  const candidates = [...sessions.entries()]
    .filter(([, group]) => group.signal || group.near)
    .sort((a, b) => Number(b[1].signal) - Number(a[1].signal))
    .slice(0, BOUNDARY_SESSION_CAP);
  for (const [sid, group] of candidates) {
    try {
      const rows = await api.listObservations({ sessionId: sid, isRootObservation: true, fields: 'core,basic,io' });
      const grouped = groupEntriesIntoRuns(entriesFromRootRows(rows, cases));
      for (const [key, entry] of [...records]) {
        if ((entry.trace?.sessionId ?? entry.summary?.sessionId) === sid) records.delete(key);
      }
      for (const [runId, run] of grouped) {
        const ids = run.memberIds?.length ? run.memberIds : [runId];
        if (!ids.some(id => group.ids.has(id))) continue;
        // 非枚举标记：仅在筛选时放行跨窗命中，不进入序列化契约。
        Object.defineProperty(run.summary, 'windowHit', { value: true, enumerable: false, configurable: true });
        records.set(runId, run);
      }
    } catch { /* 补读失败保留窗口内已有分组，不扩大读取范围 */ }
  }
}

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
  const roundView = config?.roundView?.enabled === true;
  const traceSemanticMode = config?.traceSemantic?.mode === 'v2' ? 'v2' : 'legacy';
  const ttl = cacheTtlMs ?? config?.langfuse?.cacheTtlMs ?? 60000;
  // 窗口缓存：key=窗口起止ISO。默认窗口锚定"最新有数据的一天"，避免每次全量90天拉取。
  // 过期后先返回上一份（stale），刷新放在后台；打开单条会话不走这里。
  const windowCache = new Map();
  const pendingLoads = new Map();
  const sessionCache = new Map();
  const pendingSessions = new Map();
  // 定位用工具链缓存：key=sessionId，value={at, toolNamesById}。与 sessionCache 分开存，
  // 链来自单独一次 type=GENERATION 过滤拉取，失败时降级为无链，不污染会话缓存。
  const locateChainCache = new Map();
  let caseCache = null;
  let casePending = null;
  let anchorRefresh = null;

  async function casesCached() {
    if (casePending) return casePending;
    casePending = (async () => {
      try {
        let names = [];
        try {
          names = (await fs.readdir(dataDirectory)).filter(n => n.endsWith('.json') && n !== 'traces.json').sort();
        } catch (error) {
          if (error?.code !== 'ENOENT') throw error;
        }
        const signature = (await Promise.all(names.map(async name => {
          const stat = await fs.stat(path.join(dataDirectory, name));
          return name + ':' + stat.size + ':' + stat.mtimeMs;
        }))).join('|');
        if (caseCache?.signature === signature) return caseCache.cases;
        const cases = await loadCaseFiles(dataDirectory);
        caseCache = { signature, cases };
        return cases;
      } finally {
        casePending = null;
      }
    })();
    return casePending;
  }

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
    // 刷新进行中的请求等新结果；只有发现过期缓存的这一次立刻返回旧窗口。
    if (pendingLoads.has(key)) return pendingLoads.get(key);
    const task = (async () => {
      const window = { fromStartTime, toStartTime, ...meta };
      // 第一阶段：根记录（=旧Trace列表）带io，用于摘要与关键词，就绪即可返回。
      const [rootRows, cases] = await Promise.all([
        api.listObservations({ isRootObservation: true, fields: 'core,basic,io,usage', fromStartTime, toStartTime }),
        casesCached(),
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
      if (roundView) await supplementWindowRuns(records, cases, fromStartTime, toStartTime, api);
      const viewRecords = roundView ? groupEntriesIntoRuns(records) : records;
      const summaries = [...viewRecords.values()].map(e => e.summary).sort((a, b) => b.startTime.localeCompare(a.startTime));
      const manifest = {
        version: hash(JSON.stringify([fromStartTime, toStartTime, summaries.map(t => [t.id, t.startTime])])),
        traceCount: viewRecords.size,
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
      const store = { records: viewRecords, summaries, cases, manifest, window, observationCounts: new Map(), statsPending: true };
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
        for (const [runId, entry] of viewRecords) {
          const s = entry.summary;
          const ids = entry.memberIds?.length ? entry.memberIds : [runId];
          // 跨窗补读成员不在本窗口统计里：保留补读摘要，不用部分成员计数覆盖。
          if (ids.length > 1 && !ids.every(id => store.observationCounts.has(id))) continue;
          // 计数 map 是稀疏的（只有命中的真实 trace 才有键），按存在值求和；全部缺失时回退原摘要值。
          const sumOf = (map) => {
            const vals = ids.map(id => map.get(id)).filter(v => v != null);
            return vals.length ? vals.reduce((n, v) => n + v, 0) : null;
          };
          const count = sumOf(store.observationCounts);
          if (count != null) {
            s.observationCount = count;
            s.rootsOnly = count > entry.trace.observations.length;
            entry.trace.rootsOnly = s.rootsOnly;
            if (ids.length > 1) store.observationCounts.set(runId, count);
          }
          // 根记录列表不含子记录：以下计数为服务端聚合近似，打开详情后以完整映射为准。
          s.loopCount = sumOf(modelCounts) ?? s.loopCount;
          s.generationCount = sumOf(generationCounts) ?? s.generationCount;
          s.errorCount = sumOf(errorCounts) ?? s.errorCount;
          s.warningCount = sumOf(warningCounts) ?? s.warningCount;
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
    const done = task.finally(() => pendingLoads.delete(key));
    if (hit) {
      done.catch(() => {});
      return { ...hit.store, stale: true };
    }
    return done;
  }

  // 默认窗口：最新有数据的一天往前 defaultDays 天（UTC+8日界），首屏不再全量90天。
  // 显式 from/to 或 days 参数：按用户窗口查询，超上限时如实截断到 maxLookbackDays。
  // 锚点过期时先沿用上一份窗口，最新数据日的确认放在后台，避免列表被一次轻量请求堵住。
  let anchorCache;
  function refreshAnchor() {
    if (anchorRefresh) return anchorRefresh;
    anchorRefresh = (async () => {
      try {
        const next = await resolveDefaultWindow();
        anchorCache = { ...next, at: now() };
        const fromTime = Math.max(next.toTime - next.days * 86400000, next.toTime - maxLookbackDays * 86400000);
        await loadWindow(fromTime, next.toTime, { days: next.days, anchorDay: next.anchorDay });
      } catch {
        // 锚点刷新失败时保留上一份窗口，下次列表请求再试。
      } finally {
        anchorRefresh = null;
      }
    })();
    return anchorRefresh;
  }
  async function load(force = false, query = null) {
    const explicit = query ? resolveWindow(query) : null;
    if (explicit?.fromTime != null) {
      const toTime = Math.min(explicit.toTime, now() + 86400000);
      const fromTime = Math.max(explicit.fromTime, toTime - maxLookbackDays * 86400000);
      return loadWindow(fromTime, toTime, { days: null, custom: true });
    }
    if (!anchorCache || now() - anchorCache.at >= ttl) {
      if (anchorCache) refreshAnchor();
      else anchorCache = { ...(await resolveDefaultWindow()), at: now() };
    }
    const base = anchorCache;
    const days = explicit?.days ?? base.days;
    const fromTime = Math.max(base.toTime - days * 86400000, base.toTime - maxLookbackDays * 86400000);
    return loadWindow(fromTime, base.toTime, { days, anchorDay: base.anchorDay });
  }

  // 单Trace完整读取：全部observation含io，归一化后重建，与离线导出同构。
  // 同一条 Trace 的并发补读共用一次请求。
  const traceCache = new Map();
  const pendingTraces = new Map();
  async function fullTrace(id) {
    const hit = traceCache.get(id);
    if (hit && now() - hit.at < ttl) return hit;
    const pending = pendingTraces.get(id);
    if (pending) return pending;
    const task = (async () => {
      const rows = await api.listObservations({ traceId: id, fields: 'core,basic,io', limit: 1000 });
      if (!rows.length) return null;
      const trace = buildTrace(rows.map(normalizeObservation));
      const mapping = mapTrace(trace);
      const fingerprint = hash(JSON.stringify(trace));
      const entry = { trace, mapping, fingerprint, at: now() };
      traceCache.set(id, entry);
      if (traceCache.size > 16) traceCache.delete(traceCache.keys().next().value);
      return entry;
    })();
    pendingTraces.set(id, task);
    try { return await task; } finally { pendingTraces.delete(id); }
  }

  // 搜索深扫按整轮取完整观测：合并模式下把成员的真实完整 Trace 拼成一条扫描载体；
  // 单成员或原始模式与 fullTrace 完全一致。
  async function fullScanEntry(summary) {
    const ids = summary?.memberIds?.length > 1 ? summary.memberIds : [summary.id];
    if (ids.length === 1) return fullTrace(summary.id);
    const parts = await Promise.all(ids.map(id => fullTrace(id)));
    if (parts.some(p => !p)) return null;
    const trace = mergeRoundRootTrace(parts.map(p => ({ trace: p.trace })));
    return { ...parts[0], trace };
  }

  const coverageOf = (store, scope, scanned, extra = {}) => ({
    scope: scope === 'all'
      ? 'Trace与时间窗口内有界扫描的Observation原文；不代表内网全库'
      : '查询窗口内Trace根记录的名称、原始输入与原始输出',
    scanned,
    timezone: 'Asia/Shanghai',
    window: store.window,
    ...(store.stale ? { stale: true } : {}),
    ...extra,
  });

  async function list(query, all = false) {
    return queryStore(await load(false, query), query, all);
  }

  async function queryStore(store, query, all = false) {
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
        const entry = await fullScanEntry(summary);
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

  // 带原文的页小一些，避免单页过大触发超时；不含原文的子记录可以一次多取。
  const IDENTITY_IO_LIMIT = 500;
  const IDENTITY_META_LIMIT = 1000;
  const DEEP_CONCURRENCY = 4;
  const identityCache = new Map();
  const identityPending = new Map();

  function stampCases(items, cases) {
    for (const item of items) {
      item.summary.caseIds = cases.filter(c => c.traceIds.includes(item.summary.id)).map(c => c.id);
    }
    return items;
  }

  // 根记录保留输入输出；子记录只要层级、名称、状态和错误数。子记录原文留给关键词未命中时的有界补读。
  async function loadIdentitySplit(filter) {
    const [roots, children, cases] = await Promise.all([
      api.listObservations({ ...filter, isRootObservation: true, fields: 'core,basic,io', limit: IDENTITY_IO_LIMIT }),
      api.listObservations({ ...filter, isRootObservation: false, fields: 'core,basic', limit: IDENTITY_META_LIMIT }),
      casesCached(),
    ]);
    return { items: packaged([...roots, ...children], cases), truncated: false };
  }

  async function loadRootCorpus() {
    const [rows, cases] = await Promise.all([
      api.listObservations({ isRootObservation: true, fields: 'core,basic,io', limit: IDENTITY_IO_LIMIT, maxRows: maxIdentityRoots }),
      casesCached(),
    ]);
    const capped = rows.slice(0, maxIdentityRoots);
    return { items: packaged(capped, cases), truncated: rows.length >= maxIdentityRoots };
  }

  // 关键词语料和按 ID 取回的会话与具体词无关，过期后先用上一份。
  async function cachedIdentity(key, load) {
    const hit = identityCache.get(key);
    if (hit && now() - hit.at < ttl) return { ...hit.value, stale: false };
    const pending = identityPending.get(key);
    if (pending) return pending;
    const task = (async () => {
      const value = await load();
      identityCache.set(key, { at: now(), value });
      if (identityCache.size > 32) {
        for (const old of identityCache.keys()) {
          if (old !== key) { identityCache.delete(old); break; }
        }
      }
      return { ...value, stale: false };
    })();
    const done = task.finally(() => identityPending.delete(key));
    identityPending.set(key, done);
    if (hit) {
      done.catch(() => {});
      return { ...hit.value, stale: true };
    }
    return done;
  }

  async function collectIdentity(query, cases) {
    const sid = (query.get('sid') ?? '').trim();
    const user = (query.get('user') ?? '').trim();
    const q = (query.get('q') ?? '').trim();
    const mode = query.get('mode') ?? 'keyword';
    let truncated = false;
    let stale = false;
    let fetched = [];
    if (sid) {
      const cached = await cachedIdentity('session:' + sid, () => loadIdentitySplit({ sessionId: sid }));
      fetched = cached.items;
      stale = cached.stale;
    } else if (user) {
      const cached = await cachedIdentity('user:' + user, () => loadIdentitySplit({ userId: user }));
      fetched = cached.items;
      stale = cached.stale;
    } else if (mode === 'session') {
      const [bySession, byTrace] = await Promise.all([
        cachedIdentity('session:' + q, () => loadIdentitySplit({ sessionId: q })),
        cachedIdentity('trace:' + q, () => loadIdentitySplit({ traceId: q })),
      ]);
      const seen = new Set();
      fetched = [...bySession.items, ...byTrace.items].filter(item => seen.has(item.summary.id) ? false : seen.add(item.summary.id));
      stale = bySession.stale || byTrace.stale;
    } else {
      const cached = await cachedIdentity('roots:' + maxIdentityRoots, () => loadRootCorpus());
      fetched = cached.items;
      truncated = cached.truncated;
      stale = cached.stale;
    }
    stampCases(fetched, cases);
    // 合并模式：按会话把成员条目归成整轮条目（单成员条目保持不变）。
    const items = roundView
      ? [...groupEntriesIntoRuns(new Map(fetched.map(item => [item.summary.id, item]))).values()]
      : fetched;
    return {
      summaries: items.map(item => item.summary),
      traces: new Map(items.map(item => [item.summary.id, item.trace])),
      truncated,
      stale,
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
    // 有限并行预取，仍按从新到旧入账；预算用完停在同一条，截断口径不变。
    let budget = maxObservationScan;
    let scanned = 0;
    let truncated = false;
    let next = 0;
    const inflight = new Map();
    const schedule = () => {
      while (inflight.size < DEEP_CONCURRENCY && next < pending.length) {
        const index = next++;
        inflight.set(index, fullScanEntry(pending[index]));
      }
    };
    schedule();
    for (let i = 0; i < pending.length; i++) {
      if (scanned > 0 && budget <= 0) { truncated = true; break; }
      const entry = await inflight.get(i);
      inflight.delete(i);
      schedule();
      if (!entry) continue;
      const summary = pending[i];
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
      const matches = await queryStore(store, normalized, true);
      const hits = new Map(matches.items.map(t => [t.id, t]));
      return groupSessions(store.summaries, normalized, { hits, manifest: store.manifest, cases: matches.cases, coverage: matches.coverage });
    }
    // 关键词、Session ID、用户 ID 不看时间预设，也不看自定义起止日期。
    // 只按 ID 或原文去取，不顺带把默认时间窗口拉下来。
    const cases = await casesCached();
    const free = withoutTime(normalized);
    const collected = await collectIdentity(free, cases);
    const matched = await hitsFor(collected.summaries, collected.traces, free);
    const page = groupSessions(collected.summaries, free, {
      hits: matched.hits,
      manifest: manifestFor(collected.summaries, cases),
      cases: cases.map(({ analysis, ...c }) => c),
      coverage: coverageOf({ window: undefined }, free.get('scope') ?? 'summary', matched.scanned, {
        identityLookup: true,
        ...(collected.stale ? { stale: true } : {}),
        ...(collected.truncated || matched.truncated ? { truncated: true, maxObservationScan, maxIdentityRoots } : {}),
      }),
    });
    return page;
  }

  function manifestFor(summaries, cases) {
    const sorted = [...summaries].sort((a, b) => b.startTime.localeCompare(a.startTime));
    return {
      version: hash(JSON.stringify(sorted.map(t => [t.id, t.startTime]))),
      traceCount: summaries.length,
      sessionCount: new Set(summaries.map(t => t.sessionId).filter(Boolean)).size,
      tracesWithoutSession: summaries.filter(t => !t.sessionId).length,
      observationCount: summaries.reduce((n, t) => n + t.observationCount, 0),
      errorCount: summaries.reduce((n, t) => n + t.errorCount, 0),
      earliest: sorted.at(-1)?.startTime ?? '',
      latest: sorted[0]?.startTime ?? '',
      sources: [{ name: 'langfuse', bytes: 0, modifiedAt: new Date(now()).toISOString() }],
      conflicts: [],
      caseCount: cases.length,
      mode: 'langfuse-live',
    };
  }

  function summariesInWindows(id) {
    let best = null;
    for (const hit of windowCache.values()) {
      const traces = hit.store.summaries.filter(t => t.sessionId === id);
      if (!traces.length) continue;
      if (!best || hit.loadedAt >= best.at) best = { at: hit.loadedAt, traces };
    }
    return best ? best.traces.sort((a, b) => a.startTime.localeCompare(b.startTime)) : null;
  }

  function recordInWindows(traceId) {
    let best = null;
    for (const hit of windowCache.values()) {
      const entry = hit.store.records.get(traceId);
      if (!entry) continue;
      if (!best || hit.loadedAt >= best.at) best = { at: hit.loadedAt, entry, store: hit.store };
    }
    return best;
  }

  async function pullSession(id) {
    const cases = await casesCached();
    const rows = await api.listObservations({ sessionId: id, isRootObservation: true, fields: 'core,basic,io' });
    const built = entriesFromRootRows(rows, cases);
    const view = roundView ? groupEntriesIntoRuns(built) : built;
    const traces = [...view.values()].map(entry => entry.summary).sort((a, b) => a.startTime.localeCompare(b.startTime));
    sessionCache.set(id, { traces, at: now() });
    if (sessionCache.size > 32) sessionCache.delete(sessionCache.keys().next().value);
    return traces;
  }

  function refreshSession(id) {
    const existing = pendingSessions.get(id);
    if (existing) return existing;
    const task = pullSession(id).finally(() => pendingSessions.delete(id));
    pendingSessions.set(id, task);
    return task;
  }

  async function sessionTraces(id) {
    const fromWindow = summariesInWindows(id);
    if (fromWindow) return fromWindow;
    const hit = sessionCache.get(id);
    if (hit && now() - hit.at < ttl) return hit.traces;
    return refreshSession(id);
  }

  async function session(id) {
    if (!id) return null;
    const traces = await sessionTraces(id);
    return traces.length ? { id, traces, coverage: '查询窗口内该会话的Trace；不代表内网全部运行' } : null;
  }

  // 定位用会话：在 session() 基础上补每条 Trace 的工具名链（toolNames）。
  // 会话摘要只拉根记录（省流量），而工具调用名只在 GENERATION 子记录的输出里；
  // 这里按 type=GENERATION 过滤单独拉一次（带缓存），拉不到时降级为无链，不阻断定位主流程。
  async function sessionForLocate(id) {
    const base = await session(id);
    if (!base) return null;
    const cached = locateChainCache.get(id);
    if (cached && now() - cached.at < ttl) {
      return { ...base, traces: mergeToolNames(base.traces, cached.toolNamesById) };
    }
    const toolNamesById = new Map();
    try {
      const rows = await api.listObservations({
        sessionId: id,
        filter: [{ type: 'string', column: 'type', operator: '=', value: 'GENERATION' }],
        fields: 'core,basic,io',
      });
      for (const [traceId, observations] of groupByTrace(rows)) {
        const names = toolNamesOfTrace({ observations });
        if (names.length) toolNamesById.set(traceId, names);
      }
    } catch {
      // 生成记录拉取失败：链缺省即可，定位仍可用其余信号（错误数/步数/耗时/输入输出）。
    }
    locateChainCache.set(id, { at: now(), toolNamesById });
    if (locateChainCache.size > 32) locateChainCache.delete(locateChainCache.keys().next().value);
    return { ...base, traces: mergeToolNames(base.traces, toolNamesById) };
  }

  function mergeToolNames(traces, toolNamesById) {
    if (!toolNamesById.size) return traces;
    return traces.map(trace => {
      const ids = trace.memberIds?.length ? trace.memberIds : [trace.id];
      const names = [...new Set(ids.flatMap(id => toolNamesById.get(id) ?? []))];
      return names.length ? { ...trace, toolNames: names } : trace;
    });
  }

  // 合并模式 detail：任一成员（含主 ID）反查到所属整轮，逐条完整读取后组合成一条完整拆解视图。
  // 单成员或找不到轮次返回 null，交回原有单条路径；成员缺失/结构冲突抛 503，不伪装成整轮成功。
  async function composeDetail(id, entry, options = {}) {
    const sessionId = entry.trace.sessionId;
    if (!sessionId) return null;
    // 以完整会话（sessionId 全量根目录，不受列表时间窗截断）确定轮次成员，避免把部分窗口当完整轮。
    let sessionSummaries = [];
    try {
      const cached = sessionCache.get(sessionId);
      sessionSummaries = cached && now() - cached.at < ttl ? cached.traces : await refreshSession(sessionId);
    } catch {
      const known = summariesInWindows(sessionId)?.find(t => t.id === id || (t.memberIds ?? []).includes(id));
      if ((known?.memberIds?.length ?? 0) > 1) {
        const error = new Error('无法读取完整会话记录，无法组合本轮视图'); error.statusCode = 503; throw error;
      }
      return null;
    }
    const run = sessionSummaries.find(t => t.id === id || (t.memberIds ?? []).includes(id));
    if (!run || !(run.memberIds?.length > 1)) return null;
    const memberIds = run.memberIds;
    const parts = [];
    for (const memberId of memberIds) {
      const part = memberId === entry.trace.id ? entry : await fullTrace(memberId);
      if (!part) { const error = new Error('本轮记录不完整：缺少成员记录 ' + memberId); error.statusCode = 503; throw error; }
      parts.push(part);
    }
    const members = parts.map(p => ({ trace: p.trace, tree: deriveSemanticTree(p.trace.observations), mapping: p.mapping }));
    const composed = composeRoundTrace(members);
    if (!composed.ok) { const error = new Error('无法组合本轮记录：' + composed.reason); error.statusCode = 503; throw error; }
    const cases = await casesCached();
    const { trace, semanticTree, mapping } = composed;
    const fresh = {
      observationCount: trace.observations.length,
      loopCount: mapping.loops.length,
      generationCount: trace.observations.filter(o => o.type === 'GENERATION').length,
      errorCount: trace.observations.filter(o => (o.level ?? 'DEFAULT') === 'ERROR').length,
      warningCount: trace.observations.filter(o => (o.level ?? 'DEFAULT') === 'WARNING').length,
      rootsOnly: false,
    };
    const located = recordInWindows(trace.id);
    if (located?.entry) Object.assign(located.entry.summary, fresh);
    Object.assign(run, fresh);
    const caseIds = cases.filter(c => c.traceIds.some(tid => memberIds.includes(tid))).map(c => c.id);
    const fingerprint = hash(JSON.stringify([ROUND_VIEW_RULE, ...parts.map(p => [p.trace.id, p.fingerprint])]));
    const wantV2 = options?.wantV2 === true;
    const semanticModel = wantV2 ? parseSemanticTrace(trace.observations, { traceId: trace.id }) : undefined;
    return {
      ...run, ...fresh, id: trace.id, caseIds,
      rawInput: trace.input, rawOutput: trace.output, observations: trace.observations,
      loops: mapping.loops,
      requestId: mapping.requestIds[0] ?? mapping.containerIds[0] ?? '',
      deliveryId: mapping.deliveryIds.at(-1) ?? mapping.containerIds[0] ?? '',
      mapping,
      ...(wantV2 ? { semanticTree: null, semanticModel } : { semanticTree }),
      source: {
        version: located?.store.manifest.version ?? fingerprint, fingerprint,
        origins: [{ file: 'langfuse', index: 0, fingerprint }],
        observationCount: trace.observations.length,
        platform: '内网 Langfuse v4 API',
      },
      related: sessionSummaries.filter(x => x.id !== trace.id),
      caseReferences: cases.filter(c => c.traceIds.some(tid => memberIds.includes(tid))),
    };
  }

  async function detail(id, options = {}) {
    const entry = await fullTrace(id);
    if (!entry) return null;
    const wantV2 = String(options?.semanticVersion ?? '') === '2' && traceSemanticMode === 'v2';
    if (roundView) {
      const composed = await composeDetail(id, entry, { wantV2 });
      if (composed) return composed;
    }
    const { trace, mapping, fingerprint } = entry;
    const cases = await casesCached();
    const located = recordInWindows(id);
    const known = located?.entry;
    let sessionSummaries = [];
    if (trace.sessionId) {
      try { sessionSummaries = await sessionTraces(trace.sessionId); } catch { sessionSummaries = []; }
    }
    const sessionSummary = sessionSummaries.find(t => t.id === id);
    const caseIds = cases.filter(c => c.traceIds.includes(id)).map(c => c.id);
    const summary = known?.summary ?? sessionSummary ?? traceSummary(trace, mapping, caseIds);
    // 错误/警告/记录数以本次完整读取为准（根记录阶段缺basic字段组，level全为DEFAULT），
    // 并回写窗口摘要与会话列表，避免"外层有异常、详情无异常"的口径漂移。
    const errorCount = trace.observations.filter(o => (o.level ?? 'DEFAULT') === 'ERROR').length;
    const warningCount = trace.observations.filter(o => (o.level ?? 'DEFAULT') === 'WARNING').length;
    const fresh = { observationCount: trace.observations.length, loopCount: mapping.loops.length, generationCount: trace.observations.filter(o => o.type === 'GENERATION').length, errorCount, warningCount, rootsOnly: false };
    if (known) Object.assign(known.summary, fresh);
    if (sessionSummary && sessionSummary !== known?.summary) Object.assign(sessionSummary, fresh);
    const full = { ...summary, ...fresh };
    let semanticTree = null;
    let semanticModel;
    if (wantV2) semanticModel = parseSemanticTrace(trace.observations, { traceId: id });
    else {
      try { semanticTree = deriveSemanticTree(trace.observations); } catch { semanticTree = null; }
    }
    return {
      ...full,
      rawInput: trace.input, rawOutput: trace.output, observations: trace.observations,
      loops: mapping.loops,
      requestId: mapping.requestIds[0] ?? mapping.containerIds[0] ?? '',
      deliveryId: mapping.deliveryIds.at(-1) ?? mapping.containerIds[0] ?? '',
      mapping,
      semanticTree,
      ...(wantV2 ? { semanticModel } : {}),
      source: {
        version: located?.store.manifest.version ?? fingerprint, fingerprint,
        origins: [{ file: 'langfuse', index: 0, fingerprint }],
        observationCount: trace.observations.length,
        platform: '内网 Langfuse v4 API',
      },
      related: sessionSummaries.filter(x => x.id !== id),
      caseReferences: cases.filter(c => c.traceIds.includes(id)),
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
    load, list, sessions, session, sessionForLocate, detail, raw, guideExample,
    // 后台逐Trace统计的就绪Promise；测试与验收脚本可显式等待。
    get statsReady() { return this._statsReady ?? Promise.resolve(cached); },
    set statsReady(value) { this._statsReady = value; },
  };
  return apiRef;
}
