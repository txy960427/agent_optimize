// 会话案例页展示辅助函数族：筛选标签表、时间/耗时格式化、原始结构树、会话概览。
// 自 SessionCases.tsx 原样搬出（等级 4 · 只移动不改写），仅补 export 前缀。

import type { ReactNode } from "react";
import type { Observation } from "../../domain/data";
import { localTime, type TraceSummary } from "../../api/realData";

export const TRACE_COUNTS = [
  { id: "", label: "全部" },
  { id: "1", label: "1 条" },
  { id: "1+", label: "1 条以上" },
];
/** 排查页 Session ID 双击可选的示例会话（演示/联调用）。 */
export const DEMO_SESSION_IDS = [
  "01a2a075-8c44-7215-a117-8e5a62284c24",
  "01a29d30-7b8d-77c0-afb5-00e2d6853741",
];
// 时间预设：默认最近3天（锚定最新有数据的一天）；自定义走 from/to 日期。
export const TIME_PRESETS = [
  { id: "3", label: "最近3天" },
  { id: "7", label: "近7天" },
  { id: "30", label: "近30天" },
  { id: "90", label: "近90天" },
  { id: "custom", label: "自定义" },
];
export const dayText = (iso: string) =>
  iso
    ? new Date(new Date(iso).getTime() + 8 * 3600000)
        .toISOString()
        .slice(5, 10)
        .replace("-", "/")
    : "";
// 原始时间线：Langfuse 记录类型 → 中文口径（与埋点构成一致的叫法）。
export const OBS_TYPE_LABEL: Record<string, string> = {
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
export const obsLabel = (type: string) => OBS_TYPE_LABEL[type] ?? "其他记录";
export const obsMs = (o: Observation) => {
  if (!o.startTime || !o.endTime) return null;
  const ms = new Date(o.endTime).getTime() - new Date(o.startTime).getTime();
  return Number.isFinite(ms) && ms >= 0 ? ms : null;
};
export const msText = (ms: number | null) =>
  ms == null
    ? "耗时未记录"
    : ms < 1
      ? "<1 ms"
      : ms < 1000
        ? Math.round(ms) + " ms"
        : (ms / 1000).toFixed(2) + " s";
export const clockText = (iso: string) =>
  iso
    ? new Date(iso).toLocaleTimeString("zh-CN", {
        timeZone: "Asia/Shanghai",
        hour12: false,
      })
    : "--:--:--";
// 原始结构树：按 parentObservationId 还原 Langfuse 嵌套；父缺失/成环的记录提升为顶层，不丢条。
export function obsTree(observations: Observation[]) {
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
export function sessionSpan(traces: TraceSummary[]) {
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
export function clockRange(start: string, end: string) {
  const from = localTime(start, true);
  const to = end ? localTime(end, true) : "";
  if (!to || from === to) return from;
  const [fromDay, fromClock] = from.split(" ");
  const [toDay, toClock] = to.split(" ");
  if (fromDay && fromClock && fromDay === toDay && toClock) return `${from}–${toClock}`;
  return `${from} – ${to}`;
}
export function shortUser(value: string) {
  return value.length > 12 ? `${value.slice(0, 4)}…${value.slice(-4)}` : value;
}
