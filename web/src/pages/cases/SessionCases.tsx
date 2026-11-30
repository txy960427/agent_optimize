import { useEffect, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Database,
  Search,
  GitBranch,
  Info,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import type { Investigation } from "../../domain/data";
import {
  localTime,
  request,
  useDataSource,
  useTrace,
  type SessionPage,
  type SessionDetail,
} from "../../api/realData";
import { Badge, Button, Empty, Notice } from "../../components/ui";
type Props = {
  params: URLSearchParams;
  investigations: Investigation[];
  onStart: (
    id: string,
    contrast: string[],
    symptom: string,
    expected: string,
  ) => void;
  onResume: (id: string) => void;
  go: (path: string) => void;
};
// 时间预设：默认最近3天（锚定最新有数据的一天）；自定义走 from/to 日期。
const TIME_PRESETS = [
  { id: "3", label: "最近3天" },
  { id: "7", label: "近7天" },
  { id: "30", label: "近30天" },
  { id: "90", label: "近90天" },
  { id: "custom", label: "自定义" },
];
const dayText = (iso: string) =>
  iso
    ? new Date(new Date(iso).getTime() + 8 * 3600000)
        .toISOString()
        .slice(5, 10)
        .replace("-", "/")
    : "";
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
    [status, setStatus] = useState(params.get("status") ?? "");
  const [source] = useDataSource();
  const [data, setData] = useState<SessionPage>(),
    [session, setSession] = useState<SessionDetail>(),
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
  }, [q, searchKey]);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setSession(undefined);
    const queryParams = new URLSearchParams(searchKey);
    queryParams.delete("view");
    request<SessionPage | SessionDetail>(
      sessionId
        ? "sessions/" + encodeURIComponent(sessionId)
        : "sessions?" + queryParams,
      controller.signal,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        if ("traces" in result) setSession(result);
        else setData(result);
      })
      .catch((reason) => {
        if (reason.name !== "AbortError") setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [searchKey, sessionId, attempt, source]);
  const selected = session
    ? (session.traces.find((t) => t.id === traceId)?.id ??
      session.traces[0]?.id ??
      "")
    : !sessionId
      ? traceId
      : "";
  const { trace, error: traceError, retry } = useTrace(selected),
    ready = trace?.id === selected && !traceError;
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
    setFrom("");
    setTo("");
    go("/cases");
  }
  function openRow(row: SessionPage["items"][number]) {
    change({
      session: row.sessionId ?? "",
      trace: row.matched[0]?.id ?? row.id,
    });
  }
  const viewing = !!sessionId || !!traceId;
  const hasFilters = !!(q || user || sessionQuery || status || from || to || days !== "3" || caseId);
  const window = data?.coverage.window;
  const windowLabel = window
    ? `${dayText(window.fromStartTime)} – ${dayText(new Date(new Date(window.toStartTime).getTime() - 86400000).toISOString())}`
    : "";
  return (
    <main id="main" tabIndex={-1} className="pt-cases">
      {viewing ? (
        <>
          <header className="pt-breadcrumb">
            <Button
              variant="ghost"
              onClick={() => change({ session: "", trace: "" })}
            >
              <ArrowLeft size={14} />
              返回列表
            </Button>
            <span>/</span>
            <span>
              {sessionId
                ? "Session " + sessionId.slice(0, 18) + "…"
                : "未关联Session的运行"}
            </span>
          </header>
          <h1 className="sr-only">会话中的 Trace</h1>
          {error ? (
            <Notice tone="warning">
              {error}
              <Button
                variant="secondary"
                onClick={() => setAttempt((n) => n + 1)}
              >
                重试
              </Button>
            </Notice>
          ) : loading && sessionId ? (
            <div className="pt-loading" role="status">
              正在读取会话…
            </div>
          ) : (
            <div className="pt-session-detail">
              <section className="pt-turns">
                <header>
                  <strong>会话中的运行</strong>
                  <span>{session?.traces.length ?? 1} 条Trace</span>
                </header>
                <div>
                  {(session?.traces ?? (trace ? [trace] : [])).map((row, i) => (
                    <button
                      key={row.id}
                      className={`pt-turn ${selected === row.id ? "selected" : ""}`}
                      onClick={() => change({ trace: row.id })}
                    >
                      <span>{i + 1}</span>
                      <div>
                        <strong>{row.input || row.name}</strong>
                        <p>
                          {row.output.slice(0, 130) ||
                            "未提取到回复，请核对原始输出。"}
                        </p>
                        <small>
                          {localTime(row.startTime, true)}
                          <span>
                            {row.rootsOnly
                              ? "观测记录数统计中"
                              : `${row.observationCount} 条观测记录`}
                          </span>
                        </small>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
              <section className="pt-trace-preview">
                {traceError ? (
                  <Empty title="无法读取Trace">
                    {traceError}
                    <Button onClick={retry}>重新读取</Button>
                  </Empty>
                ) : !ready ? (
                  <div className="pt-loading" role="status">
                    正在读取所选Trace…
                  </div>
                ) : (
                  <>
                    <header>
                      <div>
                        <Badge>
                          {session
                            ? "Trace " +
                              (session.traces.findIndex(
                                (t) => t.id === selected,
                              ) +
                                1) +
                              " / " +
                              session.traces.length
                            : "独立Trace"}
                        </Badge>
                        <Badge tone={trace.errorCount ? "red" : "neutral"}>
                          {trace.errorCount
                            ? trace.errorCount + " 条ERROR"
                            : "未记录 ERROR"}
                        </Badge>
                      </div>
                      <h2>{trace.input || trace.name}</h2>
                      <code>{trace.id}</code>
                      <p>
                        {trace.name}
                        <span>
                          {trace.duration == null
                            ? "耗时未记录"
                            : trace.duration.toFixed(3) + " s"}
                        </span>
                        <span>{trace.observations.length} 条观测记录</span>
                      </p>
                    </header>
                    <div className="pt-preview-body">
                      <h3>用户请求</h3>
                      <p>{trace.input || "未提取到文本，原始输入仍然保留。"}</p>
                      <h3>最终回复 · 摘要</h3>
                      <p>
                        {trace.output ||
                          "没有可提取的最终回复，请核对原始输出与动作。"}
                      </p>
                      {trace.outputSummaryTruncated && (
                        <small>摘要已折叠，进入后可阅读完整原文。</small>
                      )}
                      <details>
                        <summary>观测记录与步骤有什么区别？</summary>
                        <p>
                          一个 Trace 表示一次请求的完整运行，其中的观测记录
                          （Observation）会包含模型调用、Agent、工具执行及中间件等内部环节，
                          并保留父子层级。它们不等于对话轮次或拆解后的业务步骤。
                          进入拆解后，可按步骤阅读，也可展开查看这些原始记录。
                        </p>
                      </details>
                      <details>
                        <summary>来源与查询范围</summary>
                        <p>
                          {trace.source.platform === "内网 Langfuse v4 API"
                            ? "内网 Langfuse 实时只读查询。"
                            : "本地导出，非实时查询。"}
                          {trace.source.origins.map((o) => o.file).join("、")}
                          。保留原始ID、父子关系与输入输出。
                        </p>
                      </details>
                    </div>
                    <footer>
                      <span>其他轮次仍可作为对照。</span>
                      <Button onClick={() => onStart(trace.id, [], "", "")}>
                        <GitBranch size={15} />
                        拆解这条 Trace
                      </Button>
                    </footer>
                  </>
                )}
              </section>
            </div>
          )}
        </>
      ) : (
        <>
          <header className="pt-title">
            <h1>调优定位实操—langfuse</h1>
            <p>
              按时间、用户、Session 或关键词组合筛选，挑一条运行进入定位。
              {source === "live"
                ? "默认显示最近3天有数据的运行。"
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
              <label className="pt-field">
                <span>Session ID</span>
                <input
                  aria-label="Session ID"
                  value={sessionQuery}
                  onChange={(e) => setSessionQuery(e.target.value)}
                  placeholder="精确匹配会话"
                />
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
          </form>
          {hasFilters && (
            <div className="pt-filter-chips" aria-label="当前筛选条件">
              {q && (
                <button onClick={() => change({ q: "", page: "1" })}>
                  关键词：{q}
                  <X size={11} />
                </button>
              )}
              {sessionQuery && (
                <button onClick={() => change({ sid: "", page: "1" })}>
                  Session：{sessionQuery.slice(0, 20)}
                  <X size={11} />
                </button>
              )}
              {user && (
                <button onClick={() => change({ user: "", page: "1" })}>
                  用户：{user}
                  <X size={11} />
                </button>
              )}
              {status === "error" && (
                <button onClick={() => change({ status: "", page: "1" })}>
                  包含ERROR
                  <X size={11} />
                </button>
              )}
              {caseId && (
                <button onClick={() => change({ case: "", page: "1" })}>
                  案例：{caseId.includes("selection") ? "选中状态" : "工具参数"}
                  <X size={11} />
                </button>
              )}
            </div>
          )}
          <div className="pt-list-meta">
            <span>
              {data?.total ?? 0} 组结果
              {windowLabel && <> · 窗口 {windowLabel}（UTC+8）</>}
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
                <span>Trace数</span>
                <span>最近发生</span>
                <span />
              </div>
              {data.items.map((row) => (
                <button
                  className="pt-session-row"
                  key={row.id}
                  onClick={() => openRow(row)}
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
                        {row.errorCount > 0 && (
                          <em className="pt-row-error">
                            {row.errorCount} ERROR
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
                  <span>{row.traceCount} 条</span>
                  <span>{localTime(row.latest, true)}</span>
                  <span>
                    查看{row.sessionId ? "会话" : "运行"}
                    <ArrowRight size={13} />
                  </span>
                </button>
              ))}
            </section>
          ) : (
            <Empty title="没有找到匹配的会话或运行">
              核对ID、关键词或日期范围，或者清除筛选后重试。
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
              ? `检索覆盖内网查询窗口内的Trace；全量范围按扫描上限有界读取${data?.coverage.truncated ? "（本次已达上限，结果可能不全，请缩小时间范围或关键词）" : ""}，不代表内网全库。没有Session的运行独立保留；未记录ERROR不代表业务正常。`
              : "检索覆盖当前导出的Trace与Observation名称、输入输出和状态信息。没有Session的运行独立保留；未记录ERROR不代表业务正常。"}
          </p>
        </>
      )}
    </main>
  );
}
