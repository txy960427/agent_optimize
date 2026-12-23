// 会话案例详情视图：面包屑、会话概览、AI辅助定位接线、运行列表、Trace 预览与拆解入口。
// 自 SessionCases.tsx 原样搬出（等级 4 · 只移动不改写）：JSX 与状态/效应逐字随迁，
// error/loading/attempt 与列表分支互斥运行，各持一份行为等价；change/onStart 由列表主件传入。

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Copy,
  GitBranch,
} from "lucide-react";
import {
  localTime,
  request,
  useDataSource,
  useLiveProject,
  useTrace,
  type SessionDetail,
} from "../../api/realData";
import { Badge, Button, Empty, Notice } from "../../components/ui";
import { DataSourceSwitch } from "../../app/DataSourceSwitch";
import { copyText } from "../../lib/copyText";
import {
  SessionAssistLocate,
  focusSessionTrace,
} from "./SessionAssistLocate";
import {
  LocateEvidenceModal,
  type LocateEvidenceDetail,
} from "./LocateEvidenceModal";
import { TraceRawDataModal } from "./TraceRawDataModal";
import { clockRange, sessionSpan, shortUser } from "./session-cases-format";

type DetailProps = {
  sessionId: string;
  traceId: string;
  change: (patch: Record<string, string>) => void;
  onStart: (
    id: string,
    contrast: string[],
    symptom: string,
    expected: string,
  ) => void;
};

export function SessionCasesDetail({ sessionId, traceId, change, onStart }: DetailProps) {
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
  const [assistIssueLive, setAssistIssueLive] = useState("");
  const [assistEvidence, setAssistEvidence] = useState<LocateEvidenceDetail | null>(
    null,
  );
  const [assistEvidenceOpen, setAssistEvidenceOpen] = useState(false);
  const [assistSwitching, setAssistSwitching] = useState(false);
  const assistSwitchRef = useRef<((index: number) => Promise<void>) | null>(null);
  useEffect(() => {
    setAssistPickId("");
    setAssistIssueLive("");
    setAssistEvidence(null);
    setAssistEvidenceOpen(false);
    setAssistSwitching(false);
    assistSwitchRef.current = null;
  }, [sessionId]);
  const [session, setSession] = useState<SessionDetail>(),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [attempt, setAttempt] = useState(0);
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
    ? (session.traces.find((t) => t.id === traceId || (t.memberIds ?? []).includes(traceId))?.id ??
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
  return (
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
                    void copyText(sessionId).then((ok) => setCopied(ok));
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
                    onIssueChange={setAssistIssueLive}
                    onRecommendTrace={({
                      traceId,
                      evidence,
                      switchCandidate,
                    }) => {
                      setAssistPickId(traceId);
                      if (evidence) setAssistEvidence(evidence);
                      assistSwitchRef.current = switchCandidate ?? null;
                      setAssistSwitching(false);
                      change({ trace: traceId });
                      requestAnimationFrame(() => focusSessionTrace(traceId));
                    }}
                  />
                )}
                <div className="pt-turns-scroll">
                  {sessionRows.map((row, i) => (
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
                          <em className="pt-assist-pick-tag" title="AI辅助定位推荐优先拆解这条 Trace">
                            AI推荐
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
                          {assistPickId === row.id && assistEvidence && (
                            <button
                              type="button"
                              className="pt-assist-evidence-link"
                              onClick={(event) => {
                                event.stopPropagation();
                                setAssistEvidenceOpen(true);
                              }}
                            >
                              查看AI定位证据
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <LocateEvidenceModal
                  open={assistEvidenceOpen}
                  onOpenChange={setAssistEvidenceOpen}
                  detail={assistEvidence}
                  issueBrief={assistIssueLive}
                  switching={assistSwitching}
                  onSwitchCandidate={(index) => {
                    const run = assistSwitchRef.current;
                    if (!run) return;
                    setAssistSwitching(true);
                    void run(index).finally(() => setAssistSwitching(false));
                  }}
                />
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
                              void copyText(trace.id).then((ok) => setCopiedTrace(ok));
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
                      <h3 className="pt-reply-heading">最终回复</h3>
                      <p>
                        {trace.output ||
                          "没有可提取的最终回复，请核对原始输出与动作。"}
                      </p>
                      <TraceRawDataModal trace={trace} />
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
  );
}
