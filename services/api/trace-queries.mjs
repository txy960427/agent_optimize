// 离线导出与实时Langfuse共用的查询逻辑：过滤、关键词命中、分页与会话聚合。
// 行为与原 export-store 内联实现保持一致，由既有 unit/data 测试回归。
const str = value => typeof value === 'string' ? value : JSON.stringify(value) ?? '';
const finite = (value, fallback) => Number.isFinite(Number(value)) && Number(value) > 0 ? Math.floor(Number(value)) : fallback;
const DAY_MS = 86400000, TZ_OFFSET_MS = 8 * 3600000;
const localDay = time => new Date(time + TZ_OFFSET_MS).toISOString().slice(0, 10);

// 统一解析查询时间窗：days=最近N个活跃日（含锚点当天），from/to=显式UTC+8日期，可组合。
// 返回 {fromTime,toTime,fromDay,toDay,days}（毫秒与ISO由调用方转换）；无时间参数时返回null（沿用数据源默认窗口）。
// 关键词、Session ID、用户 ID 是精确定位，不跟时间窗绑定。调用方先去掉 from/to/days 再过滤。
export function withoutTime(query) {
  const next = new URLSearchParams(query);
  next.delete('from');
  next.delete('to');
  next.delete('days');
  return next;
}

export function resolveWindow(query) {
  const days = finite(query.get('days'), 0);
  const from = (query.get('from') ?? '').trim();
  const to = (query.get('to') ?? '').trim();
  if (!days && !from && !to) return null;
  const dayStart = day => new Date(day + 'T00:00:00+08:00').getTime();
  if (from || to) {
    const fromDay = from || '1970-01-01';
    const toDay = to || localDay(Date.now());
    return { fromTime: dayStart(fromDay), toTime: dayStart(toDay) + DAY_MS, fromDay, toDay, days: null };
  }
  return { days };
}

// 按最新有数据的一天锚定N天窗口（UTC+8日界）：anchorDay为最新数据的本地日期。
export function anchorWindow(latestTime, days) {
  const anchorDay = localDay(latestTime);
  const toTime = new Date(anchorDay + 'T00:00:00+08:00').getTime() + DAY_MS;
  return { fromTime: toTime - days * DAY_MS, toTime, anchorDay, days };
}

export function filterSummaries(summaries, query, { rawOf, hits, includeObservations = true }) {
  const q = (query.get('q') ?? '').trim().toLowerCase();
  const mode = query.get('mode') ?? 'keyword';
  const scope = query.get('scope') ?? 'summary';
  const selectedCase = query.get('case');
  const from = query.get('from');
  const to = query.get('to');
  const status = query.get('status');
  const user = (query.get('user') ?? '').trim();
  const sid = (query.get('sid') ?? '').trim();
  const items = summaries.filter(summary => {
    if (selectedCase && !summary.caseIds.includes(selectedCase)) return false;
    if (status === 'error' && !summary.errorCount) return false;
    if (user && (summary.userId ?? '') !== user) return false;
    if (sid && (summary.sessionId ?? '').toLowerCase() !== sid.toLowerCase()) return false;
    const day = localDay(new Date(summary.startTime).getTime());
    // 跨窗补齐的整轮：摘要起始时间可能在窗口外，但窗口内有成员命中，时间筛选按命中放行。
    if (!summary.windowHit && (from && day < from || to && day > to)) return false;
    if (!q) return true;
    if (mode === 'session') return summary.sessionId.toLowerCase() === q || summary.id.toLowerCase() === q;
    const raw = rawOf(summary.id);
    const fields = [['trace.id', raw.id], ['trace.name', raw.name], ['trace.input', raw.input], ['trace.output', raw.output]];
    if (includeObservations && (scope === 'all' || raw.rootsOnly)) for (const o of raw.observations ?? []) fields.push([`observation:${o.id}.name`, o.name], [`observation:${o.id}.input`, o.input], [`observation:${o.id}.output`, o.output], [`observation:${o.id}.statusMessage`, o.statusMessage]);
    for (const [field, value] of fields) {
      const text = str(value);
      const index = text.toLowerCase().indexOf(q);
      if (index >= 0) {
        hits.set(summary.id, { field, snippet: (index > 60 ? '…' : '') + text.slice(Math.max(0, index - 60), index + q.length + 100) + (index + q.length + 100 < text.length ? '…' : '') });
        return true;
      }
    }
    return false;
  });
  return items;
}

