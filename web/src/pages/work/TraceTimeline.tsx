import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Copy } from "lucide-react";
import type {
  Investigation,
  PracticeState,
  StepCheck,
  TimelineState,
} from "../../domain/data";
import type { RealTrace } from "../../api/realData";
import type {
  WorkspacePosition,
  WorkspaceSegment,
} from "../../../../shared/trace-workspace.mjs";
import { callName, toolCalls } from "../../../../shared/trace-workspace.mjs";
import { workspaceFor } from "../../domain/workspace";
import {
  associatedModels,
  emptyCheck,
  practiceState,
  resetDecisions,
} from "../../domain/practice";
import { localTime, recordText } from "../../api/realData";
import { Button, Notice, Segments, VerdictOptions } from "../../components/ui";
import { ScopeLink, TraceStepDetails } from "./TraceStepDetails";
import {
  TraceWorkspaceDrawer,
  type WorkspaceDrawer,
} from "./TraceWorkspaceDrawer";
import type { Reference } from "./RecordReader";
import { DataSourceSwitch } from "../../app/DataSourceSwitch";
import { PracticeHistory } from "./PracticeDrawer";
import "../../styles/trace-timeline.css";

type Props = {
  trace: RealTrace;
  inv: Investigation;
  update: (patch: Partial<Investigation>) => void;
  go: (path: string) => void;
  notify: (text: string) => void;
  saved: "saved" | "saving" | "error";
  investigations: Investigation[];
};
export function TraceTimeline({
  trace,
  inv,
  update,
  go,
  notify,
  saved,
  investigations,
}: Props) {
  const data = useMemo(
    () => workspaceFor(trace, inv),
    [trace, inv.mappingOverrides, inv.manualLoops],
  );
  const practice = practiceState(inv),
    timeline = practice.timeline ?? {};
  const selected =
    timeline.selected && data.positions.has(timeline.selected)
      ? timeline.selected
      : inv.location?.key && data.positions.has(inv.location.key)
        ? inv.location.key
        : (data.mainSteps[inv.loop - 1]?.key ?? data.mainOrder[0]);
  const item = data.positions.get(selected);
  const path = (timeline.scopePath ?? []).filter((entry) =>
    data.segmentById.has(entry.id),
  );
  const scope = data.segmentById.get(path.at(-1)?.id ?? "");
  const checking =
    timeline.checking ??
    (inv.stage === 1 && !practice.timeline ? selected : undefined);
  const checkingItem = checking ? data.positions.get(checking) : undefined;
  const [error, setError] = useState(""),
    [copied, setCopied] = useState(false),
    [drawer, setDrawer] = useState<WorkspaceDrawer | null>(null),
    [search, setSearch] = useState<{
      ids: string[];
      keys: string[];
      fields: Record<string, string>;
    } | null>(null);
  const listRef = useRef<HTMLDivElement>(null),
    detailRef = useRef<HTMLElement>(null),
    scrolls = useRef(new Map<string, number>());
  const scopeId = path.map((entry) => entry.id).join("/") || "trace";
  useLayoutEffect(() => {
    if (listRef.current)
      listRef.current.scrollTop = scrolls.current.get(scopeId) ?? 0;
  }, [scopeId]);
  const stale =
    !!inv.sourceFingerprint &&
    inv.sourceFingerprint !== trace.source.fingerprint;
  const label = (position?: WorkspacePosition) =>
    position
      ? `${data.segments.length > 1 && position.segment ? position.segment.name + " / " : ""}${position.title}`
      : "未选位置";
  function patch(
    extra: Partial<PracticeState>,
    fields: Partial<Investigation> = {},
  ) {
    update({ ...fields, practice: { ...practice, ...extra } });
    setError("");
  }
  function nav(
    changes: Partial<TimelineState>,
    fields: Partial<Investigation> = {},
  ) {
    if (listRef.current)
      scrolls.current.set(scopeId, listRef.current.scrollTop);
    patch({ timeline: { ...timeline, ...changes } }, fields);
  }
  function checkFor(key: string) {
    const position = data.positions.get(key),
      legacy = position
        ? data.mainSteps.findIndex((step) => step.key === key) + 1
        : 0;
    return (
      practice.stepChecks[key] ??
      (legacy ? practice.stepChecks[legacy] : undefined) ??
      emptyCheck()
    );
  }
  const check = checking ? checkFor(checking) : emptyCheck();
  function writeCheck(change: Partial<StepCheck>) {
    if (checking)
      patch({
        stepChecks: {
          ...practice.stepChecks,
          [checking]: { ...check, ...change },
        },
      });
  }
  function canonical(
    group: WorkspaceSegment | undefined,
    seen = new Set<string>(),
  ): NonNullable<TimelineState["scopePath"]> {
    if (
      !group ||
      seen.has(group.id) ||
      data.roots.some((root) => root.id === group.id)
    )
      return [];
    seen.add(group.id);
    const caller = data.positions.get(group.parentKey ?? "");
    return [
      ...canonical(caller?.segment, seen),
      {
        id: group.id,
        callerKey: caller?.key ?? null,
        returnSelected: caller?.key ?? "input",
      },
    ];
  }
  function pick(key: string, restorePath?: TimelineState["scopePath"]) {
    const next = data.positions.get(key);
    if (!next) return;
    const nextPath =
      restorePath ??
      (next.kind === "boundary"
        ? []
        : scope?.id === next.segment.id ||
            (!scope && data.roots.some((root) => root.id === next.segment.id))
          ? path
          : canonical(next.segment));
    nav({ selected: key, scopePath: nextPath });
    if (matchMedia("(max-width:760px)").matches)
      requestAnimationFrame(() =>
        detailRef.current?.scrollIntoView({
          block: "start",
          behavior: "instant",
        }),
      );
  }
  function enter(id: string, callerKey: string) {
    const group = data.segmentById.get(id);
    if (!group) return;
    const old = path.findIndex((entry) => entry.id === id),
      nextPath =
        old >= 0
          ? path.slice(0, old + 1)
          : [
              ...path,
              { id, callerKey: callerKey || null, returnSelected: selected },
            ];
    nav({ scopePath: nextPath, selected: group.steps[0]?.key ?? "" });
  }
  function back() {
    const entry = path.at(-1);
    if (entry)
      nav({
        scopePath: path.slice(0, -1),
        selected: entry.callerKey ?? entry.returnSelected,
      });
  }
  function start(key = selected) {
    setModelChoice("");
    nav(
      { checking: key, selected: key, checkingScope: path },
      {
        stage: 1,
        sourceVersion: trace.source.version,
        sourceFingerprint: trace.source.fingerprint,
      },
    );
    requestAnimationFrame(() =>
      detailRef.current
        ?.querySelector(".tw-check")
        ?.scrollIntoView({ block: "nearest" }),
    );
  }
  function move(delta: number) {
    const order = scope ? scope.steps.map((step) => step.key) : data.mainOrder;
    pick(
      order[
        Math.max(0, Math.min(order.length - 1, order.indexOf(selected) + delta))
      ],
    );
  }
  function refer(ref: Reference) {
    if (!(inv.references ?? []).some((old) => old.path === ref.path))
      update({ references: [...(inv.references ?? []), ref] });
    notify("已添加原文引用");
  }
  const record = (id: string) =>
    setDrawer({ kind: "records", ids: [id], title: "实际记录" });
  function names(position: WorkspacePosition) {
    return (
      position.rawName ||
      position.executions.map((e) => e.name).join("、") ||
      position.models
        .flatMap((model) => toolCalls(model.output).map(callName))
        .map((name) => "请求 " + name)
        .join("、") ||
      (position.models.length ? "模型调用" : "未记录动作名称")
    );
  }
  function stepCode(position: WorkspacePosition) {
    const text = names(position);
    if (
      !text ||
      text === position.title ||
      text === "未记录动作名称" ||
      text === "模型调用"
    )
      return "";
    return text;
  }
  function skillLabel(position: WorkspacePosition) {
    const followed =
      "followsSkill" in position.source && position.source.followsSkill
        ? String(position.source.followsSkill)
        : "";
    const ids = [
      ...new Set(
        [followed, ...position.skillReads.map((skill) => skill.skillId)].filter(
          Boolean,
        ),
      ),
    ];
    return ids.join("、");
  }
  function clipLine(text: string, limit = 42, empty = "未提取到文本") {
    const flat = text.replace(/\s+/g, " ").trim();
    if (!flat) return empty;
    return flat.length > limit ? flat.slice(0, limit) + "…" : flat;
  }
  const alertIds = new Set(
    trace.observations
      .filter((item) => item.level === "ERROR" || item.level === "WARNING")
      .map((item) => item.id),
  );
  function isAlert(key: string) {
    const position = data.positions.get(key);
    return Boolean(position?.ids.some((id) => alertIds.has(id)));
  }
  function badge(key: string) {
    const value = checkFor(key).verdict;
    return (
      <>
        {key === checking ? (
          <span className="tw-tag tw-amber">核对中</span>
        ) : value === "yes" ? (
          <span className="tw-tag">已核对</span>
        ) : value === "no" ? (
          <span className="tw-tag tw-amber">偏差记录</span>
        ) : null}
      </>
    );
  }
  function segment(group: WorkspaceSegment, heading = true) {
    let previousSkill = "";
    let previousCode = "";
    return (
      <div className="tw-group" key={group.id}>
        {heading && (
          <div className="tw-group-title">
            <span className="tw-tag">
              {group.kind === "agent" ? "Agent" : "Workflow"}
            </span>
            {group.name}
          </div>
        )}
        {group.steps.map((position) => {
          const skill = skillLabel(position);
          const showSkill = Boolean(skill) && skill !== previousSkill;
          if (skill) previousSkill = skill;
          const code = stepCode(position);
          const showCode = Boolean(code) && code !== previousCode;
          if (code) previousCode = code;
          return (
          <div className="tw-row" key={position.key}>
            <button
              className={
                "tw-step " +
                (selected === position.key ? "selected " : "") +
                (search?.keys.includes(position.key) ? "matched " : "") +
                (isAlert(position.key) ? "is-alert" : "")
              }
              onClick={() => pick(position.key)}
              aria-pressed={selected === position.key}
            >
              <span className="tw-step-main">
                <strong>{position.title}</strong>
                {showSkill && (
                  <span
                    className="tw-skill"
                    title="按此前读取记录推导，需在右侧核对实际输入"
                  >
                    Skill · {skill}
                  </span>
                )}
                {showCode && <code title={code}>{code}</code>}
              </span>
              <span className="tw-step-end">
                {isAlert(position.key) && (
                  <span className="tw-tag tw-alert">异常</span>
                )}
                {badge(position.key)}
                {"parallel" in position.source && position.source.parallel && (
                  <span className="tw-tag">并行</span>
                )}
                <small>{seconds(position)}</small>
              </span>
            </button>
            {position.children.map((child) => (
              <ScopeLink
                key={child.id}
                group={child}
                caller={position.key}
                onEnter={enter}
              />
            ))}
          </div>
          );
        })}
        {group.children.map((child) => (
          <ScopeLink key={child.id} group={child} caller="" onEnter={enter} />
        ))}
        {group.handoffTo && (
          <p className="tw-row-meta">交接线索 → {group.handoffTo}</p>
        )}
      </div>
    );
  }
  function find() {
    const query = inv.keyword.trim().toLowerCase();
    if (!query) {
      setError("先输入关键词。");
      return;
    }
    const fields: Record<string, string> = {},
      ids = trace.observations
        .filter((observation) => {
          const values =
            timeline.searchScope === "full"
              ? {
                  名称: observation.name,
                  输入: recordText(observation.input),
                  输出: recordText(observation.output),
                  状态: observation.statusMessage,
                }
              : {
                  记录名称: observation.name,
                  调用名称: [...data.positions.values()]
                    .flatMap((position) =>
                      (position.executions ?? [])
                        .filter((e) => e.recordId === observation.id)
                        .map((e) => e.name),
                    )
                    .concat(
                      observation.type === "GENERATION"
                        ? toolCalls(observation.output).map(callName)
                        : [],
                    )
                    .join(" "),
                };
          const hits = Object.entries(values)
            .filter(([, value]) =>
              String(value ?? "")
                .toLowerCase()
                .includes(query),
            )
            .map(([name]) => name);
          if (hits.length) fields[observation.id] = hits.join("、");
          return hits.length;
        })
        .map((observation) => observation.id);
    setSearch({
      ids,
      fields,
      keys: [...data.positions.values()]
        .filter((position) => position.ids.some((id) => ids.includes(id)))
        .map((position) => position.key),
    });
  }
  const location = checkingItem
    ? {
        key: checkingItem.key,
        label: label(checkingItem),
        entry: "D1" as const,
      }
    : undefined;
  const modelOptions = location
    ? associatedModels(trace, {
        ...inv,
        loop: checkingItem!.index || 1,
        location,
      })
    : [];
  const [modelChoice, setModelChoice] = useState("");
  const chosen =
    modelOptions.length === 1
      ? modelOptions[0].model
      : modelOptions.find((option) => option.model.id === modelChoice)?.model;
  function confirm() {
    if (!checkingItem) return;
    if (check.verdict === "yes") {
      const order = scope
          ? scope.steps.map((step) => step.key)
          : data.mainOrder,
        next = order[order.indexOf(checkingItem.key) + 1];
      if (next) nav({ selected: next, checking: next, checkingScope: path });
      else notify("已核对到本运行段末尾，可返回相关位置继续。");
      return;
    }
    if (check.verdict === "unknown") {
      if (!check.missing.trim()) {
        setError("说明还缺少哪些信息。");
        return;
      }
      update({ pending: check.missing });
      notify("已保存信息缺口");
      return;
    }
    if (
      check.verdict !== "no" ||
      !check.expected.trim() ||
      !check.note.trim()
    ) {
      setError("请补充预期结果和实际偏差。");
      return;
    }
    if (modelOptions.length && !chosen) {
      setError("选择后续要核对的模型调用。");
      return;
    }
    const entry = chosen ? "D1" : "H4";
    update({
      ...resetDecisions(inv, "确认" + label(checkingItem)),
      stage: entry === "H4" ? 3 : 2,
      loop: checkingItem.index || 1,
      phase:
        checkingItem.kind === "boundary"
          ? checkingItem.key === "input"
            ? 1
            : 6
          : 3,
      location: { key: checkingItem.key, label: label(checkingItem), entry },
      modelObservationId: chosen?.id,
      observationId: chosen?.id ?? checkingItem.ids[0],
      expected: check.expected,
      symptom: check.note,
      mappingConfirmed: true,
      reviewRequired: false,
      sourceVersion: trace.source.version,
      sourceFingerprint: trace.source.fingerprint,
      practice: {
        ...practice,
        rootSubmitted: entry === "H4",
        drafts: {},
        draftNotes: {},
        criteriaDraft: undefined,
        criteriaNotes: undefined,
      },
    });
  }
  function resetSource() {
    update({
      ...resetDecisions(inv, "来源记录已改变，重新核对"),
      stage: 0,
      location: undefined,
      modelObservationId: undefined,
      observationId: undefined,
      reviewRequired: false,
      sourceVersion: trace.source.version,
      sourceFingerprint: trace.source.fingerprint,
      practice: { pane: "inspect", scope: "all", stepChecks: {} },
    });
  }
  const method = inv.method;
  const methodNote =
    method === "status"
      ? alertIds.size
        ? `已标出 ${alertIds.size} 个异常步骤。输入已经异常，就回查上游。`
        : "无异常记录。不符预期时改用关键词或从头对比。"
      : "预期内就继续；输入异常回查上游，否则标候选。";
  const sessionQuery =
    "/cases?" +
    new URLSearchParams(
      trace.sessionId
        ? { session: trace.sessionId, trace: trace.id }
        : { trace: trace.id },
    );
  return (
    <main id="main" tabIndex={-1} className="pt-work tw">
      <header className="tw-head">
        {/* 与会话详情同一条来路：返回列表 / 返回会话详情 / 当前页。
            请求原文不在这里再写一遍，右上角只留数据源和历史。 */}
        <nav className="pt-breadcrumb" aria-label="实操路径">
          <Button variant="ghost" onClick={() => go("/cases")}>
            <ArrowLeft size={14} />
            返回列表
          </Button>
          <span>/</span>
          <Button variant="ghost" onClick={() => go(sessionQuery)}>
            返回会话详情
          </Button>
          <span>/</span>
          <strong>运行拆解与定位</strong>
          <div className="pt-title-tools">
            {saved !== "saved" && (
              <span className="pt-save-state" role="status">
                {saved === "error" ? "保存失败" : "保存中…"}
              </span>
            )}
            {(inv.location || inv.modelObservationId) && (
              <button
                type="button"
                className="tw-next"
                onClick={() =>
                  update({ stage: practice.rootSubmitted ? 3 : 2 })
                }
              >
                优化方向排查
              </button>
            )}
            <DataSourceSwitch />
            <PracticeHistory
              investigations={investigations}
              onResume={(id) => go(`/work/${id}`)}
            />
          </div>
        </nav>
        <h1 className="sr-only">运行拆解与定位</h1>
        <div className="tw-summary">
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
                    .then(() => setCopied(true))
                    .catch(() => setCopied(false));
                }}
              >
                <Copy size={11} />
              </button>
              {copied && (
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
            <span>
              {data.mainSteps.length} 步 · {data.toolCount} 次工具调用
            </span>
            <button
              onClick={() =>
                setDrawer({
                  kind: "records",
                  ids: trace.observations.map((o) => o.id),
                  title: "全部观测记录",
                })
              }
            >
              {trace.observations.length} 个埋点
            </button>
            <button onClick={() => setDrawer({ kind: "mapping" })}>
              拆解依据
            </button>
          </div>
        </div>
      </header>
      {stale || inv.reviewRequired ? (
        <Notice tone="warning">
          来源记录或上游判断已改变，需要重新核对。
          <Button onClick={resetSource}>保留历史，重新核对</Button>
        </Notice>
      ) : (
        <>
          <div className="tw-workspace">
            <section className="tw-list" aria-label="运行结构">
              <header>
                <h2>
                  {scope
                    ? `${scope.kind === "agent" ? "Agent" : "Workflow"} · ${scope.name}`
                    : "运行结构"}
                </h2>
                <button
                  onClick={
                    scope
                      ? back
                      : () =>
                          listRef.current
                            ?.querySelector("[aria-pressed=true]")
                            ?.scrollIntoView({ block: "nearest" })
                  }
                >
                  {scope ? "← 返回上层" : "定位当前步骤"}
                </button>
              </header>
              <div className="tw-methods">
                <Segments
                  label="定位入口"
                  value={method}
                  onChange={(value) => {
                    const next = value as "keyword" | "status" | "compare";
                    update({ method: next });
                    if (next === "compare") pick("input");
                  }}
                  items={[
                    { id: "keyword", label: "关键词" },
                    { id: "status", label: "异常状态" },
                    { id: "compare", label: "从头对比" },
                  ]}
                />
              </div>
              <div className="tw-method-slot">
                {method === "keyword" ? (
                  <form
                    className="tw-search"
                    onSubmit={(event) => {
                      event.preventDefault();
                      find();
                    }}
                  >
                    <input
                      aria-label="关键词"
                      value={inv.keyword}
                      onChange={(event) =>
                        update({ keyword: event.target.value })
                      }
                      placeholder="搜索工具、节点或关键词"
                    />
                    <select
                      aria-label="搜索范围"
                      value={timeline.searchScope ?? "execution"}
                      onChange={(event) =>
                        nav({
                          searchScope: event.target.value as "execution" | "full",
                        })
                      }
                    >
                      <option value="execution">执行名称</option>
                      <option value="full">输入输出全文</option>
                    </select>
                    <Button variant="secondary">查找</Button>
                  </form>
                ) : (
                  <p className="tw-method-note" title={methodNote}>
                    {methodNote}
                  </p>
                )}
              </div>
              {method === "keyword" && search && (
                <div className="tw-hits">
                  <span>{search.ids.length} 条记录命中；命中不等于异常</span>
                  {search.keys.map((key) => (
                    <button type="button" key={key} onClick={() => pick(key)}>
                      {label(data.positions.get(key))}
                    </button>
                  ))}
                  {search.ids.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setDrawer({
                          kind: "records",
                          ids: search.ids,
                          title:
                            "关键词命中原文 · " +
                            [...new Set(Object.values(search.fields))].join(
                              "、",
                            ),
                        })
                      }
                    >
                      命中原文
                    </button>
                  )}
                </div>
              )}
              {scope && (
                <div className="tw-scope-path">
                  <button
                    onClick={() =>
                      nav({
                        scopePath: [],
                        selected: data.mainSteps[0]?.key ?? "input",
                      })
                    }
                  >
                    主路径
                  </button>
                  <span>
                    ›{" "}
                    {path.at(-1)?.callerKey
                      ? "来自 " +
                        label(data.positions.get(path.at(-1)!.callerKey!))
                      : "下级运行段"}
                  </span>
                </div>
              )}
              <div
                className="tw-list-scroll"
                ref={listRef}
                onScroll={(event) =>
                  scrolls.current.set(scopeId, event.currentTarget.scrollTop)
                }
              >
                <div
                  className={
                    "tw-rail" + (method === "status" ? " is-status" : "")
                  }
                >
                {scope ? (
                  segment(scope, false)
                ) : (
                  <>
                    <button
                      className={
                        "tw-boundary " +
                        (selected === "input" ? "selected " : "") +
                        (isAlert("input") ? "is-alert" : "")
                      }
                      onClick={() => pick("input")}
                    >
                      <span className="tw-boundary-label">输入</span>
                      <span className="tw-boundary-text" title={trace.input}>
                        {clipLine(trace.input)}
                      </span>
                      <span className="tw-step-end">{badge("input")}</span>
                    </button>
                    {data.roots.map((group) => segment(group))}
                    {!data.roots.length && (
                      <p className="tw-rail-note">
                        未识别出可定位步骤，请检查拆解依据与原始记录。
                      </p>
                    )}
                    <button
                      className={
                        "tw-boundary " +
                        (selected === "output" ? "selected " : "") +
                        (isAlert("output") ? "is-alert" : "")
                      }
                      onClick={() => pick("output")}
                    >
                      <span className="tw-boundary-label">输出</span>
                      <span className="tw-boundary-text" title={trace.output}>
                        {clipLine(trace.output, 42, "未记录最终回复")}
                      </span>
                      <span className="tw-step-end">{badge("output")}</span>
                    </button>
                  </>
                )}
                </div>
              </div>
            </section>
            <section
              className="tw-detail"
              ref={detailRef}
              aria-label="当前步骤详情"
            >
              {item ? (
                <>
                  <header>
                    <div>
                      <h2>{item.title}</h2>
                      <span className="tw-detail-sub">
                        {item.kind === "boundary"
                          ? "Trace 边界"
                          : `${item.kind === "flow-step" ? "Workflow" : "Agent 决策"} · ${seconds(item)}`}
                      </span>
                      {badge(item.key)}
                    </div>
                  </header>
                  <div className="tw-detail-scroll">
                    {checkingItem && checking !== selected && (
                      <p className="tw-reading-note">
                        当前只是在查看。正在核对 {label(checkingItem)}。
                        <button
                          onClick={() =>
                            pick(checkingItem.key, timeline.checkingScope)
                          }
                        >
                          返回核对
                        </button>
                      </p>
                    )}
                    <TraceStepDetails
                      item={item}
                      nodeRecord={data.byId.get(item.source?.containerId ?? "")}
                      traceInput={trace.input}
                      traceOutput={trace.output}
                      modelChoice={timeline.modelChoices?.[item.key]}
                      onModel={(id) =>
                        nav({
                          modelChoices: {
                            ...timeline.modelChoices,
                            [item.key]: id,
                          },
                        })
                      }
                      onContext={(model) =>
                        setDrawer({ kind: "context", model })
                      }
                      onRecord={record}
                      onEnter={enter}
                    />
                    {checking === selected && (
                      <section className="tw-check">
                        <h3>对照预期核对</h3>
                        <label>
                          预期结果
                          <textarea
                            aria-label="预期结果"
                            value={check.expected}
                            onChange={(event) =>
                              writeCheck({ expected: event.target.value })
                            }
                            placeholder="必要时补充这里应该收到或产出什么"
                          />
                        </label>
                        <VerdictOptions
                          value={check.verdict}
                          onChange={(verdict) => writeCheck({ verdict })}
                          labels={["符合预期", "存在偏差", "证据不足"]}
                        />
                        {check.verdict === "no" && (
                          <label>
                            实际与预期的偏差
                            <textarea
                              aria-label="实际偏差"
                              value={check.note}
                              onChange={(event) =>
                                writeCheck({ note: event.target.value })
                              }
                            />
                          </label>
                        )}
                        {check.verdict === "unknown" && (
                          <label>
                            缺少的信息
                            <textarea
                              aria-label="缺少的信息"
                              value={check.missing}
                              onChange={(event) =>
                                writeCheck({ missing: event.target.value })
                              }
                            />
                          </label>
                        )}
                        {check.verdict === "no" && modelOptions.length > 0 && (
                          <label>
                            后续核对哪个模型调用
                            <select
                              aria-label="关联模型调用"
                              value={chosen?.id ?? ""}
                              onChange={(event) =>
                                setModelChoice(event.target.value)
                              }
                            >
                              <option value="">请选择实际调用</option>
                              {modelOptions.map((option) => (
                                <option
                                  key={option.model.id}
                                  value={option.model.id}
                                >
                                  {option.own
                                    ? "本步"
                                    : "接收本步返回的步骤 " + option.step}{" "}
                                  · {option.model.name} ·{" "}
                                  {option.model.id.slice(0, 8)}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        {check.verdict === "no" && !modelOptions.length && (
                          <p>
                            当前没有关联决策模型，确认后直接检查执行与流程，不填写模型输入三标准。
                          </p>
                        )}
                        <div>
                          <Button
                            variant="ghost"
                            onClick={() => nav({ checking: undefined })}
                          >
                            收起核对
                          </Button>
                          <Button disabled={!check.verdict} onClick={confirm}>
                            {check.verdict === "yes"
                              ? "继续下一个位置"
                              : check.verdict === "unknown"
                                ? "记录缺口"
                                : "确认候选位置"}
                          </Button>
                        </div>
                        {error && <p role="alert">{error}</p>}
                      </section>
                    )}
                  </div>
                  {checking !== selected && (
                    <div className="tw-judge-action">
                      <Button onClick={() => start()}>从此处开始核对</Button>
                    </div>
                  )}
                  <footer>
                    <button onClick={() => move(-1)}>← 上一位置</button>
                    <button
                      onClick={() =>
                        setDrawer({
                          kind: "records",
                          ids: item.ids,
                          title: "内部环节与原始记录",
                        })
                      }
                    >
                      内部环节与记录
                    </button>
                    {scope && <button onClick={back}>返回上层</button>}
                    <button onClick={() => move(1)}>下一位置 →</button>
                  </footer>
                </>
              ) : (
                <p className="tw-empty">
                  当前运行段未记录可定位步骤，请返回上层或查看原始记录。
                </p>
              )}
            </section>
          </div>
          {error && checking !== selected && (
            <p className="tw-error" role="alert">
              {error}
            </p>
          )}
        </>
      )}
      <TraceWorkspaceDrawer
        view={drawer}
        trace={trace}
        onClose={() => setDrawer(null)}
        onReference={refer}
        notify={notify}
      />
    </main>
  );
}
function seconds(position: WorkspacePosition) {
  const start = Date.parse(position.source?.startTime),
    end = Date.parse(position.source?.endTime ?? "");
  return Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? ((end - start) / 1000).toFixed(2) + " s"
    : "耗时未记录";
}
