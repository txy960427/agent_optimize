import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Copy,
  Database,
  Search,
  GitBranch,
  Info,
  RefreshCw,
  RotateCcw,
  X,
} from "lucide-react";
import type { Investigation, Observation } from "../../domain/data";
import {
  localTime,
  request,
  sourceQuery,
  useDataSource,
  useLiveProject,
  useTrace,
  type SessionPage,
  type SessionDetail,
  type TraceSummary,
} from "../../api/realData";
import { apiUrl } from "../../api/base";
import { Badge, Button, Empty, Modal, Notice } from "../../components/ui";
import { observationBreakdown } from "../../domain/display-extract";
import { DataSourceSwitch } from "../../app/DataSourceSwitch";
import { PracticeHistory } from "../work/PracticeDrawer";
import {
  SessionAssistLocate,
  focusSessionTrace,
} from "./SessionAssistLocate";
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
const TRACE_COUNTS = [
  { id: "", label: "全部" },
  { id: "1", label: "1 条" },
  { id: "1+", label: "1 条以上" },
];
/** 排查页 Session ID 双击可选的示例会话（演示/联调用）。 */
const DEMO_SESSION_IDS = [
  "1ed9da86-438e-42a3-b1fd-be41d9efff6e",
  "f4344da8-b0c3-4bd3-81b4-0d6443a0e010",
];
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
// 原始时间线：Langfuse 记录类型 → 中文口径（与埋点构成一致的叫法）。
const OBS_TYPE_LABEL: Record<string, string> = {
  GENERATION: "模型调用",
  TOOL: "工具执行",
  SPAN: "运行片段",
  EVENT: "事件",
  AGENT: "Agent",
  CHAIN: "链节点",
  RETRIEVER: "检索",
  EVALUATOR: "评估",
  EMBEDDING: "向量化",
  GUARDRAIL: "护栏",
};
const obsLabel = (type: string) => OBS_TYPE_LABEL[type] ?? "其他记录";
const obsMs = (o: Observation) => {
  if (!o.startTime || !o.endTime) return null;
  const ms = new Date(o.endTime).getTime() - new Date(o.startTime).getTime();
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
};
const msText = (ms: number | null) =>
  ms == null
    ? "耗时未记录"
    : ms < 1
      ? "<1 ms"
      : ms < 1000
        ? Math.round(ms) + " ms"
        : (ms / 1000).toFixed(2) + " s";
const clockText = (iso: string) =>
  iso
    ? new Date(iso).toLocaleTimeString("zh-CN", {
        timeZone: "Asia/Shanghai",
        hour12: false,
      })
    : "--:--:--";
