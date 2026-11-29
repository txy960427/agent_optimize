import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  GitBranch,
  Layers,
  Search,
  AlertTriangle,
} from "lucide-react";
import type {
  Investigation,
  PhaseNumber,
  PracticeState,
  StepCheck,
} from "../../domain/data";
import { phaseNames } from "../../domain/data";
import {
  associatedModels,
  contrastCandidates,
  emptyCheck,
  practiceState,
  resetDecisions,
  stepsFor,
} from "../../domain/practice";
import {
  userRequestText,
  finalReplyText,
  recordDigest,
  stepActionLabel,
} from "../../domain/display-extract";
import {
  useTrace,
  mappingFor,
  messagesOf,
  roleOf,
  contentText,
  recordText,
  type RealTrace,
  type SemanticSegment,
} from "../../api/realData";
import {
  Badge,
  Button,
  Empty,
  Notice,
  VerdictOptions,
} from "../../components/ui";
import { RecordReader, type Reference } from "./RecordReader";
import { MappingEditor, RunTimeline } from "./RunTimeline";
import { Findings } from "./Workbench";
import { PracticeDecision } from "./PracticeDecision";
import { PracticeDrawer } from "./PracticeDrawer";
type Props = {
  inv: Investigation;
  update: (patch: Partial<Investigation>) => void;
  go: (path: string) => void;
  onLearn: (course: string) => void;
  saved: "saved" | "saving" | "error";
  notify: (message: string) => void;
};
export function Workbench(props: Props) {
  const { trace, error, retry } = useTrace(props.inv.traceId);
  if (props.inv.stage >= 4) return <Findings {...props} />;
  if (error)
    return (
      <main id="main" className="pt-cases">
        <Empty title="无法读取Trace">
          {error}
          <Button onClick={retry}>重试</Button>
        </Empty>
      </main>
    );
  if (!trace)
    return (
      <main id="main" className="pt-loading" role="status">
        <GitBranch className="pt-spin" />
        正在拆解当前 Trace，读取原始记录与父子关系…
      </main>
    );
  return <LoadedWorkbench {...props} trace={trace} />;
}
function TextBlock({
  title,
  value,
  role,
  preview = 1600,
}: {
  title: string;
  value: unknown;
  role?: string;
  /** 折叠前展示的字符数；摘要模式用小值，全文经展开按钮取证。 */
  preview?: number;
}) {
  let display = value;
  if (role === "tool") {
    const messages = messagesOf(value);
    if (messages?.length)
      display = messages
        .map((m) =>
          contentText(
            m.content ??
              (m.kwargs as Record<string, unknown> | undefined)?.content,
          ),
        )
        .join("\n");
    if (typeof display === "string") {
      try {
        display = JSON.parse(display);
      } catch {
        /* Preserve non-JSON feedback as text. */
      }
    }
  }
  const text = typeof display === "string" ? display : recordText(display);
  const [open, setOpen] = useState(false);
  return (
    <article className="pt-message">
      {(role || title) && (
        <header>
          {role && <Badge>{role}</Badge>}
          {title && <strong>{title}</strong>}
        </header>
      )}
      <pre>{text ? (open ? text : text.slice(0, preview)) : "未记录文本"}</pre>
      {text.length > preview && (
        <button onClick={() => setOpen(!open)}>
          {open
            ? "收起"
            : "展开完整内容（" + text.length.toLocaleString() + " 字）"}
        </button>
      )}
    </article>
  );
}
// L3 动作请求卡：工具名+参数摘要为主，原始参数JSON可展开取证。
function CallCard({ call }: { call: Record<string, unknown> }) {
  const [open, setOpen] = useState(false);
  const name = String(call.name ?? "未知工具");
  const args = call.args ?? call.arguments ?? {};
  const argText =
    typeof args === "string" ? args : recordText(args);
  const summary = argText.replace(/\s+/g, " ").trim();
  return (
    <article className="pt-call-card">
      <header>
        <Badge tone="amber">tool_call</Badge>
        <strong>{name}</strong>
        <button onClick={() => setOpen(!open)}>
          {open ? "收起参数" : "展开参数"}
        </button>
      </header>
      {open ? (
        <pre>{argText}</pre>
      ) : (
        <p>{summary ? summary.slice(0, 120) : "无参数"}</p>
      )}
    </article>
  );
}
function LoadedWorkbench({
  trace,
  inv,
  update,
  go,
  saved,
  notify,
}: Props & { trace: RealTrace }) {
  const practice = practiceState(inv),
    steps = stepsFor(trace, inv),
    map = mappingFor(trace, inv);
  // L1 总览：人话摘要（原始JSON在折叠里取证）。
  const overviewRequest = userRequestText(trace.rawInput),
    overviewReply = finalReplyText(trace.rawOutput),
    errorCount = trace.observations.filter((o) => o.level === "ERROR").length;
  const [reader, setReader] = useState<{
    step: number;
    phase?: PhaseNumber;
    raw?: string;
    boundary?: "input" | "output";
    overview?: boolean;
    segment?: string;
  }>(() => ({
    step: inv.loop,
    // B1：首次进入默认 Trace 总览（整体输入 vs 最终输出）；已有定位引用时直达记录。
    ...(inv.observationId &&
    inv.references?.some((r) => r.observationId === inv.observationId)
      ? { raw: inv.observationId }
      : inv.stage === 0
        ? { overview: true }
        : {}),
  }));
  const [expanded, setExpanded] = useState<number[]>([]),
    [mode, setMode] = useState("steps"),
    [mappingOpen, setMappingOpen] = useState(false),
    [error, setError] = useState("");
  const reading = steps.find((s) => s.loop.index === reader.step) ?? steps[0],
    checking = steps.find((s) => s.loop.index === inv.loop) ?? steps[0];
  const check = practice.stepChecks[inv.loop] ?? emptyCheck();
  const stale =
    !!inv.sourceFingerprint &&
    inv.sourceFingerprint !== trace.source.fingerprint;
  function setPractice(patch: Partial<PracticeState>) {
    update({ practice: { ...practice, ...patch } });
    setError("");
  }
  function setCheck(patch: Partial<StepCheck>) {
    setPractice({
      stepChecks: {
        ...practice.stepChecks,
        [inv.loop]: { ...check, ...patch },
      },
    });
  }
  function selectStep(index: number) {
    setReader({ step: index, overview: false });
    setError("");
    if (practice.pane === "inspect" && inv.stage < 2) {
      const changed = index !== inv.loop && !!inv.modelObservationId;
      update({
        ...(changed ? resetDecisions(inv, "切换定位步骤") : {}),
        loop: index,
        phase: 3,
        observationId: undefined,
        ...(changed ? { modelObservationId: undefined } : {}),
        practice: {
          ...practice,
          scope: "step",
          ...(changed
            ? {
                rootSubmitted: false,
                drafts: {},
                draftNotes: {},
                criteriaDraft: undefined,
                criteriaNotes: undefined,
              }
            : {}),
        },
      });
    }
  }
  function refer(ref: Reference) {
    if (!(inv.references ?? []).some((r) => r.path === ref.path))
      update({ references: [...(inv.references ?? []), ref] });
    notify("已添加原文引用");
  }
  function locating() {
    const range =
      practice.scope === "step"
        ? steps.filter((s) => s.loop.index === inv.loop)
        : steps;
    let first = range[0];
    if (inv.method === "keyword") {
      const keyword = inv.keyword.trim().toLowerCase();
      if (!keyword) {
        setError("先输入用于定位的关键词。");
        return;
      }
      first = range.find((s) =>
        s.records.some((o) =>
          recordText({
            name: o.name,
            input: o.input,
            output: o.output,
            status: o.statusMessage,
          })
            .toLowerCase()
            .includes(keyword),
        ),
      )!;
      if (!first) {
        setError("当前范围没有命中，换词或改用顺序核对。");
        return;
      }
    }
    if (inv.method === "status") {
      first = range.find((s) => s.errors.length)!;
      if (!first) {
        setError(
          "当前步骤中没有 ERROR 候选。未记录 ERROR 不代表业务正常，请改用关键词或顺序核对。",
        );
        return;
      }
    }
    if (!first) {
      setError("当前没有主步骤，请先查看原始树并补充映射。");
      return;
    }
    update({
      ...resetDecisions(inv, "重新开始步骤定位"),
      modelObservationId: undefined,
      stage: 1,
      loop: first.loop.index,
      phase: 3,
      observationId: undefined,
      mappingConfirmed: true,
      reviewRequired: false,
      sourceVersion: trace.source.version,
      sourceFingerprint: trace.source.fingerprint,
      practice: { ...practice, pane: "expected" },
    });
    setReader({ step: first.loop.index });
    setError("");
  }
  function nextStep() {
    const index = steps.findIndex((s) => s.loop.index === inv.loop);
    const next = steps[index + 1];
    if (next) {
      update({
        loop: next.loop.index,
        practice: { ...practice, pane: "expected" },
      });
      setReader({ step: next.loop.index });
    } else {
      update({
        ...resetDecisions(inv, "完成步骤核对，尚未发现明确偏差"),
        noIssue: true,
        stage: 4,
      });
      go("/findings/" + inv.id);
    }
  }
  function acceptSource() {
    update({
        ...resetDecisions(inv, "来源记录内容已改变，重新核对"),
      stage: 0,
      mappingConfirmed: false,
      reviewRequired: false,
      modelObservationId: undefined,
      sourceFingerprint: trace.source.fingerprint,
      sourceVersion: trace.source.version,
      practice: { pane: "inspect", scope: "all", stepChecks: {} },
    });
  }
  const options = associatedModels(trace, inv),
    chosen =
      options.find((o) => o.model.id === inv.modelObservationId) ?? options[0];
  function confirm() {
    if (
      !chosen ||
      check.verdict !== "no" ||
      !check.expected.trim() ||
      !check.note.trim()
    ) {
      setError("请先记录本步预期与偏差，再确认候选步骤。");
      return;
    }
    update({
      ...resetDecisions(inv, "确认步骤 " + inv.loop + "，开始优化方向排查"),
      stage: 2,
      mappingConfirmed: true,
      reviewRequired: false,
      modelObservationId: chosen.model.id,
      observationId: chosen.model.id,
      expected: check.expected,
      symptom: check.note,
      practice: {
        ...practice,
        rootSubmitted: false,
        drafts: {},
        draftNotes: {},
        criteriaDraft: undefined,
        criteriaNotes: undefined,
      },
    });
    setError("");
  }
  const actualModel = reading?.model;
  const inputMessages = reading?.messages ?? [],
    lastUser = [...inputMessages].reverse().find((m) => roleOf(m) === "user");
  // 本步新反馈=输入里带tool_call_id的真实执行反馈（schema说明不算，全文在完整输入折叠里）。
  const stepFeedback = inputMessages.filter((m) => {
    const id =
      m.tool_call_id ??
      (m.kwargs as Record<string, unknown> | undefined)?.tool_call_id;
    return typeof id === "string" && id;
  });
  const outMessages = messagesOf(actualModel?.output) ?? [];
  const outMessage =
    outMessages.find((m) => roleOf(m) === "assistant") ??
    (actualModel?.output as Record<string, unknown> | undefined);
  const outputContent = outMessage
    ? contentText(
        outMessage.content ??
          (outMessage.kwargs as Record<string, unknown> | undefined)?.content,
      )
    : "";
  const calls =
    outMessage?.tool_calls ??
    (outMessage?.kwargs as Record<string, unknown> | undefined)?.tool_calls;
  const callList: Record<string, unknown>[] = Array.isArray(calls)
    ? (calls as Record<string, unknown>[])
    : [];
  const rawRecord = trace.observations.find((o) => o.id === reader.raw);
  // 子运行下钻：按容器ID在语义树中定位段（只读视图，不改变定位步骤）。
  function findSegment(
    containerId: string,
    segments: SemanticSegment[] = trace.semanticTree?.sections ?? [],
  ): SemanticSegment | null {
    for (const seg of segments) {
      if (seg.containerId === containerId) return seg;
      for (const step of seg.steps) {
        if (step.kind === "step") {
          if (step.child) {
            const hit = findSegment(containerId, [step.child]);
            if (hit) return hit;
          }
          for (const action of step.actions) {
            if (action.child) {
              const hit = findSegment(containerId, [action.child]);
              if (hit) return hit;
            }
          }
        }
        for (const child of (step as { children?: SemanticSegment[] }).children ?? []) {
          const hit = findSegment(containerId, [child]);
          if (hit) return hit;
        }
      }
      for (const child of seg.children ?? []) {
        const hit = findSegment(containerId, [child]);
        if (hit) return hit;
      }
    }
    return null;
  }
  const segmentView = reader.segment ? findSegment(reader.segment) : null;
  const sessionPath =
    "/cases?" +
    new URLSearchParams(
      trace.sessionId
        ? { session: trace.sessionId, trace: trace.id }
        : { trace: trace.id },
    );
  return (
    <main id="main" tabIndex={-1} className="pt-work">
      <nav className="pt-work-nav" aria-label="实操流程">
        <a href={"#" + sessionPath}>
          <ArrowLeft size={13} />
          会话与Trace
        </a>
        <span>/</span>
        <button
          className={inv.stage < 2 ? "current" : ""}
          onClick={() =>
            update({
              stage: 1,
              practice: {
                ...practice,
                pane: check.verdict === "no" ? "confirm" : "inspect",
              },
            })
          }
        >
          运行拆解与定位
        </button>
        <ChevronRight size={13} />
        <button
          disabled={!inv.modelObservationId}
          className={inv.stage >= 2 ? "current" : ""}
          onClick={() => update({ stage: practice.rootSubmitted ? 3 : 2 })}
        >
          优化方向排查
        </button>
        <span className="pt-save-state">
          {saved === "error" ? "保存失败" : "已保存到本机"}
        </span>
      </nav>
      {stale ? (
        <Notice tone="warning">
          来源记录内容已变化，之前的判断需要重新核对。
          <Button variant="secondary" onClick={acceptSource}>
            保留历史，重新核对
          </Button>
        </Notice>
      ) : inv.stage >= 2 && !inv.reviewRequired ? (
        <PracticeDecision
          trace={trace}
          inv={inv}
          update={update}
          go={go}
          notify={notify}
        />
      ) : (
        <>
          <header className="pt-work-title">
            <div>
              {/* 面包屑已含页面名，不再重复大标题；这里只保留本次运行的请求摘要。 */}
              <p title={trace.input || trace.name}>
                {trace.input || trace.name}
              </p>
            </div>
            <div>
              <Badge>{steps.length} 个步骤</Badge>
              <Badge>{trace.observations.length} 条记录</Badge>
              <button
                className="pt-text-button"
                onClick={() => setMappingOpen(true)}
              >
                拆解依据
              </button>
            </div>
          </header>
          {inv.reviewRequired && (
            <Notice tone="warning">
              映射已修正，原判断已归档。核对新的步骤后再开始定位。
            </Notice>
          )}
          <div className="pt-trace-workspace">
            <aside className="pt-step-tree">
              <header>
                <strong>运行步骤</strong>
                <Layers size={15} />
              </header>
              <div className="pt-tabs">
                <button
                  className={mode === "steps" ? "selected" : ""}
                  onClick={() => setMode("steps")}
                >
                  步骤
                </button>
                <button
                  className={mode === "raw" ? "selected" : ""}
                  onClick={() => setMode("raw")}
                >
                  原始记录
                </button>
              </div>
              <div className="pt-tree-scroll">
                {mode === "raw" ? (
                  <RunTimeline
                    key="raw"
                    defaultMode="raw"
                    trace={trace}
                    inv={{ ...inv, observationId: reader.raw }}
                    update={update}
                    onPick={(id) =>
                      setReader({
                        ...reader,
                        raw: id,
                        boundary: undefined,
                        phase: undefined,
                      })
                    }
                  />
                ) : (
                  <>
                    <button
                      className={`pt-trace-root ${reader.overview ? "selected" : ""}`}
                      onClick={() =>
                        setReader({ step: reader.step, overview: true })
                      }
                    >
                      <GitBranch size={15} />
                      <span>
                        <strong>Trace · {trace.name}</strong>
                        <small>总览 · {steps.length} 个步骤</small>
                      </span>
                    </button>
                    <button
                      className={`pt-tree-boundary pt-tree-boundary-in ${reader.boundary === "input" ? "selected" : ""}`}
                      onClick={() =>
                        setReader({ step: 1, boundary: "input" })
                      }
                    >
                      ① 请求接收
                      <small>{map.requestIds.length} 条记录</small>
                    </button>
                    {steps.map((step) => (
                      <div className="pt-step-entry" key={step.loop.id}>
                        <button
                          className={`pt-step-select ${reading?.loop.index === step.loop.index && !reader.raw && !reader.boundary ? "selected" : ""}`}
                          onClick={() => selectStep(step.loop.index)}
                          aria-current={
                            reading?.loop.index === step.loop.index
                              ? "step"
                              : undefined
                          }
                        >
                          <span className="pt-step-number">
                            {step.loop.index}
                          </span>
                          <span>
                            <strong>步骤 {step.loop.index}</strong>
                            <small>
                              {step.semanticStep
                                ? stepActionLabel(step.semanticStep)
                                : step.childSegments.length
                                  ? "派发子运行 · " +
                                    step.childSegments
                                      .map((c) => c.name)
                                      .join("、")
                                  : step.actions.length
                                    ? "执行动作并接收反馈"
                                    : "根据输入组织回复"}
                            </small>
                            {step.semanticStep?.followsSkill && (
                              <Badge tone="neutral">
                                skill · {step.semanticStep.followsSkill}
                              </Badge>
                            )}
                            {step.semanticStep?.retryOf != null && (
                              <Badge tone="amber">
                                疑似重试步骤 {step.semanticStep.retryOf}
                              </Badge>
                            )}
                            {step.semanticStep?.parallel && (
                              <Badge tone="neutral">并行动作</Badge>
                            )}
                          </span>
                          {practice.stepChecks[step.loop.index]?.verdict ===
                          "yes" ? (
                            <Check size={14} />
                          ) : practice.stepChecks[step.loop.index]?.verdict ===
                            "no" ? (
                            <AlertTriangle size={14} />
                          ) : null}
                        </button>
                        {step.childSegments.length > 0 && (
                          <div className="pt-child-segments">
                            {step.childSegments.map((child) => (
                              <button
                                key={child.containerId}
                                className={
                                  reader.segment === child.containerId
                                    ? "selected"
                                    : ""
                                }
                                onClick={() =>
                                  setReader({
                                    step: step.loop.index,
                                    segment: child.containerId,
                                  })
                                }
                              >
                                <GitBranch size={12} />
                                {child.kind === "agent" ? "子Agent" : "流程"} ·{" "}
                                {child.name}
                              </button>
                            ))}
                          </div>
                        )}
                        {expanded.includes(step.loop.index) && (
                          <div className="pt-phase-list">
                            {([2, 3, 4, 5] as PhaseNumber[]).map((phase) => (
                              <button
                                key={phase}
                                className={
                                  reader.step === step.loop.index &&
                                  reader.phase === phase
                                    ? "selected"
                                    : ""
                                }
                                onClick={() =>
                                  setReader({ step: step.loop.index, phase })
                                }
                              >
                                {phaseNames[phase]}
                                <small>
                                  {step.loop.phaseRecords[phase]?.length ?? 0}{" "}
                                  条记录
                                </small>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                    <button
                      className={`pt-tree-boundary pt-tree-boundary-out ${reader.boundary === "output" ? "selected" : ""}`}
                      onClick={() =>
                        setReader({ step: steps.length, boundary: "output" })
                      }
                    >
                      ⑥ 输出交付
                      <small>{map.deliveryIds.length} 条记录</small>
                    </button>
                    {(trace.related?.length ?? 0) > 0 && (
                      <details className="pt-related-runs">
                        <summary>
                          同Session关联运行 · {trace.related.length}
                        </summary>
                        {contrastCandidates(trace, inv).map((run) => (
                          <div className="pt-related-run" key={run.id}>
                            <a
                              href={
                                "#/cases?" +
                                new URLSearchParams({
                                  session: trace.sessionId,
                                  trace: run.id,
                                })
                              }
                            >
                              {run.input || run.id}
                            </a>
                            <button
                              className="pt-text-button"
                              onClick={() => {
                                update({
                                  contrastIds: [...inv.contrastIds, run.id],
                                });
                                notify("已加入对照，可在排查结论中查看");
                              }}
                            >
                              加入对照
                            </button>
                          </div>
                        ))}
                        {inv.contrastIds.length > 0 && (
                          <p className="pt-muted">
                            已加入对照 {inv.contrastIds.length} 条
                          </p>
                        )}
                      </details>
                    )}
                  </>
                )}
              </div>
              <footer>原始父子关系与输入输出完整保留</footer>
            </aside>
            <section className="pt-step-inspector">
              {practice.pane === "confirm" ? (
                <section className="pt-confirmation">
                  <Badge tone="amber">候选步骤 · 待确认</Badge>
                  <h2>定位到：步骤 {inv.loop}</h2>
                  <p>对照实际输入、产出与预期，记录到以下偏差。</p>
                  <div className="pt-confirmation-grid">
                    <div>
                      <h3>本步预期</h3>
                      <p>{check.expected}</p>
                      <h3>记录的偏差</h3>
                      <p>{check.note}</p>
                      <Button
                        variant="ghost"
                        onClick={() => setPractice({ pane: "judge" })}
                      >
                        回看本步输入与输出
                      </Button>
                    </div>
                    <div>
                      <h3>进入优化方向排查</h3>
                      <p>
                        定位到步骤为止；接下来检查关联模型输入，沿决策路线查找候选优化对象。
                      </p>
                      <label className="pt-field">
                        核对的模型调用
                        <select
                          aria-label="选择待核对模型调用"
                          value={chosen?.model.id ?? ""}
                          onChange={(e) =>
                            update({ modelObservationId: e.target.value })
                          }
                        >
                          {options.map((option) => (
                            <option
                              key={option.model.id}
                              value={option.model.id}
                            >
                              步骤 {option.step} ·{" "}
                              {option.own
                                ? "本步调用"
                                : "接收本步动作反馈的后续调用"}{" "}
                              · {option.model.id}
                            </option>
                          ))}
                        </select>
                      </label>
                      {!chosen && (
                        <Notice tone="warning">
                          没有可关联的模型调用，请回查映射后继续。
                        </Notice>
                      )}
                    </div>
                  </div>
                  {error && (
                    <p role="alert" className="pt-inline-error">
                      {error}
                    </p>
                  )}
                  <footer>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        update({
                          stage: 1,
                          practice: { ...practice, pane: "inspect" },
                        });
                        setReader({ step: inv.loop });
                      }}
                    >
                      调整定位步骤
                    </Button>
                    <Button
                      disabled={!chosen || check.verdict !== "no"}
                      onClick={confirm}
                    >
                      确认步骤，进入方向排查
                      <ArrowRight size={14} />
                    </Button>
                  </footer>
                </section>
              ) : (
                <>
                  <section className="pt-step-reader">
                    <header>
                      <div>
                        <h2>
                          {segmentView
                            ? `${segmentView.kind === "agent" ? "子Agent" : "流程"} · ${segmentView.name}`
                            : reader.overview
                              ? "Trace 总览"
                              : reader.raw
                                ? rawRecord?.name
                                : reader.boundary
                                  ? reader.boundary === "input"
                                    ? "Trace · 请求准备"
                                    : "Trace · 输出交付"
                                  : `步骤 ${reading?.loop.index ?? "—"}`}
                        </h2>
                        {(segmentView || reader.raw || reader.boundary) && (
                          <span>
                            {segmentView
                              ? segmentView.path.join(" / ")
                              : reader.raw
                                ? rawRecord?.id
                                : "主循环之外的准备与交付记录"}
                          </span>
                        )}
                        {!segmentView &&
                          !reader.raw &&
                          !reader.boundary &&
                          !reader.overview &&
                          actualModel?.model && (
                            <span>{actualModel.model}</span>
                          )}
                      </div>
                      <div>
                        {practice.pane !== "inspect" &&
                          reading?.loop.index !== inv.loop && (
                            <button
                              className="pt-text-button"
                              onClick={() => setReader({ step: inv.loop })}
                            >
                              返回正在核对的步骤 {inv.loop}
                            </button>
                          )}
                        {segmentView && (
                          <Button
                            variant="secondary"
                            onClick={() =>
                              setReader({ step: reader.step })
                            }
                          >
                            返回父步骤
                          </Button>
                        )}
                        {reading && !reader.raw && !reader.boundary && !reader.overview && !segmentView && (
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setExpanded(
                                expanded.includes(reading.loop.index)
                                  ? expanded.filter(
                                      (i) => i !== reading.loop.index,
                                    )
                                  : [...expanded, reading.loop.index],
                              );
                              setReader({ step: reading.loop.index });
                            }}
                          >
                            {expanded.includes(reading.loop.index)
                              ? "收起内部拆解"
                              : "查看内部拆解"}
                          </Button>
                        )}
                      </div>
                    </header>
                    <div
                      className="pt-record-scroll"
                      key={
                        (reader.overview
                          ? "overview"
                          : (reader.raw ?? reader.boundary ?? reader.step)) +
                        ":" +
                        (reader.phase ?? "")
                      }
                    >
                      {segmentView ? (
                        <div className="pt-segment-view">
                          <Notice tone="info">
                            这是步骤 {reader.step} 派发的
                            {segmentView.kind === "agent"
                              ? "子Agent运行，有独立的决策步骤；核对子运行不改变父步骤的定位。"
                              : "代码流程（workflow），无模型决策循环；按流程节点阅读输入输出。"}
                          </Notice>
                          {segmentView.steps.map((step) => {
                            const ids =
                              step.kind === "step"
                                ? [
                                    ...(step.decisionId ? [step.decisionId] : []),
                                    ...step.actions.map((a) => a.recordId),
                                  ]
                                : [step.containerId, ...step.recordIds];
                            return (
                              <details
                                className="pt-internal-record"
                                key={step.index}
                              >
                                <summary>
                                  {step.kind === "step"
                                    ? `步骤 ${step.index}`
                                    : `流程节点 ${step.index}`}{" "}
                                  · {step.name}
                                  {step.kind === "step" && step.followsSkill
                                    ? ` · 疑似遵循 skill: ${step.followsSkill}`
                                    : ""}
                                </summary>
                                {ids.map((id) => {
                                  const o = trace.observations.find(
                                    (x) => x.id === id,
                                  );
                                  if (!o) return null;
                                  return (
                                    <RecordReader
                                      key={id}
                                      record={o}
                                      traceId={trace.id}
                                      onReference={refer}
                                      notify={notify}
                                    />
                                  );
                                })}
                              </details>
                            );
                          })}
                        </div>
                      ) : reader.overview ? (
                        <div className="pt-trace-overview">
                          <div className="pt-step-io">
                            <section>
                              <header>
                                <h3>用户请求</h3>
                                <Badge>user</Badge>
                              </header>
                              <TextBlock
                                title=""
                                value={overviewRequest.text}
                              />
                              {overviewRequest.structured && (
                                <p className="pt-muted">
                                  请求正文为结构化数据，已按原样格式化。
                                </p>
                              )}
                            </section>
                            <section>
                              <header>
                                <h3>最终回复</h3>
                                <Badge>assistant</Badge>
                              </header>
                              <TextBlock
                                title=""
                                value={overviewReply.text}
                              />
                              {overviewReply.fallback && (
                                <p className="pt-muted">
                                  未识别到最终回复消息，以上为输出回退摘要。
                                </p>
                              )}
                            </section>
                          </div>
                          <p className="pt-overview-meta">
                            {steps.length} 个步骤 ·{" "}
                            {trace.observations.length} 条记录
                            {errorCount > 0 && (
                              <Badge tone="red">ERROR {errorCount}</Badge>
                            )}
                          </p>
                          <details className="pt-raw-fold">
                            <summary>查看原始输入 JSON</summary>
                            <RecordReader
                              boundary={{ field: "input", value: trace.rawInput }}
                              traceId={trace.id}
                              onReference={refer}
                              notify={notify}
                            />
                          </details>
                          <details className="pt-raw-fold">
                            <summary>查看原始输出 JSON</summary>
                            <RecordReader
                              boundary={{ field: "output", value: trace.rawOutput }}
                              traceId={trace.id}
                              onReference={refer}
                              notify={notify}
                            />
                          </details>
                        </div>
                      ) : reader.raw ? (
                        <>
                          <RecordReader
                            key={reader.raw}
                            record={rawRecord}
                            traceId={trace.id}
                            onReference={refer}
                            notify={notify}
                          />
                          <MappingEditor
                            trace={trace}
                            inv={inv}
                            recordId={reader.raw}
                            update={(patch) => {
                              update({
                                ...patch,
                                stage: 0,
                                practice: {
                                  pane: "inspect",
                                  scope: "all",
                                  stepChecks: {},
                                },
                              });
                              setError("");
                            }}
                          />
                        </>
                      ) : reader.boundary ? (
                        (() => {
                          const ids =
                            reader.boundary === "input"
                              ? map.requestIds
                              : map.deliveryIds;
                          return ids.length ? (
                            <div className="pt-boundary-events">
                              {ids.map((id) => {
                                const o = trace.observations.find(
                                  (o) => o.id === id,
                                );
                                return (
                                  <details
                                    className="pt-internal-record"
                                    key={id}
                                  >
                                    <summary>
                                      <Badge
                                        tone={
                                          o?.level === "ERROR"
                                            ? "red"
                                            : "neutral"
                                        }
                                      >
                                        {o?.type ?? "记录"}
                                      </Badge>
                                      <strong>{o?.name ?? id}</strong>
                                      <span className="pt-event-digest">
                                        {recordDigest(o)}
                                      </span>
                                    </summary>
                                    <RecordReader
                                      record={o}
                                      traceId={trace.id}
                                      onReference={refer}
                                      notify={notify}
                                    />
                                  </details>
                                );
                              })}
                            </div>
                          ) : (
                            <Empty title="这个边界没有独立记录">
                              {reader.boundary === "input"
                                ? "请求进入主循环前没有额外埋点。"
                                : "交付前没有额外埋点。"}
                            </Empty>
                          );
                        })()
                      ) : reading ? (
                        <>
                          {/* L3 因果链：任务锚点 → 本步新反馈 → 模型决策 → 动作结果。 */}
                          <div className="pt-step-causal">
                            <section className="pt-causal-anchor">
                              <span className="pt-causal-label">用户任务</span>
                              {lastUser ? (
                                <p>
                                  {contentText(
                                    lastUser.content ??
                                      (
                                        lastUser.kwargs as
                                          | Record<string, unknown>
                                          | undefined
                                      )?.content,
                                  )}
                                </p>
                              ) : (
                                <p className="pt-muted">
                                  未提取到用户任务，请查看完整输入。
                                </p>
                              )}
                            </section>
                            <section className="pt-causal-feedback">
                              <header>
                                <span className="pt-causal-num">⑴</span>
                                <h3>本步新反馈</h3>
                              </header>
                              {stepFeedback.length ? (
                                stepFeedback.map((m, i) => (
                                  <TextBlock
                                    key={i}
                                    title="执行反馈"
                                    role="tool"
                                    preview={400}
                                    value={contentText(
                                      m.content ??
                                        (
                                          m.kwargs as
                                            | Record<string, unknown>
                                            | undefined
                                        )?.content,
                                    )}
                                  />
                                ))
                              ) : (
                                <p className="pt-muted">
                                  本步没有新的动作反馈（首个步骤或反馈未独立记录）。
                                </p>
                              )}
                              <details className="pt-full-input">
                                <summary>
                                  查看完整模型输入 · {inputMessages.length}{" "}
                                  条消息
                                </summary>
                                {reading.models.length > 1 && (
                                  <p>
                                    本步有 {reading.models.length}{" "}
                                    次模型调用，以下逐条保留。
                                  </p>
                                )}
                                {reading.models.length ? (
                                  reading.models.map((model) => (
                                    <RecordReader
                                      key={model.id}
                                      record={model}
                                      traceId={trace.id}
                                      onReference={refer}
                                      notify={notify}
                                    />
                                  ))
                                ) : (
                                  <Notice tone="warning">
                                    没有关联模型调用，原始记录仍可从左侧查看。
                                  </Notice>
                                )}
                              </details>
                            </section>
                            <section className="pt-causal-decision">
                              <header>
                                <span className="pt-causal-num">⑵</span>
                                <h3>模型决策</h3>
                              </header>
                              <TextBlock
                                key={actualModel?.id}
                                title="模型输出"
                                role="assistant"
                                value={
                                  outputContent ||
                                  (!calls
                                    ? "未记录文本输出，请回查完整记录。"
                                    : "")
                                }
                              />
                              {callList.map((call, i) => (
                                <CallCard key={i} call={call} />
                              ))}
                            </section>
                            <section className="pt-causal-actions">
                              <header>
                                <span className="pt-causal-num">⑶</span>
                                <h3>动作结果</h3>
                              </header>
                              {reading.actions.map((action) => (
                                <TextBlock
                                  key={action.id}
                                  title={
                                    action.name +
                                    (action.level === "ERROR" ? " · ERROR" : "")
                                  }
                                  role="tool"
                                  preview={400}
                                  value={action.output}
                                />
                              ))}
                              {!reading.actions.length && (
                                <p className="pt-muted">
                                  {calls
                                    ? "没有独立记录的动作结果，请回查原始记录。"
                                    : "本步没有独立记录的工具调用。"}
                                </p>
                              )}
                            </section>
                          </div>
                          {reader.phase && (
                            <section className="pt-internals">
                              <header>
                                <h3>内部拆解 · {phaseNames[reader.phase]}</h3>
                                <button
                                  className="pt-text-button"
                                  onClick={() =>
                                    setReader({ step: reader.step })
                                  }
                                >
                                  返回步骤概览
                                </button>
                              </header>
                              {(reading.loop.phaseRecords[reader.phase] ?? [])
                                .length ? (
                                (
                                  reading.loop.phaseRecords[reader.phase] ?? []
                                ).map((id) => (
                                  <details
                                    className="pt-internal-record"
                                    key={id}
                                  >
                                    <summary>
                                      {
                                        trace.observations.find(
                                          (o) => o.id === id,
                                        )?.name
                                      }{" "}
                                      · {id}
                                    </summary>
                                    <RecordReader
                                      record={trace.observations.find(
                                        (o) => o.id === id,
                                      )}
                                      traceId={trace.id}
                                      onReference={refer}
                                      notify={notify}
                                    />
                                  </details>
                                ))
                              ) : (
                                <p>此环节未独立记录，可通过关联原文回查。</p>
                              )}
                            </section>
                          )}
                        </>
                      ) : (
                        <Empty title="未识别到主步骤">
                          切换原始记录，检查并补充教学映射。
                        </Empty>
                      )}
                    </div>
                  </section>
                  <section className="pt-task-dock">
                    {practice.pane === "inspect" ? (
                      <>
                        <header>
                          <h2>定位异常步骤</h2>
                          {practice.scope === "step" && (
                            <span>
                              仅核对步骤 {inv.loop}{" "}
                              <button
                                className="pt-text-button"
                                onClick={() => setPractice({ scope: "all" })}
                              >
                                改为全部步骤
                              </button>
                            </span>
                          )}
                        </header>
                        <div
                          className="pt-methods"
                          role="radiogroup"
                          aria-label="定位入口"
                        >
                          {[
                            ["keyword", "关键词定位"],
                            ["status", "ERROR 状态"],
                            ["compare", "顺序核对"],
                          ].map(([value, title]) => (
                            <label
                              className={inv.method === value ? "selected" : ""}
                              key={value}
                            >
                              <input
                                type="radio"
                                name="locate-method"
                                checked={inv.method === value}
                                onChange={() =>
                                  update({
                                    method: value as Investigation["method"],
                                  })
                                }
                              />
                              {title}
                            </label>
                          ))}
                        </div>
                        <div className="pt-dock-action">
                          {inv.method === "keyword" ? (
                            <label className="pt-keyword">
                              <Search size={15} />
                              <input
                                aria-label="定位关键词"
                                value={inv.keyword}
                                onChange={(e) =>
                                  update({ keyword: e.target.value })
                                }
                                placeholder="输入请求、工具或结果中的关键词"
                              />
                            </label>
                          ) : (
                            <p>
                              {inv.method === "status"
                                ? "从实际ERROR记录提取候选，不自动判定根因。"
                                : "逐步比较实际输入、产出与期望。"}
                            </p>
                          )}
                          <Button onClick={locating}>
                            确认拆解并开始核对
                            <ArrowRight size={14} />
                          </Button>
                        </div>
                      </>
                    ) : practice.pane === "expected" ? (
                      <>
                        <header>
                          <h2>步骤 {inv.loop} · 确认本步预期</h2>
                          <span>先写清应得到的结果，再比较实际产出。</span>
                        </header>
                        <label className="pt-field">
                          本步预期
                          <textarea
                            aria-label="本步预期"
                            value={check.expected}
                            onChange={(e) =>
                              setCheck({ expected: e.target.value })
                            }
                            placeholder="本步应得到什么信息、采取什么动作或返回什么结果？"
                          />
                        </label>
                        <div className="pt-dock-action">
                          <Button
                            variant="ghost"
                            onClick={() => setPractice({ pane: "inspect" })}
                          >
                            调整范围
                          </Button>
                          <Button
                            onClick={() => {
                              if (!check.expected.trim()) {
                                setError("请先填写本步应产生的结果。");
                                return;
                              }
                              setPractice({ pane: "judge" });
                            }}
                          >
                            开始判断本步
                            <ArrowRight size={14} />
                          </Button>
                        </div>
                      </>
                    ) : (
                      <>
                        <header>
                          <h2>步骤 {inv.loop} · 输入与输出符合预期吗？</h2>
                          <span>
                            正在核对 {checking?.model?.id ?? "本步记录"}
                          </span>
                        </header>
                        <p className="pt-expectation">
                          预期：{check.expected}
                          <button
                            className="pt-text-button"
                            onClick={() => setPractice({ pane: "expected" })}
                          >
                            修改
                          </button>
                        </p>
                        <VerdictOptions
                          label="步骤判断"
                          labels={["符合预期", "存在偏差", "资料不足"]}
                          value={check.verdict}
                          onChange={(value) => setCheck({ verdict: value })}
                        />
                        {check.verdict === "no" && (
                          <label className="pt-field">
                            记录偏差
                            <textarea
                              aria-label="记录偏差"
                              value={check.note}
                              onChange={(e) =>
                                setCheck({ note: e.target.value })
                              }
                              placeholder="实际产出与预期有哪些差异？"
                            />
                          </label>
                        )}
                        {check.verdict === "unknown" && (
                          <label className="pt-field">
                            待补充的信息
                            <textarea
                              aria-label="待补充的信息"
                              value={check.missing}
                              onChange={(e) =>
                                setCheck({ missing: e.target.value })
                              }
                              placeholder="还缺什么记录或用户信息？"
                            />
                          </label>
                        )}
                        <div className="pt-dock-action">
                          <Button
                            variant="ghost"
                            onClick={() => setPractice({ pane: "inspect" })}
                          >
                            调整定位范围
                          </Button>
                          {check.verdict === "no" ? (
                            <Button
                              disabled={!check.note.trim()}
                              onClick={() => {
                                update({
                                  expected: check.expected,
                                  symptom: check.note,
                                  practice: { ...practice, pane: "confirm" },
                                });
                                setReader({ step: inv.loop });
                              }}
                            >
                              定位到步骤 {inv.loop}
                              <ArrowRight size={14} />
                            </Button>
                          ) : check.verdict === "yes" ? (
                            <Button onClick={nextStep}>
                              {steps.at(-1)?.loop.index === inv.loop
                                ? "核对完成，保存记录"
                                : "核对下一步骤"}
                              <ArrowRight size={14} />
                            </Button>
                          ) : check.verdict === "unknown" ? (
                            <Button
                              disabled={!check.missing.trim()}
                              variant="secondary"
                              onClick={() => {
                                update({
                                  pending: check.missing,
                                  expected: check.expected,
                                  stage: 4,
                                });
                                go("/findings/" + inv.id);
                              }}
                            >
                              保存待补，稍后继续
                            </Button>
                          ) : (
                            <span>选择判断后继续</span>
                          )}
                        </div>
                      </>
                    )}
                    {error && (
                      <p role="alert" className="pt-inline-error">
                        {error}
                      </p>
                    )}
                  </section>
                </>
              )}
            </section>
          </div>
        </>
      )}
      <PracticeDrawer
        title="Trace 拆解依据"
        description="本站生成的阅读映射，需要人工核对。不会改写原始数据。"
        open={mappingOpen}
        onClose={() => setMappingOpen(false)}
      >
        <h3>Trace → 主循环步骤 → 内部环节</h3>
        <p>
          每个步骤以实际 model
          节点及其子记录为边界。上下文组装、模型调用、动作执行与状态更新可在循环中重复；请求准备和输出交付位于循环之外。
        </p>
        {trace.mapping.warnings.map((w) => (
          <p key={w}>{w}</p>
        ))}
        <p>来源：{trace.sources.join("、")}</p>
        <code className="pt-ref">{trace.source.fingerprint}</code>
        <p>
          若归属有误，可在原始记录中修正教学映射，已有判断会进入待复核状态。
        </p>
        <p>
          {trace.source.platform === "内网 Langfuse v4 API"
            ? "数据来源：内网 Langfuse 实时只读查询；查询窗口与覆盖范围见列表页说明。"
            : "当前仅使用本地只读导出，非实时 Langfuse 查询。"}
        </p>
      </PracticeDrawer>
    </main>
  );
}
