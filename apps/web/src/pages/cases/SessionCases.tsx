import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Database,
  Search,
  Info,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import {
  localTime,
  request,
  useDataSource,
  useLiveProject,
  type SessionPage,
} from "../../api/realData";
import { Button, Empty, Notice } from "../../components/ui";
import { DataSourceSwitch } from "../../app/DataSourceSwitch";
import {
  TRACE_COUNTS,
  DEMO_SESSION_IDS,
  TIME_PRESETS,
  dayText,
} from "./session-cases-format";
import { SessionCasesDetail } from "./SessionCasesDetail";
type Props = {
  params: URLSearchParams;
  onStart: (
    id: string,
    contrast: string[],
    symptom: string,
    expected: string,
  ) => void;
  go: (path: string) => void;
};
export function Cases({ params, onStart, go }: Props) {
  const sessionId = params.get("session") ?? "",
    traceId = params.get("trace") ?? "",
    q = params.get("q") ?? "",
    caseId = params.get("case") ?? "";
  const days = params.get("days") ?? "3";
  const [query, setQuery] = useState(q),
    [from, setFrom] = useState(params.get("from") ?? ""),
    [to, setTo] = useState(params.get("to") ?? ""),
    [user, setUser] = useState(params.get("user") ?? ""),
    [sessionQuery, setSessionQuery] = useState(params.get("sid") ?? ""),
    [status, setStatus] = useState(params.get("status") ?? ""),
    [traces, setTraces] = useState(params.get("traces") ?? "");
  const [sessionIdMenuOpen, setSessionIdMenuOpen] = useState(false);
  const sessionIdFieldRef = useRef<HTMLLabelElement>(null);
  const [source] = useDataSource();
  const [project] = useLiveProject();
  useEffect(() => {
    if (!sessionIdMenuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        sessionIdFieldRef.current &&
        !sessionIdFieldRef.current.contains(event.target as Node)
      ) {
        setSessionIdMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSessionIdMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [sessionIdMenuOpen]);
  const [data, setData] = useState<SessionPage>(),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [attempt, setAttempt] = useState(0);
  const searchKey = params.toString();
  const timeMode = from || to ? "custom" : days;
  useEffect(() => {
    setQuery(q);
    setFrom(params.get("from") ?? "");
    setTo(params.get("to") ?? "");
    setUser(params.get("user") ?? "");
    setSessionQuery(params.get("sid") ?? "");
    setStatus(params.get("status") ?? "");
    setTraces(params.get("traces") ?? "");
  }, [q, searchKey]);
  useEffect(() => {
    if (sessionId) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    const queryParams = new URLSearchParams(searchKey);
    queryParams.delete("view");
    const path = "sessions?" + queryParams;
    request<SessionPage>(path, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        setData(result);
        if (!result.coverage.stale) return;
        request<SessionPage>(path, controller.signal)
          .then((fresh) => {
            if (!controller.signal.aborted) setData(fresh);
          })
          .catch((reason) => {
            if (reason.name !== "AbortError" && !controller.signal.aborted) setError(reason.message);
          });
      })
      .catch((reason) => {
        if (reason.name !== "AbortError") setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [searchKey, sessionId, attempt, source, project]);
  function change(patch: Record<string, string>) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    go("/cases?" + next);
  }
  function applyFilters() {
    change({
      q: query.trim(),
      user: user.trim(),
      sid: sessionQuery.trim(),
      status,
      traces,
      // 自定义日期随查询一起生效；预设模式清掉残留的 from/to。
      from: timeMode === "custom" ? from : "",
      to: timeMode === "custom" ? to : "",
      days: timeMode === "custom" || timeMode === "3" ? "" : timeMode,
      page: "1",
      session: "",
      trace: "",
    });
  }
  function pickTime(id: string) {
    if (id === "custom") {
      // 进入自定义：预填当前窗口日期，等用户改完点查询。
      const window = data?.coverage.window;
      const toDay = (iso: string) =>
        new Date(new Date(iso).getTime() + 8 * 3600000 - 86400000)
          .toISOString()
          .slice(0, 10);
      setFrom(
        window ? new Date(window.fromStartTime).toISOString().slice(0, 10) : "",
      );
      setTo(window ? toDay(window.toStartTime) : "");
      return;
    }
    setFrom("");
    setTo("");
    change({ days: id === "3" ? "" : id, from: "", to: "", page: "1" });
  }
  function resetFilters() {
    setQuery("");
    setUser("");
    setSessionQuery("");
    setStatus("");
    setTraces("");
    setFrom("");
    setTo("");
    go("/cases");
  }
  function rowPath(row: SessionPage["items"][number]) {
    const next = new URLSearchParams(params);
    const session = row.sessionId ?? "";
    const trace = row.matched[0]?.id ?? row.id;
    if (session) next.set("session", session);
    else next.delete("session");
    if (trace) next.set("trace", trace);
    else next.delete("trace");
    return "/cases?" + next.toString();
  }
  function rowHref(row: SessionPage["items"][number]) {
    return new URL("#" + rowPath(row), window.location.href).toString();
  }
  function openRow(row: SessionPage["items"][number]) {
    go(rowPath(row));
  }
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; href: string } | null>(null);
  const rowMenuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!rowMenu) return;
    const close = () => setRowMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    const onPointer = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && rowMenuRef.current?.contains(target)) return;
      close();
    };
    rowMenuRef.current?.querySelector("button")?.focus();
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [rowMenu]);
  const viewing = !!sessionId || !!traceId;
  const hasFilters = !!(q || user || sessionQuery || status || traces || from || to || days !== "3" || caseId);
  const coverageWindow = data?.coverage.window;
  const windowLabel = coverageWindow
    ? `${dayText(coverageWindow.fromStartTime)} – ${dayText(new Date(new Date(coverageWindow.toStartTime).getTime() - 86400000).toISOString())}`
    : "";
  return (
    <main id="main" tabIndex={-1} className={viewing ? "pt-cases pt-cases-focus" : "pt-cases"}>
      {viewing ? (
        <SessionCasesDetail
          sessionId={sessionId}
          traceId={traceId}
          change={change}
          onStart={onStart}
        />
      ) : (
        <>
          <header className="pt-title">
            <div className="pt-title-row">
              <h1>挑选一条运行，开始定位</h1>
              <div className="pt-title-tools">
                <DataSourceSwitch />
              </div>
            </div>
            <p>
              挑一条运行进入定位。关键词、Session ID、用户 ID 不受上面的时间范围限制。
              {source === "live"
                ? "这三个都不填时，默认显示最近3天有数据的运行。"
                : "当前读取 data 目录离线导出。"}
            </p>
          </header>
          <form
            className="pt-filterbar"
            onSubmit={(e) => {
              e.preventDefault();
              applyFilters();
            }}
          >
            <div className="pt-filter-row">
              <div className="pt-time-presets" role="group" aria-label="时间范围">
                {TIME_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    className={timeMode === preset.id ? "active" : ""}
                    aria-pressed={timeMode === preset.id}
                    onClick={() => pickTime(preset.id)}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
              {timeMode === "custom" && (
                <div className="pt-date-range">
                  <label>
                    <span className="sr-only">起始日期</span>
                    <input
                      type="date"
                      aria-label="起始日期"
                      value={from}
                      onChange={(e) => setFrom(e.target.value)}
                    />
                  </label>
                  <span>→</span>
                  <label>
                    <span className="sr-only">结束日期</span>
                    <input
                      type="date"
                      aria-label="结束日期"
                      value={to}
                      onChange={(e) => setTo(e.target.value)}
                    />
                  </label>
                </div>
              )}
              <label className="pt-status-filter">
                <span>状态</span>
                <select
                  aria-label="执行状态"
                  value={status}
                  onChange={(e) => {
                    setStatus(e.target.value);
                    change({ status: e.target.value, page: "1" });
                  }}
                >
                  <option value="">全部</option>
                  <option value="error">包含ERROR</option>
                </select>
              </label>
              <label className="pt-trace-filter">
                <span>Trace数</span>
                <select
                  aria-label="会话内 Trace 条数"
                  value={traces}
                  onChange={(e) => {
                    setTraces(e.target.value);
                    change({ traces: e.target.value, page: "1" });
                  }}
                >
                  {TRACE_COUNTS.map((item) => (
                    <option key={item.id || "all"} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              <Button variant="secondary" type="submit" disabled={loading}>
                <Search size={14} />
                查询
              </Button>
              {hasFilters && (
                <button
                  type="button"
                  className="pt-filter-reset"
                  onClick={resetFilters}
                >
                  <RotateCcw size={13} />
                  重置
                </button>
              )}
            </div>
            <div className="pt-filter-row pt-filter-fields">
              <label className="pt-field">
                <span>关键词</span>
                <input
                  aria-label="关键词"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="请求、回复、工具或完整 Trace ID"
                />
              </label>
              <label
                className="pt-field pt-session-id-field"
                ref={sessionIdFieldRef}
              >
                <span>Session ID</span>
                <input
                  aria-label="Session ID"
                  value={sessionQuery}
                  onChange={(e) => setSessionQuery(e.target.value)}
                  onDoubleClick={() => setSessionIdMenuOpen(true)}
                  placeholder="精确匹配会话"
                  title="双击可选择示例 Session ID"
                  autoComplete="off"
                />
                {sessionIdMenuOpen && (
                  <ul
                    className="pt-session-id-menu"
                    role="listbox"
                    aria-label="示例 Session ID"
                  >
                    {DEMO_SESSION_IDS.map((id) => (
                      <li key={id}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={sessionQuery === id}
                          onClick={() => {
                            setSessionQuery(id);
                            setSessionIdMenuOpen(false);
                          }}
                        >
                          {id}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </label>
              <label className="pt-field">
                <span>用户 ID</span>
                <input
                  aria-label="用户 ID"
                  value={user}
                  onChange={(e) => setUser(e.target.value)}
                  placeholder="精确匹配 userId"
                />
              </label>
            </div>
            {hasFilters && (
              <div className="pt-filter-chips" aria-label="当前筛选条件">
                <span>当前条件</span>
                {q && (
                  <button type="button" onClick={() => change({ q: "", page: "1" })}>
                    <span className="pt-chip-text" title={q}>关键词：{q}</span>
                    <X size={11} />
                  </button>
                )}
                {sessionQuery && (
                  <button type="button" title={sessionQuery} onClick={() => change({ sid: "", page: "1" })}>
                    <span className="pt-chip-text">Session：{sessionQuery}</span>
                    <X size={11} />
                  </button>
                )}
                {user && (
                  <button type="button" onClick={() => change({ user: "", page: "1" })}>
                    <span className="pt-chip-text" title={user}>用户：{user}</span>
                    <X size={11} />
                  </button>
                )}
                {status === "error" && (
                  <button type="button" onClick={() => change({ status: "", page: "1" })}>
                    <span className="pt-chip-text">包含ERROR</span>
                    <X size={11} />
                  </button>
                )}
                {traces && (
                  <button type="button" onClick={() => change({ traces: "", page: "1" })}>
                    <span className="pt-chip-text">
                      Trace数：{TRACE_COUNTS.find((item) => item.id === traces)?.label ?? traces}
                    </span>
                    <X size={11} />
                  </button>
                )}
                {caseId && (
                  <button type="button" onClick={() => change({ case: "", page: "1" })}>
                    <span className="pt-chip-text">案例：{caseId.includes("selection") ? "选中状态" : "工具参数"}</span>
                    <X size={11} />
                  </button>
                )}
              </div>
            )}
          </form>
          <div className="pt-list-meta">
            <span>
              {data?.total ?? 0} 组结果
              {q || params.get("user") || params.get("sid")
                ? <> · 这三项不限时间</>
                : windowLabel && <> · 窗口 {windowLabel}（UTC+8）</>}
              {data?.coverage.truncated && <> · 关键词这次扫到了上限，更早的运行可能没包含</>}
            </span>
            <span>
              {data?.manifest.traceCount ?? "—"} 条Trace ·{" "}
              {data?.manifest.mode === "langfuse-live"
                ? "内网实时查询"
                : "本地离线导出"}
            </span>
          </div>
          {error ? (
            <Notice tone="warning">
              {error}
              <Button
                variant="secondary"
                onClick={() => setAttempt((n) => n + 1)}
              >
                <RefreshCw size={14} />
                重试
              </Button>
            </Notice>
          ) : loading ? (
            <div className="pt-loading" role="status">
              正在查询运行记录…
            </div>
          ) : data?.items.length ? (
            <section className="pt-session-list">
              <div className="pt-session-columns">
                <span>会话 / 请求摘要</span>
                <span>用户 ID</span>
                <span>Trace数</span>
                <span>耗时</span>
                <span>最近发生</span>
                <span />
              </div>
              {data.items.map((row) => (
                <a
                  className="pt-session-row"
                  key={row.id}
                  href={"#" + rowPath(row)}
                  onClick={(event) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
                    event.preventDefault();
                    openRow(row);
                  }}
                  onContextMenu={(event) => {
                    event.preventDefault();
                    const width = 168;
                    const height = 44;
                    setRowMenu({
                      x: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
                      y: Math.max(8, Math.min(event.clientY, window.innerHeight - height - 8)),
                      href: rowHref(row),
                    });
                  }}
                >
                  <div>
                    <Database size={17} />
                    <span>
                      <strong>
                        {(q || caseId ? row.matched[0]?.input : row.input) ||
                          row.input ||
                          "没有可提取的请求"}
                      </strong>
                      <small>
                        <code>
                          {row.sessionId ?? "未记录Session · " + row.id}
                        </code>
                        {(row.errorTraceCount ?? (row.errorCount > 0 ? 1 : 0)) >
                          0 && (
                          <em
                            className="pt-row-error"
                            title={`共 ${row.errorCount} 个ERROR埋点`}
                          >
                            {row.errorTraceCount ?? 1} 条异常
                          </em>
                        )}
                        {q && (
                          <span>
                            {row.matched.length} 条命中 · 保留完整会话
                          </span>
                        )}
                      </small>
                      {row.matched[0]?.match && (
                        <p className="pt-match">
                          {row.matched[0].match.field}：
                          {row.matched[0].match.snippet}
                        </p>
                      )}
                    </span>
                  </div>
                  <span className="pt-row-user" title={row.userId || undefined}>
                    {row.userId || "未记录"}
                  </span>
                  <span>{row.traceCount} 条</span>
                  <span className="pt-row-duration">
                    {row.duration == null
                      ? "—"
                      : row.duration >= 60
                        ? (row.duration / 60).toFixed(1) + " min"
                        : row.duration.toFixed(1) + " s"}
                  </span>
                  <span>{localTime(row.latest, true)}</span>
                  <span>
                    查看{row.sessionId ? "会话" : "运行"}
                    <ArrowRight size={13} />
                  </span>
                </a>
              ))}
            </section>
          ) : (
            <Empty title="没有找到匹配的会话或运行">
              {q || params.get("user") || params.get("sid")
                ? "关键词、Session ID、用户 ID 都不看上面的时间范围。Session ID 和用户 ID 要整段一致；关键词从最新的运行往前找。请核对粘贴的是不是完整 ID。"
                : traces
                  ? "当前结果里没有这个 Trace 条数的会话。可以改回全部，或放宽时间范围。"
                  : "可以放宽时间，或清除条件后再试。"}
            </Empty>
          )}
          <footer className="pt-pagination">
            <span>
              {data?.total ?? 0} 组结果 · 第 {data?.page ?? 1} /{" "}
              {data?.pages ?? 1} 页
            </span>
            <div>
              <Button
                variant="ghost"
                aria-label="上一页"
                disabled={loading || !data || data.page <= 1}
                onClick={() => change({ page: String((data?.page ?? 1) - 1) })}
              >
                <ArrowLeft size={14} />
              </Button>
              <Button
                variant="ghost"
                aria-label="下一页"
                disabled={loading || !data || data.page >= data.pages}
                onClick={() => change({ page: String((data?.page ?? 1) + 1) })}
              >
                <ArrowRight size={14} />
              </Button>
            </div>
          </footer>
          <p className="pt-coverage">
            <Info size={14} />
            {data?.manifest.mode === "langfuse-live"
              ? data?.coverage.identityLookup
                ? `关键词、Session ID、用户 ID 不按时间范围查。Session ID 和用户 ID 按整段精确匹配。关键词从最新运行往前扫${data?.coverage.truncated ? "，这次已到扫描上限，更早的运行可能没包含" : ""}，不代表内网全库。没有Session的运行独立保留；未记录ERROR不代表业务正常。`
                : `检索覆盖内网查询窗口内的Trace；全量范围按扫描上限有界读取${data?.coverage.truncated ? "（本次已达上限，结果可能不全）" : ""}，不代表内网全库。没有Session的运行独立保留；未记录ERROR不代表业务正常。`
              : "检索覆盖当前导出的Trace与Observation名称、输入输出和状态信息。没有Session的运行独立保留；未记录ERROR不代表业务正常。"}
          </p>
        </>
      )}
      {rowMenu && (
        <div
          className="pt-row-menu"
          ref={rowMenuRef}
          role="menu"
          style={{ left: rowMenu.x, top: rowMenu.y }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              window.open(rowMenu.href, "_blank", "noopener,noreferrer");
              setRowMenu(null);
            }}
          >
            在新窗口打开
          </button>
        </div>
      )}
    </main>
  );
}
