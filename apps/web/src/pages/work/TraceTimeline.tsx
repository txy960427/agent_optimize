import { useCitationArchive } from "../../components/useCitationArchive";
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
} from '@agent-optimize/shared/trace-workspace.mjs';
import {
  actualOutputText,
  callName,
  toolCalls,
} from '@agent-optimize/shared/trace-workspace.mjs';
import type { AssistStepSummary } from '@agent-optimize/shared/assist-locate-step.mjs';
import {
  normalizeAssistPreviewText,
  normalizeLocateIssue,
  readAssistIssue,
  writeAssistIssue,
} from '@agent-optimize/shared/assist-locate-step.mjs';
import { workspaceFor } from "../../domain/workspace";
import {
  associatedModels,
  emptyCheck,
  practiceState,
  resetDecisions,
} from "../../domain/practice";
import { contentText, localTime, recordText } from "../../api/realData";
import { Button, Notice } from "../../components/ui";
import {
  LocateEvidenceModal,
  type LocateEvidenceDetail,
} from "../../components/LocateEvidenceModal";
import { ScopeLink, StatusBadge, TraceStepDetails, stepProblems } from "./TraceStepDetails";
import {
  TraceWorkspaceDrawer,
  type WorkspaceDrawer,
} from "./TraceWorkspaceDrawer";
import type { Reference } from "./RecordReader";
import { DataSourceSwitch } from "../../app/DataSourceSwitch";
import { TraceAssistLocate } from "./TraceAssistLocate";
import "../../styles/trace-timeline.css";

