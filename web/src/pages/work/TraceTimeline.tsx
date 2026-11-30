import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronRight } from "lucide-react";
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
import { recordText } from "../../api/realData";
import { Button, Notice, VerdictOptions } from "../../components/ui";
import { ScopeLink, TraceStepDetails } from "./TraceStepDetails";
import {
  TraceWorkspaceDrawer,
  type WorkspaceDrawer,
} from "./TraceWorkspaceDrawer";
import type { Reference } from "./RecordReader";
import "../../styles/trace-timeline.css";

type Props = {
  trace: RealTrace;
  inv: Investigation;
  update: (patch: Partial<Investigation>) => void;
  go: (path: string) => void;
  notify: (text: string) => void;
  saved: "saved" | "saving" | "error";
};
export function TraceTimeline({
  trace,
  inv,
  update,
  go,
  notify,
  saved,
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
  const [method, setMethod] = useState<Investigation["method"] | "">("");
  const [error, setError] = useState(""),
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
        {group.steps.map((position) => (
          <div className="tw-row" key={position.key}>
            <button
              className={
                "tw-step " +
                (selected === position.key ? "selected " : "") +
                (search?.keys.includes(position.key) ? "matched" : "")
              }
              onClick={() => pick(position.key)}
              aria-pressed={selected === position.key}
            >
              <strong>{position.title}</strong>
              <code title={names(position)}>{names(position)}</code>
              <small>{seconds(position)}</small>
            </button>
            {(position.models.length > 1 ||
              position.executions.length > 1 ||
              ("parallel" in position.source && position.source.parallel) ||
              ("followsSkill" in position.source &&
                position.source.followsSkill) ||
              checkFor(position.key).verdict ||
              checking === position.key) && (
              <div className="tw-row-meta">
                {position.models.length > 1 && (
                  <span>{position.models.length} 次模型调用</span>
                )}
                {position.executions.length > 1 && (
                  <span>{position.executions.length} 个执行记录</span>
                )}
                {"parallel" in position.source && position.source.parallel && (
                  <span>并行动作</span>
                )}
                {"followsSkill" in position.source &&
                  position.source.followsSkill && (
                    <span title="按此前读取记录推导，需核对实际输入">
                      Skill 线索 · {position.source.followsSkill}
                    </span>
                  )}
                {badge(position.key)}
              </div>
            )}
            {position.children.map((child) => (
              <ScopeLink
                key={child.id}
                group={child}
                caller={position.key}
                onEnter={enter}
              />
            ))}
            {position.skillReads.map((skill) => (
              <button
                className="tw-skill"
                key={skill.recordId}
                onClick={() => record(skill.recordId)}
              >
                Skill 读取 · {skill.skillId}
              </button>
            ))}
          </div>
        ))}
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
  return (
    <main id="main" tabIndex={-1} className="pt-work tw">
      <nav className="tw-breadcrumb" aria-label="实操路径">
        <button
          onClick={() =>
            go(
              "/cases?" +
                new URLSearchParams(
                  trace.sessionId
                    ? { session: trace.sessionId, trace: trace.id }
                    : { trace: trace.id },
                ),
            )
          }
        >
          <ArrowLeft size={13} />
          会话与 Trace
        </button>
        <span>/</span>
        <strong>运行拆解与定位</strong>
        <ChevronRight size={13} />
        <button
          disabled={!inv.location && !inv.modelObservationId}
          onClick={() => update({ stage: practice.rootSubmitted ? 3 : 2 })}
        >
          优化方向排查
        </button>
        <span className="tw-save">
          {saved === "error"
            ? "保存失败"
            : saved === "saving"
              ? "保存中…"
              : "已保存到本机"}
        </span>
      </nav>
      <header className="tw-summary">
        <div>
          <h1>{trace.input || trace.name}</h1>
          <details>
            <summary>最终回复</summary>
            <p>{trace.output || "未记录"}</p>
          </details>
        </div>
        <div className="tw-meta">
          <code title={trace.id}>Trace {trace.id.slice(0, 8)}…</code>
          <span>
            {trace.duration == null
              ? "耗时未记录"
              : trace.duration.toFixed(2) + " s"}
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
            {trace.observations.length} 条观测记录
          </button>
          <button onClick={() => setDrawer({ kind: "mapping" })}>
            拆解依据
          </button>
        </div>
        <p className="tw-counts">
          已识别结构：{data.segments.filter((s) => s.kind === "agent").length}{" "}
          个 Agent 段 ·{" "}
          {data.segments.filter((s) => s.kind === "workflow").length} 个
          Workflow 段 · {data.mainSteps.length} 个主路径步骤 · {data.toolCount}{" "}
          次工具调用
        </p>
      </header>
      {stale || inv.reviewRequired ? (
        <Notice tone="warning">
          来源记录或上游判断已改变，需要重新核对。
          <Button onClick={resetSource}>保留历史，重新核对</Button>
        </Notice>
      ) : (
        <>
          <section className="tw-locator" aria-label="定位入口">
            <div>
              <strong>选择定位入口</strong>
              {(
                [
                  ["keyword", "关键词"],
                  ["status", "异常状态"],
                  ["compare", "顺序核对"],
                ] as const
              ).map(([id, name]) => (
                <button
                  className={method === id ? "active" : ""}
                  key={id}
                  onClick={() => {
                    setMethod(method === id ? "" : id);
                    update({ method: id });
                  }}
                >
                  {name}
                </button>
              ))}
              {checkingItem && (
                <button
                  className="tw-current"
                  onClick={() => pick(checkingItem.key, timeline.checkingScope)}
                >
                  核对中：{label(checkingItem)}
                </button>
              )}
            </div>
            {method === "keyword" && (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  find();
                }}
              >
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
                  <option value="full">输入与输出全文</option>
                </select>
                <input
                  aria-label="关键词"
                  value={inv.keyword}
                  onChange={(event) => update({ keyword: event.target.value })}
                  placeholder="工具、节点或相关词"
                />
                <Button>查找</Button>
                {search && (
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
              </form>
            )}
            {method === "status" && (
              <div className="tw-method-panel">
                {trace.observations.some(
                  (o) => o.level === "ERROR" || o.level === "WARNING",
                )
                  ? trace.observations
                      .filter(
                        (o) => o.level === "ERROR" || o.level === "WARNING",
                      )
                      .map((o) => (
                        <button
                          key={o.id}
                          onClick={() => {
                            const target = [...data.positions.values()].find(
                              (position) => position.ids.includes(o.id),
                            );
                            if (target) pick(target.key);
                            else record(o.id);
                          }}
                        >
                          {o.level} · {o.name}
                        </button>
                      ))
                  : "未记录 ERROR / WARNING。业务结果是否符合预期仍需要核对。"}
              </div>
            )}
            {method === "compare" && (
              <div className="tw-method-panel">
                从输入开始，沿相关运行段逐个对照实际结果与预期。
                <button
                  onClick={() =>
                    nav(
                      {
                        scopePath: [],
                        selected: "input",
                        checking: "input",
                        checkingScope: [],
                      },
                      { stage: 1 },
                    )
                  }
                >
                  开始核对 →
                </button>
              </div>
            )}
          </section>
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
                {scope ? (
                  segment(scope, false)
                ) : (
                  <>
                    <button
                      className={
                        "tw-boundary " +
                        (selected === "input" ? "selected" : "")
                      }
                      onClick={() => pick("input")}
                    >
                      ↳ 输入 {badge("input")}
                    </button>
                    {data.roots.map((group) => segment(group))}
                    {!data.roots.length && (
                      <p className="tw-empty">
                        未识别出可定位步骤，请检查拆解依据与原始记录。
                      </p>
                    )}
                    <button
                      className={
                        "tw-boundary " +
                        (selected === "output" ? "selected" : "")
                      }
                      onClick={() => pick("output")}
                    >
                      ↱ 输出 {badge("output")}
                    </button>
                  </>
                )}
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
                      {badge(item.key)}
                      <span>
                        {item.kind === "boundary"
                          ? "Trace 边界"
                          : `${item.kind === "flow-step" ? "Workflow" : "Agent 决策"} · ${seconds(item)}`}
                      </span>
                    </div>
                    <Button
                      onClick={() => start()}
                      variant={checking === selected ? "secondary" : "primary"}
                    >
                      {checking === selected ? "正在核对" : "从此处开始核对"}
                    </Button>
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