// 原始结构树：按 parentObservationId 还原 Langfuse 嵌套；父缺失/成环的记录提升为顶层，不丢条。
function obsTree(observations: Observation[]) {
  const ids = new Set(observations.map((o) => o.id));
  const children = new Map<string | null, Observation[]>();
  for (const o of observations) {
    let parent = o.parentObservationId;
    if (parent && !ids.has(parent)) parent = null;
    if (parent) {
      // 沿父链走回自己 => 数据成环，按顶层处理。
      let cursor: string | null = parent;
      const seen = new Set([o.id]);
      while (cursor && ids.has(cursor)) {
        if (seen.has(cursor)) {
          parent = null;
          break;
        }
        seen.add(cursor);
        cursor =
          observations.find((x) => x.id === cursor)?.parentObservationId ??
          null;
      }
    }
    const list = children.get(parent) ?? [];
    list.push(o);
    children.set(parent, list);
  }
  const byTime = (a: Observation, b: Observation) =>
    (a.startTime || "").localeCompare(b.startTime || "");
  for (const list of children.values()) list.sort(byTime);
  const render = (parent: string | null, depth: number): ReactNode[] =>
    (children.get(parent) ?? []).flatMap((o) => [
      <div
        className={`pt-obs-node${o.level === "ERROR" ? " is-error" : ""}`}
        key={o.id}
        style={{ marginLeft: Math.min(depth, 6) * 18 }}
      >
        <span className="pt-obs-dot" aria-hidden />
        <code className="pt-obs-time">{clockText(o.startTime)}</code>
        <span className={`pt-obs-type t-${o.type.toLowerCase()}`}>
          {obsLabel(o.type)}
        </span>
        <strong className="pt-obs-name" title={o.name}>
          {o.name || "未命名记录"}
        </strong>
        {o.level === "ERROR" && <em className="pt-obs-flag">ERROR</em>}
        <span className="pt-obs-dur">{msText(obsMs(o))}</span>
        {o.statusMessage && <p className="pt-obs-status">{o.statusMessage}</p>}
      </div>,
      ...render(o.id, depth + 1),
    ]);
  return render(null, 0);
}
function sessionSpan(traces: TraceSummary[]) {
  const starts = traces
    .map((item) => item.startTime)
    .filter(Boolean)
    .sort();
  const start = starts[0] ?? "";
  const endMs = traces.reduce((latest, item) => {
    if (!item.startTime) return latest;
    const at =
      new Date(item.startTime).getTime() +
      (item.duration == null ? 0 : item.duration * 1000);
    return at > latest ? at : latest;
  }, 0);
  const startMs = start ? new Date(start).getTime() : 0;
  const day = (ms: number) =>
    new Date(ms).toLocaleDateString("en-CA", { timeZone: "Asia/Shanghai" });
  let span = "";
  if (startMs && endMs) {
    const from = day(startMs);
    const to = day(endMs);
    span =
      from === to
        ? "当天"
        : `跨度 ${Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1} 天`;
  }
  const users = [...new Set(traces.map((item) => item.userId).filter(Boolean))];
  const errorTraces = traces.filter((item) => item.errorCount > 0).length;
  return {
    start,
    end: endMs ? new Date(endMs).toISOString() : "",
    count: traces.length,
    span,
    user: users.length === 1 ? users[0]! : users.length > 1 ? `${users.length} 个用户` : "",
    errorTraces,
  };
}
function clockRange(start: string, end: string) {
  const from = localTime(start, true);
  const to = end ? localTime(end, true) : "";
  if (!to || from === to) return from;
  const [fromDay, fromClock] = from.split(" ");
  const [toDay, toClock] = to.split(" ");
  if (fromDay && fromClock && fromDay === toDay && toClock) return `${from}–${toClock}`;
  return `${from} – ${to}`;
}
function shortUser(value: string) {
  return value.length > 12 ? `${value.slice(0, 4)}…${value.slice(-4)}` : value;
}
export function Cases({ params, investigations, onStart, onResume, go }: Props) {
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
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const [copiedTrace, setCopiedTrace] = useState(false);
  useEffect(() => {
    if (!copiedTrace) return;
    const timer = setTimeout(() => setCopiedTrace(false), 2000);
    return () => clearTimeout(timer);
  }, [copiedTrace]);
  const [assistPickId, setAssistPickId] = useState("");
  const [assistPickReason, setAssistPickReason] = useState("");
  const [assistReasonTip, setAssistReasonTip] = useState<{
    text: string;
    left: number;
    top: number;
  } | null>(null);
  useEffect(() => {
    setAssistPickId("");
    setAssistPickReason("");
    setAssistReasonTip(null);
  }, [sessionId]);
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
  useEffect(() => {
    if (!sessionId) {
      setSession(undefined);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError("");
    setSession(undefined);
    request<SessionDetail>(
      "sessions/" + encodeURIComponent(sessionId),
      controller.signal,
    )
      .then((result) => {
        if (!controller.signal.aborted) setSession(result);
      })
      .catch((reason) => {
        if (reason.name !== "AbortError") setError(reason.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [sessionId, attempt, source, project]);
  const selected = session
    ? (session.traces.find((t) => t.id === traceId)?.id ??
      session.traces[0]?.id ??
      "")
    : !sessionId
      ? traceId
      : "";
  const { trace, error: traceError, retry } = useTrace(selected),
    ready = trace?.id === selected && !traceError;
  const sessionRows = session?.traces ?? (trace ? [trace] : []);
  const overview = sessionRows.length ? sessionSpan(sessionRows) : null;
  useEffect(() => {
    if (!trace) return;
    setSession((current) => {
      if (!current) return current;
      const row = current.traces.find((item) => item.id === trace.id);
      if (
        !row ||
        (row.errorCount === trace.errorCount &&
          row.warningCount === trace.warningCount &&
          row.observationCount === trace.observationCount &&
          row.loopCount === trace.loopCount &&
          row.generationCount === trace.generationCount &&
          !row.rootsOnly)
      ) {
        return current;
      }
      return {
        ...current,
        traces: current.traces.map((item) =>
          item.id === trace.id
            ? {
                ...item,
                errorCount: trace.errorCount,
                warningCount: trace.warningCount,
                observationCount: trace.observationCount,
                loopCount: trace.loopCount,
                generationCount: trace.generationCount,
                rootsOnly: false,
              }
            : item,
        ),
      };
    });
  }, [trace]);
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
        <>
          <header className="pt-session-head">
          <nav className="pt-breadcrumb" aria-label="实操路径">
            <Button
              variant="ghost"
              onClick={() => change({ session: "", trace: "" })}
            >
              <ArrowLeft size={14} />
              返回列表
            </Button>
            <span>/</span>
            {sessionId ? (
              <span className="pt-session-id">
                Session <code>{sessionId}</code>
                <button
                  type="button"
                  aria-label="复制会话ID"
                  title="复制完整会话ID"
                  onClick={() => {
                    navigator.clipboard
                      ?.writeText(sessionId)
                      .then(() => setCopied(true))
                      .catch(() => setCopied(false));
                  }}
                >
                  <Copy size={12} />
                </button>
                {copied && (
                  <span role="status" className="pt-copy-tip">
                    已复制
                  </span>
                )}
              </span>
            ) : (
              <span>未关联Session的运行</span>
            )}
            <div className="pt-title-tools">
              <DataSourceSwitch />
              <PracticeHistory
                initialOpen={params.get("view") === "saved"}
                investigations={investigations}
                onResume={onResume}
              />
            </div>
          </nav>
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
                </header>
                {overview && (
                  <p className="pt-rail-line">
                    <span className="pt-rail-facts">
                      {overview.start && (
                        <span>{clockRange(overview.start, overview.end)}</span>
                      )}
                      {overview.span && (
                        <span>
                          {overview.span === "当天"
                            ? "当天"
                            : overview.span.replace(/^跨度\s*/, "")}
                        </span>
                      )}
                      <span>{overview.count} 条</span>
                      {overview.errorTraces > 0 && (
                        <span>{overview.errorTraces} 条含异常</span>
                      )}
                      {overview.user && (
                        <span className="pt-fact-user" title={overview.user}>
                          {overview.user.endsWith("个用户")
                            ? overview.user
                            : `用户 ${shortUser(overview.user)}`}
                        </span>
                      )}
                    </span>
                  </p>
                )}
                {sessionId && (
                  <SessionAssistLocate
                    sessionId={sessionId}
                    traces={sessionRows}
                    onRecommendTrace={({ traceId, reason }) => {
                      setAssistPickId(traceId);
                      setAssistPickReason(reason);
                      change({ trace: traceId });
                      requestAnimationFrame(() => focusSessionTrace(traceId));
                    }}
                  />
                )}
                <div className="pt-turns-scroll">
                  {(session?.traces ?? (trace ? [trace] : [])).map((row, i) => (
                    <div
                      key={row.id}
                      role="button"
                      tabIndex={0}
                      data-trace-id={row.id}
                      className={`pt-turn ${selected === row.id ? "selected" : ""} ${assistPickId === row.id ? "is-assist-pick" : ""}`}
                      onClick={() => change({ trace: row.id })}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          change({ trace: row.id });
                        }
                      }}
                    >
                      <span>{i + 1}</span>
                      <div>
                        <strong>{row.input || row.name}</strong>
                        {assistPickId === row.id && (
                          <em className="pt-assist-pick-tag" title="LLM 推荐优先拆解这条 Trace">
                            LLM推荐
                          </em>
                        )}
                        {(selected === row.id && trace
                          ? trace.errorCount
                          : row.errorCount) > 0 && (
                          <em
                            className="pt-turn-error"
                            title={`${selected === row.id && trace ? trace.errorCount : row.errorCount} 个ERROR埋点`}
                          >
                            <AlertTriangle size={11} />
                            异常
                          </em>
                        )}
                        <p>
                          {/* 摘要先压平 markdown 换行/星号再截断，保证行高稳定，5条定高不失真。 */}
                          {row.output
                            .replace(/[#*`>\-]+/g, " ")
                            .replace(/\s+/g, " ")
                            .trim()
                            .slice(0, 130) ||
                            "未提取到回复，请核对原始输出。"}
                        </p>
                        <div className="pt-turn-meta">
                          <small>
                            {localTime(row.startTime, true)}
                            <span>
                              {selected === row.id && trace
                                ? `${trace.observations.length} 个埋点`
                                : row.rootsOnly
                                  ? "埋点数统计中"
                                  : `${row.observationCount} 个埋点`}
                            </span>
                          </small>
                          {assistPickId === row.id && (
                            <button
                              type="button"
                              className="pt-assist-reason-link"
                              aria-describedby={
                                assistReasonTip ? "pt-assist-reason-tip" : undefined
                              }
                              onClick={(event) => event.stopPropagation()}
                              onMouseEnter={(event) => {
                                const rect = event.currentTarget.getBoundingClientRect();
                                setAssistReasonTip({
                                  text:
                                    assistPickReason || "模型未给出单独理由。",
                                  left: rect.right,
                                  top: rect.top,
                                });
                              }}
                              onMouseLeave={() => setAssistReasonTip(null)}
                              onFocus={(event) => {
                                const rect = event.currentTarget.getBoundingClientRect();
                                setAssistReasonTip({
                                  text:
                                    assistPickReason || "模型未给出单独理由。",
                                  left: rect.right,
                                  top: rect.top,
                                });
                              }}
                              onBlur={() => setAssistReasonTip(null)}
                            >
                              查看模型理由
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                {assistReasonTip && (
                  <div
                    id="pt-assist-reason-tip"
                    role="tooltip"
                    className="pt-assist-reason-float"
                    style={{
                      left: assistReasonTip.left,
                      top: assistReasonTip.top,
                    }}
                  >
                    {assistReasonTip.text}
                  </div>
                )}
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
                      {/* 头部只回答「这是哪一条、健不健康、规模多大」。
                          请求原文只在正文出现一次，不在这里再当标题重复。 */}
                      <div className="pt-preview-head">
                        <h2>
                          {session
                            ? "Trace " +
                              (session.traces.findIndex(
                                (t) => t.id === selected,
                              ) +
                                1) +
                              " / " +
                              session.traces.length
                            : "独立 Trace"}
                        </h2>
                        <Badge tone={trace.errorCount ? "red" : "neutral"}>
                          {trace.errorCount
                            ? trace.errorCount + " 个埋点异常"
                            : "未记录 ERROR"}
                        </Badge>
                      </div>
                      <div className="pt-trace-facts">
                        <span className="pt-fact-id">
                          <code title={trace.id}>{trace.id.slice(0, 12)}…</code>
                          <button
                            type="button"
                            aria-label="复制Trace ID"
                            title="复制完整Trace ID"
                            onClick={() => {
                              navigator.clipboard
                                ?.writeText(trace.id)
                                .then(() => setCopiedTrace(true))
                                .catch(() => setCopiedTrace(false));
                            }}
                          >
                            <Copy size={11} />
                          </button>
                          {copiedTrace && (
                            <span role="status" className="pt-copy-tip">
                              已复制
                            </span>
                          )}
                        </span>
                        <span>{localTime(trace.startTime, true)}</span>
                        <span>
                          耗时{" "}
                          {trace.duration == null
                            ? "未记录"
                            : trace.duration.toFixed(3) + " s"}
                        </span>
                        <span>{trace.observations.length} 个埋点</span>
                        <span>模型调用 {trace.generationCount} 次</span>
                        {trace.userId && trace.userId !== overview?.user && (
                          <span className="pt-fact-user" title={trace.userId}>
                            用户 {trace.userId}
                          </span>
                        )}
                      </div>
                    </header>
                    <div className="pt-preview-body">
                      <h3>用户请求</h3>
                      <p>{trace.input || "未提取到文本，原始输入仍然保留。"}</p>
                      <h3 className="pt-reply-heading">最终回复 · 摘要</h3>
                      <p>
                        {trace.output ||
                          "没有可提取的最终回复，请核对原始输出与动作。"}
                      </p>
                      {trace.outputSummaryTruncated && (
                        <small>摘要已折叠，进入后可阅读完整原文。</small>
                      )}
                      <div className="pt-raw-entry">
                        <Modal
                          title="原始数据速览"
                          description="基础信息、埋点构成、ERROR 明细与原始 Langfuse 结构时间线；判断是否需要下钻时查看。"
                          trigger={
                            <Button variant="secondary">
                              <Database size={13} />
                              原始数据速览
                            </Button>
                          }
                        >
                          <div className="pt-raw-dialog">
                            {/* ① 基础信息 */}
                            <section className="pt-raw-section">
                              <h4>基础信息</h4>
                              <dl className="pt-raw-meta">
                                <div className="wide">
                                  <dt>Trace ID</dt>
                                  <dd>
                                    <code>{trace.id}</code>
                                  </dd>
                                </div>
                                <div className="wide">
                                  <dt>Session</dt>
                                  <dd>
                                    <code>{trace.sessionId || "未记录"}</code>
                                  </dd>
                                </div>
                                <div>
                                  <dt>用户 ID</dt>
                                  <dd>
                                    <code>{trace.userId || "未记录"}</code>
                                  </dd>
                                </div>
                                <div>
                                  <dt>开始时间</dt>
                                  <dd>{localTime(trace.startTime, true)}</dd>
                                </div>
                                <div>
                                  <dt>耗时</dt>
                                  <dd>
                                    {trace.duration == null
                                      ? "未记录"
                                      : trace.duration.toFixed(3) + " s"}
                                  </dd>
                                </div>
                                <div>
                                  <dt>模型调用</dt>
                                  <dd>{trace.generationCount} 次</dd>
                                </div>
                                <div>
                                  <dt>埋点数</dt>
                                  <dd>{trace.observations.length} 个</dd>
                                </div>
                                <div>
                                  <dt>运行名称</dt>
                                  <dd>{trace.name || "未记录"}</dd>
                                </div>
                              </dl>
                            </section>
                            {/* ② 埋点构成（从预览正文移入） */}
                            <section className="pt-raw-section">
                              <h4>埋点构成 · {trace.observations.length} 个</h4>
                              <p className="pt-raw-note">
                                每个埋点是运行内部一个环节的原始记录，不等于对话轮次或步骤。
                              </p>
                              <div className="pt-obs-breakdown">
                                {(() => {
                                  const rows = observationBreakdown(
                                    trace.observations,
                                  );
                                  const max = Math.max(
                                    ...rows.map((r) => r.count),
                                    1,
                                  );
                                  return rows.map((row) => (
                                    <div className="pt-obs-row" key={row.key}>
                                      <span className="pt-obs-label">
                                        {row.label}
                                      </span>
                                      <span className="pt-obs-bar">
                                        <i
                                          style={{
                                            width:
                                              Math.max(
                                                (row.count / max) * 100,
                                                4,
                                              ) + "%",
                                          }}
                                        />
                                      </span>
                                      <span className="pt-obs-count">
                                        {row.count}
                                      </span>
                                      <span className="pt-obs-hint">
                                        {row.hint}
                                      </span>
                                    </div>
                                  ));
                                })()}
                              </div>
                            </section>
                            {/* ③ ERROR 明细 */}
                            <section className="pt-raw-section">
                              <h4>
                                ERROR 明细
                                {trace.errorCount > 0 && (
                                  <em className="pt-raw-count">
                                    {trace.errorCount}
                                  </em>
                                )}
                              </h4>
                              {trace.observations.some(
                                (o) => o.level === "ERROR",
                              ) ? (
                                <div className="pt-raw-errors">
                                  {trace.observations
                                    .filter((o) => o.level === "ERROR")
                                    .map((o) => (
                                      <p key={o.id}>
                                        <Badge tone="red">
                                          {obsLabel(o.type)}
                                        </Badge>
                                        <strong>{o.name}</strong>
                                        <span className="pt-raw-error-time">
                                          {clockText(o.startTime)}
                                        </span>
                                        <span>
                                          {o.statusMessage ||
                                            "未记录错误信息，下载原始JSON查看。"}
                                        </span>
                                      </p>
                                    ))}
                                </div>
                              ) : (
                                <p className="pt-raw-clean">
                                  未记录 ERROR。业务结果是否符合预期仍需人工核对。
                                </p>
                              )}
                            </section>
                            {/* ④ 原始 Langfuse 结构时间线：按父子嵌套 + 时间排序 */}
                            <section className="pt-raw-section">
                              <h4>原始 Langfuse 结构时间线</h4>
                              <p className="pt-raw-note">
                                按 Langfuse
                                原始父子关系缩进，同层按开始时间排列；时间为
                                UTC+8。
                              </p>
                              <div className="pt-obs-timeline">
                                {obsTree(trace.observations)}
                              </div>
                            </section>
                            <footer className="pt-raw-foot">
                              <span>原始 JSON 含全部埋点输入输出，可离线核对。</span>
                              <a
                                href={apiUrl(
                                  "/api/local-data/traces/" +
                                  encodeURIComponent(trace.id) +
                                  "/raw?" +
                                  sourceQuery(),
                                )}
                                download={"trace-" + trace.id + ".json"}
                              >
                                <Database size={13} />
                                下载原始 JSON
                              </a>
                            </footer>
                          </div>
                        </Modal>
                        <span>基础信息 · 埋点构成 · ERROR 明细 · 结构时间线</span>
                      </div>
                    </div>
                    <footer>
                      {/* 页脚紧跟正文。回复很长时正文自己滚动，拆解按钮不用翻到正文末尾。 */}
                      <span
                        className="pt-preview-source"
                        title={
                          trace.source.origins.map((o) => o.file).join("、") ||
                          trace.source.platform
                        }
                      >
                        {trace.source.platform === "内网 Langfuse v4 API"
                          ? "来源：内网 Langfuse 实时只读"
                          : "来源：本地离线导出"}
                      </span>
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
            <div className="pt-title-row">
              <h1>挑选一条运行，开始定位</h1>
              <div className="pt-title-tools">
                <DataSourceSwitch />
                <PracticeHistory
                  initialOpen={params.get("view") === "saved"}
                  investigations={investigations}
                  onResume={onResume}
                />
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