type Props = {
  trace: RealTrace;
  inv: Investigation;
  update: (patch: Partial<Investigation>) => void;
  go: (path: string) => void;
  notify: (text: string) => void;
};
export function TraceTimeline({
  trace,
  inv,
  update,
  go,
  notify,
}: Props) {
  const data = useMemo(
    () => workspaceFor(trace, inv),
    [trace, inv.mappingOverrides, inv.manualLoops],
  );
  const citationArchive=useCitationArchive(inv,update);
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
    [assistPickKey, setAssistPickKey] = useState(""),
    [assistPickReason, setAssistPickReason] = useState(""),
    [assistIssueLive, setAssistIssueLive] = useState(""),
    [assistEvidence, setAssistEvidence] = useState<LocateEvidenceDetail | null>(
      null,
    ),
    [assistEvidenceOpen, setAssistEvidenceOpen] = useState(false),
    [assistSwitching, setAssistSwitching] = useState(false);
  const assistSwitchRef = useRef<((index: number) => Promise<void>) | null>(null);
  const listRef = useRef<HTMLDivElement>(null),
    detailRef = useRef<HTMLElement>(null),
    scrolls = useRef(new Map<string, number>());
  const assistSteps = useMemo(
    () => buildAssistSteps(scope?.steps ?? data.mainSteps, data.byId),
    [scope, data.mainSteps, data.byId],
  );
  useLayoutEffect(() => {
    setAssistPickKey("");
    setAssistPickReason("");
    setAssistEvidence(null);
    setAssistEvidenceOpen(false);
    setAssistSwitching(false);
    assistSwitchRef.current = null;
    setAssistIssueLive(
      readAssistIssue(window.localStorage, trace.sessionId || ""),
    );
  }, [trace.id, trace.sessionId]);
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
  /** 全流程只认这一处：辅助定位写过的「问题与预期」，或排查记录里已有的。 */
  function problemBrief() {
    return (
      normalizeLocateIssue(assistIssueLive) ||
      normalizeLocateIssue(inv.issueBrief) ||
      normalizeLocateIssue(inv.expected) ||
      normalizeLocateIssue(inv.symptom) ||
      readAssistIssue(window.localStorage, trace.sessionId || "") ||
      ""
    );
  }
  const check = checking ? checkFor(checking) : emptyCheck();
  /** 辅助定位/排查记录里已有的；不含确认卡里正在打的草稿。 */
  const externalBrief = checking ? problemBrief() : "";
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
  function start(key = selected, mode: "manual" | "llm" = "manual") {
    setModelChoice("");
    setError("");
    const item = data.positions.get(key);
    if (!item) return;
    const existing = checkFor(key);
    const brief =
      normalizeLocateIssue(existing.expected) || problemBrief() || existing.expected;
    // 开始核对 = 确认当前步为偏差候选；问题与预期沿用前面已填内容。
    const nextCheck: StepCheck = {
      ...existing,
      verdict: existing.verdict === "unknown" ? "unknown" : "no",
      expected: brief,
      note:
        normalizeLocateIssue(existing.note) ||
        (assistPickKey === key ? normalizeLocateIssue(assistPickReason) : "") ||
        brief,
    };
    const readyBrief = normalizeLocateIssue(brief);
    const options =
      readyBrief && nextCheck.verdict !== "unknown"
        ? associatedModels(trace, {
            ...inv,
            loop: item.index || 1,
            location: { key: item.key, label: label(item), entry: "D1" },
          })
        : [];
    // 已填问题与预期、且无需手选多模型时：不摊开确认卡，直接进入下一步。
    if (readyBrief && nextCheck.verdict !== "unknown" && options.length <= 1) {
      const autoChosen = options.length === 1 ? options[0].model : undefined;
      writeAssistIssue(window.localStorage, {
        sessionId: trace.sessionId || "",
        issue: readyBrief,
      });
      const entry = autoChosen ? "D1" : "H4";
      const stepNote =
        normalizeLocateIssue(nextCheck.note) ||
        (assistPickKey === key ? normalizeLocateIssue(assistPickReason) : "") ||
        readyBrief;
      update({
        ...resetDecisions(inv, "确认" + label(item)),
        stage: entry === "H4" ? 3 : 2,
        loop: item.index || 1,
        phase:
          item.kind === "boundary" ? (item.key === "input" ? 1 : 6) : 3,
        location: { key: item.key, label: label(item), entry },
        modelObservationId: autoChosen?.id,
        observationId: autoChosen?.id ?? item.ids[0],
        expected: readyBrief,
        symptom: stepNote,
        issueBrief: readyBrief,
        mappingConfirmed: true,
        reviewRequired: false,
        sourceVersion: trace.source.version,
        sourceFingerprint: trace.source.fingerprint,
        gateAnswer: undefined,
        selectionFault: {},
        practice: {
          ...practice,
          reviewMode: mode,
          stepChecks: {
            ...practice.stepChecks,
            [key]: nextCheck,
          },
          timeline: {
            ...timeline,
            selected: key,
            checking: undefined,
            checkingScope: undefined,
          },
          rootSubmitted: entry === "H4",
          drafts: {},
          draftNotes: {},
          criteriaDraft: undefined,
          criteriaNotes: undefined,
          gateDraft: undefined,
          gateNote: "",
          selectionFaultDrafts: {},
        },
      });
      return;
    }
    nav(
      { checking: key, selected: key, checkingScope: path },
      {
        stage: 1,
        sourceVersion: trace.source.version,
        sourceFingerprint: trace.source.fingerprint,
        practice: {
          ...practice,
          reviewMode: mode,
          stepChecks: {
            ...practice.stepChecks,
            [key]: nextCheck,
          },
        },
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
              data-step-key={position.key}
              className={
                "tw-step " +
                (selected === position.key ? "selected " : "") +
                (isAlert(position.key) ? "is-alert " : "") +
                (assistPickKey === position.key ? "is-assist-pick" : "")
              }
              onClick={() => pick(position.key)}
              aria-pressed={selected === position.key}
            >
              <span className="tw-step-main">
                <span className="tw-step-title-row">
                  <strong>{position.title}</strong>
                  {assistPickKey === position.key && (
                    <span
                      className="tw-assist-pick-tag"
                      title={assistPickReason || "AI辅助定位推荐优先核对这一步"}
                    >
                      AI推荐
                    </span>
                  )}
                </span>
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
                {assistPickKey === position.key && assistEvidence && (
                  <span
                    role="link"
                    tabIndex={0}
                    className="tw-assist-evidence-link"
                    onClick={(event) => {
                      event.preventDefault();
                      event.stopPropagation();
                      setAssistEvidenceOpen(true);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        event.stopPropagation();
                        setAssistEvidenceOpen(true);
                      }
                    }}
                  >
                    查看AI定位证据
                  </span>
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
  const autoConfirmKey = useRef("");
  useLayoutEffect(() => {
    // 仅当「外部已有问题与预期」且模型已选好时自动确认。
    // 确认卡里刚打的字不算——否则输入一字就会跳阶段。
    if (!checkingItem || checking !== selected) return;
    if (!externalBrief || check.verdict === "unknown") return;
    if (modelOptions.length > 1 && !chosen) return;
    const token = `${checking}:${externalBrief}:${chosen?.id ?? "auto"}`;
    if (autoConfirmKey.current === token) return;
    autoConfirmKey.current = token;
    confirm();
  }, [checking, selected, externalBrief, check.verdict, modelOptions.length, chosen?.id]);
  function confirm() {
    if (!checkingItem) return;
    if (check.verdict === "unknown") {
      if (!check.missing.trim()) {
        setError("说明还缺少哪些信息。");
        return;
      }
      update({ pending: check.missing });
      notify("已保存信息缺口");
      return;
    }
    const brief =
      normalizeLocateIssue(check.expected) || problemBrief();
    if (!brief) {
      setError("先写清问题与预期（辅助定位里填一次即可）。");
      return;
    }
    if (modelOptions.length > 1 && !chosen) {
      setError("选择这一步要核对的模型调用。");
      return;
    }
    writeAssistIssue(window.localStorage, {
      sessionId: trace.sessionId || "",
      issue: brief,
    });
    const entry = chosen ? "D1" : "H4";
    const stepNote =
      normalizeLocateIssue(check.note) ||
      (assistPickKey === checkingItem.key
        ? normalizeLocateIssue(assistPickReason)
        : "") ||
      brief;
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
      expected: brief,
      symptom: stepNote,
      issueBrief: brief,
      mappingConfirmed: true,
      reviewRequired: false,
      sourceVersion: trace.source.version,
      sourceFingerprint: trace.source.fingerprint,
      gateAnswer: undefined,
      selectionFault: {},
      practice: {
        ...practice,
        reviewMode: practice.reviewMode ?? "manual",
        timeline: {
          ...timeline,
          selected: checkingItem.key,
          checking: undefined,
          checkingScope: undefined,
        },
        rootSubmitted: entry === "H4",
        drafts: {},
        draftNotes: {},
        criteriaDraft: undefined,
        criteriaNotes: undefined,
        gateDraft: undefined,
        gateNote: "",
        selectionFaultDrafts: {},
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
          </div>
        </nav>
        <h1 className="sr-only">运行拆解与定位</h1>
      </header>
      {stale ? (
        <Notice tone="warning">
          内容指纹与当前 Trace 不一致，请人工复核。页面不会用导入文件里的原文覆盖接口数据。
          <Button onClick={resetSource}>保留历史，重新核对</Button>
        </Notice>
      ) : inv.reviewRequired ? (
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
              <p className="pt-rail-line">
                <span className="pt-rail-facts">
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
                  <span>{data.mainSteps.length} 步</span>
                  <span>{data.toolCount} 次工具</span>
                </span>
                <button
                  type="button"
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
                <button
                  type="button"
                  onClick={() => setDrawer({ kind: "mapping" })}
                >
                  拆解依据
                </button>
              </p>
              <TraceAssistLocate
                traceId={trace.id}
                sessionId={trace.sessionId || ""}
                steps={assistSteps}
                requestPreview={clipLine(String(trace.input ?? ""), 160, "")}
                outputPreview={clipLine(String(trace.output ?? ""), 160, "")}
                onIssueChange={setAssistIssueLive}
                onRecommendStep={({
                  positionKey,
                  reason,
                  citationContext,
                  acceptedBy,
                  evidence,
                  switchCandidate,
                }) => {
                  if (citationContext)
                    citationArchive.accept("locate-step", citationContext, acceptedBy);
                  setAssistPickKey(positionKey);
                  setAssistPickReason(reason);
                  if (evidence) setAssistEvidence(evidence);
                  assistSwitchRef.current = switchCandidate ?? null;
                  setAssistSwitching(false);
                  pick(positionKey);
                  requestAnimationFrame(() => {
                    const node = listRef.current?.querySelector(
                      `[data-step-key="${CSS.escape(positionKey)}"]`,
                    ) as HTMLElement | null;
                    node?.scrollIntoView({ block: "nearest", behavior: "smooth" });
                  });
                }}
              />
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
                <div className="tw-rail">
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
                      {item.kind !== "boundary" && (
                        <StatusBadge
                          problems={stepProblems(
                            item,
                            item.models[0],
                            data.byId.get(item.source?.containerId ?? ""),
                            data.byId,
                          )}
                        />
                      )}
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
                      byId={data.byId}
                      nodeRecord={data.byId.get(item.source?.containerId ?? "")}
                      traceInput={trace.input}
                      traceOutput={trace.output}
                      onContext={(model) =>
                        setDrawer({ kind: "context", model })
                      }
                      onEnter={enter}
                    />
                    {checking === selected && (
                      <section className="tw-check">
                        <h3>确认这里是偏差起点</h3>
                        {externalBrief ? (
                          <p className="tw-check-expected">
                            <span>问题与预期</span>
                            <em title={externalBrief}>{externalBrief}</em>
                          </p>
                        ) : (
                          <label>
                            问题与预期
                            <textarea
                              aria-label="问题与预期"
                              rows={2}
                              value={check.expected}
                              onChange={(event) =>
                                writeCheck({ expected: event.target.value })
                              }
                              placeholder="左上辅助定位未填时，在这里补：哪里不对，期望怎样"
                            />
                          </label>
                        )}
                        {check.verdict === "unknown" ? (
                          <label>
                            缺少的信息
                            <textarea
                              aria-label="缺少的信息"
                              rows={2}
                              value={check.missing}
                              onChange={(event) =>
                                writeCheck({ missing: event.target.value })
                              }
                            />
                          </label>
                        ) : null}
                        {check.verdict !== "unknown" && modelOptions.length > 1 && (
                          <label>
                            这一步有多次模型调用
                            <select
                              aria-label="关联模型调用"
                              value={chosen?.id ?? ""}
                              onChange={(event) =>
                                setModelChoice(event.target.value)
                              }
                            >
                              <option value="">请选择这一步的调用</option>
                              {modelOptions.map((option) => (
                                <option
                                  key={option.model.id}
                                  value={option.model.id}
                                >
                                  {option.model.name} ·{" "}
                                  {option.model.id.slice(0, 8)}
                                </option>
                              ))}
                            </select>
                          </label>
                        )}
                        {check.verdict !== "unknown" && !modelOptions.length && (
                          <p>当前没有关联决策模型，确认后直接检查执行与流程。</p>
                        )}
                        <div className="tw-check-actions">
                          <button
                            type="button"
                            className="tw-check-dismiss"
                            onClick={() => nav({ checking: undefined })}
                          >
                            收起
                          </button>
                          <div className="tw-check-actions-main">
                            {check.verdict === "unknown" ? (
                              <>
                                <Button
                                  variant="secondary"
                                  onClick={() => writeCheck({ verdict: "no" })}
                                >
                                  改回确认偏差
                                </Button>
                                <Button onClick={confirm}>记录缺口</Button>
                              </>
                            ) : (
                              <>
                                <Button
                                  variant="secondary"
                                  onClick={() => writeCheck({ verdict: "unknown" })}
                                >
                                  证据不足
                                </Button>
                                <Button onClick={confirm}>确认候选位置</Button>
                              </>
                            )}
                          </div>
                        </div>
                        {error && <p role="alert">{error}</p>}
                      </section>
                    )}
                  </div>
                  {checking !== selected && (
                    <div className="tw-judge-action">
                      <Button variant="secondary" onClick={() => start(selected, "manual")}>
                        从此开始人工核对
                      </Button>
                      <Button onClick={() => start(selected, "llm")}>
                        从此开始AI辅助核对
                      </Button>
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
      <LocateEvidenceModal
        open={assistEvidenceOpen}
        onOpenChange={setAssistEvidenceOpen}
        detail={assistEvidence}
        switching={assistSwitching}
        onSwitchCandidate={(index) => {
          const run = assistSwitchRef.current;
          if (!run) return;
          setAssistSwitching(true);
          void run(index).finally(() => setAssistSwitching(false));
        }}
      />
    </main>
  );
}

function buildAssistSteps(
  steps: WorkspacePosition[],
  byId: Map<string, { level?: string; name?: string }>,
): AssistStepSummary[] {
  return steps.map((step, index) => {
    const start = Date.parse(step.source?.startTime);
    const end = Date.parse(step.source?.endTime ?? "");
    const durationMs =
      Number.isFinite(start) && Number.isFinite(end) && end >= start
        ? end - start
        : null;
    const toolNames = (step.executions ?? [])
      .map((execution) => execution.name)
      .filter(Boolean);
    const textPreview = normalizeAssistPreviewText(
      actualOutputText(step.models?.[0]),
    );
    const handoffPreview = (step.executions ?? [])
      .map((execution) => {
        const raw = execution.record?.output;
        if (raw == null) return "";
        // 先抽正文，再解开嵌套 JSON 字符串，避免 \\\" 多层转义
        const readable = normalizeAssistPreviewText(
          contentText(raw).trim() || recordText(raw),
        );
        if (!readable) return "";
        const toolName = String(execution.name || "").trim();
        return toolName ? `${toolName}: ${readable}` : readable;
      })
      .filter(Boolean)
      .join(" | ");
    const errorCount = (step.ids ?? []).filter((id) => {
      const level = byId.get(id)?.level;
      return level === "ERROR" || level === "WARNING";
    }).length;
    return {
      index: index + 1,
      positionKey: step.key,
      kind: String(step.kind ?? ""),
      name: toolNames[0] || step.rawName || step.title || `步骤 ${index + 1}`,
      durationMs,
      errorCount,
      toolNames,
      textPreview,
      handoffPreview,
    };
  });
}

function seconds(position: WorkspacePosition) {
  const start = Date.parse(position.source?.startTime),
    end = Date.parse(position.source?.endTime ?? "");
  return Number.isFinite(start) && Number.isFinite(end) && end >= start
    ? ((end - start) / 1000).toFixed(2) + " s"
    : "耗时未记录";
}