export function paginate(items, query, { hits, manifest, cases, coverage }) {
  const pageSize = Math.min(30, finite(query.get('pageSize'), 15));
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(pages, finite(query.get('page'), 1));
  return {
    items: items.slice((page - 1) * pageSize, page * pageSize).map(t => ({ ...t, match: hits.get(t.id) })),
    total: items.length, page, pageSize, pages, manifest, cases, coverage,
  };
}

export function groupSessions(summaries, query, { hits, manifest, cases, coverage }) {
  const groups = new Map();
  for (const t of summaries) {
    const key = t.sessionId ? 'session:' + t.sessionId : 'trace:' + t.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const q = (query.get('q') ?? '').trim();
  const mode = query.get('mode') ?? 'keyword';
  // group 缺省=混合列表（会话+独立Trace同表）；显式 sessions/unassigned 时才切分。
  const group = query.get('group') ?? 'all';
  const items = [...groups.values()]
    .filter(rows => rows.some(t => hits.has(t.id)))
    .filter(rows => mode === 'session' && !!q || group !== 'unassigned' || !rows[0].sessionId)
    .filter(rows => mode === 'session' && !!q || group !== 'sessions' || !!rows[0].sessionId)
    .map(rows => {
      const ordered = [...rows].sort((a, b) => a.startTime.localeCompare(b.startTime));
      const matched = ordered.filter(t => hits.has(t.id));
      // 关键列数据：用户ID取会话内首个非空；累计耗时=有记录的Trace耗时之和，全缺省则null（不伪造）。
      const durations = rows.map(t => t.duration).filter(d => Number.isFinite(d));
      return {
        id: rows[0].sessionId || rows[0].id, sessionId: rows[0].sessionId || null, traceCount: rows.length,
        input: ordered[0].input, latest: rows[0].startTime,
        userId: rows.find(t => t.userId)?.userId ?? '',
        duration: durations.length ? durations.reduce((n, d) => n + d, 0) : null,
        errorCount: rows.reduce((n, t) => n + t.errorCount, 0),
        // 异常口径：存在ERROR埋点的Trace条数（一条Trace多个ERROR仍算1条异常运行）。
        errorTraceCount: rows.filter(t => t.errorCount > 0).length,
        matched: matched.map(t => ({ id: t.id, input: t.input, match: hits.get(t.id)?.match })),
        caseIds: [...new Set(rows.flatMap(t => t.caseIds))],
      };
    }).filter(item => inTraceCount(item.traceCount, query.get('traces')))
    .sort((a, b) => b.latest.localeCompare(a.latest));
  const pageSize = Math.min(30, Math.max(1, Math.floor(Number(query.get('pageSize'))) || 15));
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const page = Math.min(pages, Math.max(1, Math.floor(Number(query.get('page'))) || 1));
  return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pages, manifest, cases, coverage };
}

// 会话内 Trace 条数：1 = 正好一条，1+ = 多于一条。缺省时不过滤。未关联 Session 的单条运行算 1 条。
function inTraceCount(count, raw) {
  const value = (raw ?? '').trim();
  if (!value) return true;
  if (value === '1') return count === 1;
  if (value === '1+') return count > 1;
  return true;
}

export function autoMode(query) {
  const normalized = new URLSearchParams(query);
  const q = (query.get('q') ?? '').trim();
  if ((query.get('mode') ?? 'auto') === 'auto') normalized.set('mode', /^(?:[\da-f]{32}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i.test(q) ? 'session' : 'keyword');
  normalized.set('scope', 'all');
  return normalized;
}
