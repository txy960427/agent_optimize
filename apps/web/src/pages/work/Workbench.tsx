import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { apiUrl } from "../../api/base";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  Database,
  Download,
  FileJson2,
  FileSearch,
  GitBranch,
  Layers3,
  Quote,
  RefreshCw,
  Save,
  Search,
  Sparkles,
} from "lucide-react";
import {
  type Answer,
  type Criterion,
  type Investigation,
  type Observation,
  type PhaseNumber,
  type Verdict,
  decisionNodes,
  deriveDecision,
  issueBriefOf,
  numerals,
  objectById,
  phaseNames,
} from "../../domain/data";
import { keepAnswersBefore, practiceState } from "../../domain/practice";
import {
  type RealTrace,
  loadTrace,
  localTime,
  mappingFor,
  recordLocation,
  recordText,
  useTrace,
} from "../../api/realData";
import { RecordReader, type Reference } from "./RecordReader";
import { MappingEditor, RunTimeline } from "./RunTimeline";
import {
  Badge,
  Button,
  downloadFile,
  Empty,
  Notice,
  Segments,
  VerdictOptions,
} from "../../components/ui";
import { DecisionDiagram } from "../learn/DecisionExplorer";
type Props = {
  inv: Investigation;
  update: (patch: Partial<Investigation>) => void;
  go: (path: string) => void;
  onLearn: (course: string) => void;
  saved: "saved" | "saving" | "error";
  notify: (message: string) => void;
};
const stages = ["拆解运行", "定位偏差", "核对输入", "判断方向", "排查记录"];
const criteria: { id: Criterion; name: string; question: string }[] = [
  {
    id: "complete",
    name: "齐全",
    question: "本次决策所需的任务、约束、历史、状态与反馈，是否进入实际输入？",
  },
  {
    id: "precise",
    name: "精准",
    question: "内容是否正确、相关且保留必要细节？有无失效、冗余或干扰？",
  },
  {
    id: "consistent",
    name: "一致",
    question: "关键事实、规则与状态是否衔接，是否使用当前有效信息？",
  },
];
const labels: Record<string, string> = {
  yes: "满足",
  no: "不满足",
  unknown: "证据不足",
  na: "不适用",
  "": "未判断",
};
function ReadState({ error, retry }: { error: string; retry: () => void }) {
  return (
    <main id="main" tabIndex={-1} className="real-workspace">
      <Empty title={error ? "无法读取这条实际轨迹" : "正在读取实际轨迹"}>
        {error || "按Trace ID读取本地导出，保留原始输入输出。"}
      </Empty>
      {error && (
        <Button variant="secondary" onClick={retry}>
          <RefreshCw size={15} />
          重新读取
        </Button>
      )}
    </main>
  );
}
function SourceDetails({
  trace,
  inv,
}: {
  trace: RealTrace;
  inv: Investigation;
}) {
  return (
    <details className="rw-source-details">
      <summary>
        <Database size={14} />
        来源、映射与修改记录
        <ChevronDown size={14} />
      </summary>
      <dl>
        <dt>来源</dt>
        <dd>{trace.source.platform === "内网 Langfuse v4 API" ? "内网Langfuse · 实时只读" : "本地Langfuse导出 · 非实时"}</dd>
        <dt>Trace</dt>
        <dd>{trace.id}</dd>
        <dt>Session</dt>
        <dd>{trace.sessionId || "未记录"}</dd>
        <dt>来源文件</dt>
        <dd>
          {trace.source.origins
            .map((o) => `${o.file} · 数组位置 ${o.index}`)
            .join("\n")}
        </dd>
        <dt>内容指纹</dt>
        <dd>{trace.source.fingerprint}</dd>
        <dt>映射</dt>
        <dd>
          {trace.mapping.version} ·{" "}
          {inv.mappingConfirmed ? "已人工确认" : "待人工核对"}
        </dd>
        <dt>原始记录</dt>
        <dd>
          导出声明 {trace.source.observationCount ?? "未声明"} 条 / 实际读取{" "}
          {trace.observations.length} 条
        </dd>
      </dl>
      <a
        href={apiUrl(`/api/local-data/traces/${encodeURIComponent(trace.id)}/raw`)}
        download={`trace-${trace.id}.json`}
      >
        <Download size={14} />
        下载原始Trace JSON
      </a>
      {inv.history.length > 0 && (
        <div className="rw-history">
          {inv.history.map((item, index) => (
            <p key={index}>{item}</p>
          ))}
        </div>
      )}
    </details>
  );
}
function NoAssistance() {
  return (
    <div className="rw-assistance-unavailable">
      <Button variant="secondary" disabled title="当前没有配置真实LLM辅助服务">
        <Sparkles size={15} />
        LLM辅助 · 尚未配置
      </Button>
      <p>可继续人工核对；不会使用预设意见代替实际分析。</p>
    </div>
  );
}
function invalidate(
  inv: Investigation,
  reason: string,
): Partial<Investigation> {
  return {
    verdicts: { complete: "", precise: "", consistent: "" },
    notes: { complete: "", precise: "", consistent: "" },
    answers: {},
    decisionNotes: {},
    reviewRequired: true,
    history: [
      ...inv.history,
      reason +
        "；原判断：" +
        JSON.stringify({
          verdicts: inv.verdicts,
          notes: inv.notes,
          answers: inv.answers,
          decisionNotes: inv.decisionNotes,
        }),
    ],
  };
}
function Comparison({ ids }: { ids: string[] }) {
  const [records, setRecords] = useState<RealTrace[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    Promise.all(ids.map((id) => loadTrace(id)))
      .then((rows) => {
        if (current) setRecords(rows);
      })
      .catch((reason) => {
        if (current) setError(reason.message);
      });
    return () => {
      current = false;
    };
  }, [ids.join("|")]);
  return (
    <div className="rw-comparison">
      {error ? (
        <Notice tone="warning">{error}</Notice>
      ) : (
        records.map((trace) => (
          <article key={trace.id}>
            <header>
              <strong>{localTime(trace.startTime, true)}</strong>
              <code>{trace.id}</code>
            </header>
            <h4>输入摘要</h4>
            <p>{trace.input || "未提取到文本"}</p>
            <h4>回复摘要</h4>
            <p>{trace.output || "未提取到文本"}</p>
            <a
              href={apiUrl(`/api/local-data/traces/${encodeURIComponent(trace.id)}/raw`)}
              download={`trace-${trace.id}.json`}
            >
              下载该对照的完整原文
            </a>
          </article>
        ))
      )}
    </div>
  );
}
export function Workbench(props: Props) {
  const { trace, error, retry } = useTrace(props.inv.traceId);
  if (!trace) return <ReadState error={error} retry={retry} />;
  if (props.inv.stage >= 4) return <LoadedFindings {...props} trace={trace} />;
  return <LoadedWorkbench {...props} trace={trace} />;
}
function LoadedWorkbench({
  trace,
  inv,
  update,
  go,
  onLearn,
  saved,
  notify,
}: Props & { trace: RealTrace }) {
  const [formError, setFormError] = useState("");
  const [decisionChoice, setDecisionChoice] = useState<Answer | "">("");
  const [decisionNote, setDecisionNote] = useState("");
  const [picker, setPicker] = useState(false);
  const [compare, setCompare] = useState(false);
  const map = mappingFor(trace, inv);
  const loop = map.loops.find((l) => l.index === inv.loop) ?? map.loops[0];
  const models = trace.observations.filter((o) => o.type === "GENERATION");
  const primaryIds = new Set(
    map.loops.flatMap(
      (l) =>
        l.modelIds ??
        l.phaseRecords[3]?.filter((id) => models.some((m) => m.id === id)) ??
        [],
    ),
  );
  const targetModel =
    models.find((o) => o.id === inv.modelObservationId) ??
    models.find((o) =>
      (loop?.modelIds ?? loop?.phaseRecords[3] ?? []).includes(o.id),
    );
  const phaseIds =
    inv.phase === 1
      ? map.requestIds
      : inv.phase === 6
        ? map.deliveryIds
        : (loop?.phaseRecords[inv.phase] ?? []);
  const selected =
    inv.stage === 2
      ? targetModel
      : (trace.observations.find((o) => o.id === inv.observationId) ??
        (inv.phase === 3
          ? trace.observations.find(
              (o) => phaseIds.includes(o.id) && o.type === "GENERATION",
            )
          : undefined) ??
        (inv.phase === 1 || inv.phase === 6
          ? undefined
          : trace.observations.find((o) => o.id === phaseIds[0])));
  const boundary =
    !selected && (inv.phase === 1 || inv.phase === 6)
      ? {
          field: inv.phase === 1 ? ("input" as const) : ("output" as const),
          value: inv.phase === 1 ? trace.rawInput : trace.rawOutput,
        }
      : undefined;
  const location = selected ? recordLocation(trace, inv, selected.id) : null;
  const sourceTitle =
    inv.stage === 2
      ? "本次核对的模型输入"
      : boundary
        ? "Trace外层"
        : location
          ? `循环 ${location.loop} · ${numerals[location.phase]} ${phaseNames[location.phase]}`
          : "待分类原始记录";
  const derived = deriveDecision(inv.verdicts, inv.answers, inv.location?.entry);
  const node = decisionNodes.find((n) => n.id === derived.current);
  const changedSource =
    !!inv.sourceFingerprint &&
    inv.sourceFingerprint !== trace.source.fingerprint;
  const keyword = useDeferredValue(inv.keyword.trim().toLowerCase());
  const hits = useMemo(
    () =>
      keyword
        ? trace.observations.flatMap((o) => {
            for (const [field, value] of [
              ["name", o.name],
              ["input", o.input],
              ["output", o.output],
              ["statusMessage", o.statusMessage],
            ] as const) {
              const text = recordText(value);
              const at = text.toLowerCase().indexOf(keyword);
              if (at >= 0)
                return [
                  {
                    record: o,
                    field,
                    snippet:
                      (at > 50 ? "…" : "") +
                      text.slice(
                        Math.max(0, at - 50),
                        at + keyword.length + 100,
                      ),
                  },
                ];
            }
            return [];
          })
        : [],
    [trace, keyword],
  );
  const checkKey = selected
    ? `observation:${selected.id}`
    : `trace:${trace.id}:${boundary?.field ?? inv.phase}`;
  const check = inv.checks[checkKey];
  useEffect(() => {
    setDecisionChoice("");
    setDecisionNote("");
    setFormError("");
  }, [derived.current, inv.stage]);
  function pick(id: string, index: number, phase: PhaseNumber) {
    update({ loop: index, phase, observationId: id || undefined });
    setPicker(false);
  }
  function selectRecord(id: string) {
    const where = recordLocation(trace, inv, id);
    update({ observationId: id, ...(where ?? {}) });
  }
  function reference(ref: Reference) {
    const refs = inv.references ?? [];
    const next = refs.some((r) => r.path === ref.path) ? refs : [...refs, ref];
    const text = `[${ref.path}]`;
    if (inv.stage === 2) {
      const criterion =
        criteria.find((c) => inv.verdicts[c.id] !== "yes")?.id ?? "complete";
      update({
        references: next,
        notes: {
          ...inv.notes,
          [criterion]: [inv.notes[criterion], text].filter(Boolean).join("\n"),
        },
      });
    } else if (inv.stage === 3) {
      update({ references: next });
      setDecisionNote((previous) =>
        [previous, text].filter(Boolean).join("\n"),
      );
    } else
      update({
        references: next,
        checks: {
          ...inv.checks,
          [checkKey]: {
            verdict: check?.verdict ?? "",
            note: [check?.note, text].filter(Boolean).join("\n"),
          },
        },
      });
    notify("已引用原始字段，未提交判断");
  }
  function saveCheck(value: Verdict) {
    update({
      checks: {
        ...inv.checks,
        [checkKey]: { verdict: value, note: check?.note ?? "" },
      },
    });
  }
  function continueLocation() {
    if (!inv.expected.trim()) {
      setFormError("请先写明本次期望表现，才能对照实际记录判断。");
      return;
    }
    if (!check?.verdict) {
      setFormError("请判断当前位置是否符合预期，也可以选择证据不足。");
      return;
    }
    if (check.verdict !== "yes" && !check.note.trim()) {
      setFormError("请记录观察到的偏差或缺少的证据。");
      return;
    }
    const model =
      selected?.type === "GENERATION"
        ? selected
        : models.find((m) =>
            (loop?.modelIds ?? loop?.phaseRecords[3] ?? []).includes(m.id),
          );
    const different =
      !!inv.modelObservationId && inv.modelObservationId !== model?.id;
    update({
      ...(different ? invalidate(inv, "切换了待核对模型调用") : {}),
      candidateLoops:
        check.verdict === "no"
          ? [...new Set([...inv.candidateLoops, inv.loop])]
          : inv.candidateLoops,
      modelObservationId: model?.id,
      stage: 2,
      phase: 3,
    });
    setFormError("");
  }
  function selectModel(id: string) {
    if (id === targetModel?.id) return;
    const where = recordLocation(trace, inv, id);
    update({
      ...invalidate(inv, "用户更换了待核对模型调用"),
      modelObservationId: id,
      ...(where ?? {}),
      observationId: id,
    });
  }
  function criterion(id: Criterion, value: Verdict) {
    const hasDownstream = Object.keys(inv.answers).length > 0;
    update({
      verdicts: { ...inv.verdicts, [id]: value },
      ...(hasDownstream && value !== inv.verdicts[id]
        ? {
            answers: {},
            decisionNotes: {},
            reviewRequired: true,
            history: [
              ...inv.history,
              "修改输入判据，下游需复核；原路径：" +
                JSON.stringify({
                  answers: inv.answers,
                  notes: inv.decisionNotes,
                }),
            ],
          }
        : {}),
    });
  }
  function submitInput() {
    if (criteria.some((c) => !inv.verdicts[c.id])) {
      setFormError("请完成三项判断，材料不足时选择证据不足。");
      return;
    }
    if (
      (!targetModel || targetModel.input == null) &&
      criteria.some((c) => inv.verdicts[c.id] === "yes")
    ) {
      setFormError(
        "没有可回查的模型输入，不能将对应标准提交为满足。请保留证据缺口。",
      );
      return;
    }
    const missing = criteria.find(
      (c) => inv.verdicts[c.id] !== "yes" && !inv.notes[c.id].trim(),
    );
    if (missing) {
      setFormError("请说明“" + missing.name + "”的偏差或缺口。");
      return;
    }
    update({
      stage: 3,
      reviewRequired: false,
      modelObservationId: targetModel?.id,
    });
    setFormError("");
  }
  function submitDecision() {
    if (!node || !decisionChoice) {
      setFormError("请选择当前问题的答案。");
      return;
    }
    if (decisionChoice !== "yes" && !decisionNote.trim()) {
      setFormError("请写明判断依据、适用边界或缺少的信息。");
      return;
    }
    update({
      answers: { ...inv.answers, [node.id]: decisionChoice },
      decisionNotes: { ...inv.decisionNotes, [node.id]: decisionNote },
      reviewRequired: false,
    });
    setFormError("");
  }
  function stage(value: number) {
    setFormError("");
    update({ stage: value });
    if (value === 4) go(`/findings/${inv.id}`);
  }
  return (
    <main id="main" tabIndex={-1} className="real-workspace">
      <header className="rw-page-heading">
        <div>
          <a href="#/cases">
            <ArrowLeft size={14} />
            返回会话列表
          </a>
          <h1>{inv.symptom || trace.input || trace.name}</h1>
          <p>
            <code>{trace.id}</code>
            <span>{localTime(trace.startTime)}</span>
          </p>
        </div>
        <div>
          <Badge tone="green">导出实录</Badge>
          <span className={`rw-save ${saved}`}>
            {saved === "error" ? (
              <AlertTriangle size={14} />
            ) : (
              <Check size={14} />
            )}{" "}
            {saved === "error" ? "保存失败" : "本机已保存"}
          </span>
          <Button
            variant="secondary"
            onClick={() => onLearn(inv.stage < 2 ? "runtime" : "context")}
          >
            <BookOpen size={15} />
            查看方法
          </Button>
        </div>
      </header>
      <div className="rw-stage-bar">
        <label>
          <GitBranch size={17} />
          <span>当前阶段</span>
          <select
            aria-label="切换排查阶段"
            value={inv.stage}
            onChange={(e) => stage(Number(e.target.value))}
          >
            {stages.map((s, i) => (
              <option value={i} key={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <div>
          <span>
            {trace.observations.length} 条实际记录 · {map.loops.length} 次主循环
            {inv.mappingConfirmed ? " · 映射已确认" : " · 映射待核对"}
          </span>
          {inv.stage > 0 && (
            <button onClick={() => stage(inv.stage - 1)}>
              <ArrowLeft size={14} />
              返回上一阶段
            </button>
          )}
        </div>
      </div>
      {changedSource && (
        <Notice tone="warning">
          这条Trace的来源内容已变化，原判断需要复核。
          <Button
            variant="secondary"
            onClick={() =>
              update({
                ...invalidate(inv, "采用更新后的Trace导出"),
                sourceFingerprint: trace.source.fingerprint,
                sourceVersion: trace.source.version,
              })
            }
          >
            核对后采用当前来源
          </Button>
        </Notice>
      )}
      {inv.reviewRequired && !changedSource && (
        <Notice tone="warning">
          上游依据或映射已修改，原判断已记入历史。请核对后重新提交。
        </Notice>
      )}
      {inv.stage === 0 ? (
        <>
          <section className="rw-stage-intro">
            <div>
              <h2>把运行拆开，保留每一条原始记录。</h2>
              <p>
                按主模型节点生成循环草稿；辅助调用、容器与待分类记录不会丢失。
              </p>
            </div>
            <Button
              onClick={() =>
                update({
                  mappingConfirmed: true,
                  stage: 1,
                  reviewRequired: false,
                })
              }
            >
              确认拆解，开始定位
              <ArrowRight size={15} />
            </Button>
          </section>
          <div className="rw-breakdown">
            <RunTimeline trace={trace} inv={inv} update={update} />
            <section className="rw-evidence">
              <header className="rw-evidence-title">
                <span>{sourceTitle}</span>
                <h2>
                  {boundary ? "Trace边界原文" : (selected?.name ?? "环节原文")}
                </h2>
              </header>
              <RecordReader
                record={selected}
                boundary={boundary}
                traceId={trace.id}
                notify={notify}
              />
              <MappingEditor
                trace={trace}
                inv={inv}
                recordId={selected?.id}
                update={update}
              />
              <details className="rw-mapping-notes">
                <summary>拆解依据与已知缺口</summary>
                <ul>
                  {trace.mapping.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </details>
              <SourceDetails trace={trace} inv={inv} />
            </section>
          </div>
        </>
      ) : (
        <div className="rw-analysis">
          <section className="rw-evidence">
            <header className="rw-evidence-title">
              <div>
                <span>{sourceTitle}</span>
                <h2>
                  {inv.stage === 2
                    ? "实际模型调用"
                    : (selected?.name ?? "原始执行记录")}
                </h2>
              </div>
              <button
                className="rw-record-picker-button"
                onClick={() => setPicker(!picker)}
                aria-expanded={picker}
              >
                <Layers3 size={15} />
                选择记录
                <ChevronDown size={14} />
              </button>
            </header>
            {picker && (
              <div className="rw-record-picker">
                <RunTimeline
                  trace={trace}
                  inv={inv}
                  update={update}
                  onPick={pick}
                />
              </div>
            )}
            {inv.stage === 2 ? (
              <div className="rw-model-picker">
                <label>
                  核对哪次模型调用
                  <select
                    aria-label="选择待核对模型调用"
                    value={targetModel?.id ?? ""}
                    onChange={(e) => selectModel(e.target.value)}
                  >
                    {!targetModel && (
                      <option value="">请选择实际模型调用</option>
                    )}
                    <optgroup label="主循环内的模型调用">
                      {models
                        .filter((m) => primaryIds.has(m.id))
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {recordLocation(trace, inv, m.id)?.loop
                              ? "循环 " +
                                recordLocation(trace, inv, m.id)!.loop +
                                " · "
                              : ""}
                            {m.name} · {m.id}
                          </option>
                        ))}
                    </optgroup>
                    <optgroup label="辅助或待分类模型调用">
                      {models
                        .filter((m) => !primaryIds.has(m.id))
                        .map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name} · {m.id}
                          </option>
                        ))}
                    </optgroup>
                  </select>
                </label>
                {targetModel && (
                  <span>
                    {String(
                      targetModel.model ??
                        targetModel.metadata?.ls_model_name ??
                        "模型名未记录",
                    )}
                  </span>
                )}
              </div>
            ) : (
              <label className="rw-observation-picker">
                原始记录
                <select
                  aria-label="选择原始Observation"
                  value={selected?.id ?? ""}
                  onChange={(e) => selectRecord(e.target.value)}
                >
                  <option value="" disabled>
                    选择原始记录
                  </option>
                  {trace.observations.map((o) => (
                    <option value={o.id} key={o.id}>
                      {o.name} · {o.type} · {o.id}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <RecordReader
              key={(selected?.id ?? "empty") + inv.stage}
              record={selected}
              boundary={boundary}
              traceId={trace.id}
              onReference={reference}
              notify={notify}
            />
            {inv.contrastIds.length > 0 && (
              <div className="rw-contrast">
                <button
                  onClick={() => setCompare(!compare)}
                  aria-expanded={compare}
                >
                  查看关联Trace对照 <Badge>{inv.contrastIds.length}</Badge>
                  <ChevronDown size={15} />
                </button>
                {compare && <Comparison ids={inv.contrastIds} />}
              </div>
            )}
            <SourceDetails trace={trace} inv={inv} />
          </section>
          <aside className="rw-task">
            <header>
              <h2>{stages[inv.stage]}</h2>
              <p>
                {inv.stage === 1
                  ? "选择一个定位入口，对照实际记录与任务预期。"
                  : inv.stage === 2
                    ? "逐项判断，保留每一项的依据与未决问题。"
                    : "按照已核对的条件，形成待验证的优化方向。"}
              </p>
            </header>
            {inv.stage === 1 ? (
              <>
                <Segments
                  label="定位方法"
                  value={inv.method}
                  onChange={(value) =>
                    update({ method: value as Investigation["method"] })
                  }
                  items={[
                    { id: "keyword", label: "关键词" },
                    { id: "status", label: "异常状态" },
                    { id: "compare", label: "从头对比" },
                  ]}
                />
                {inv.method === "keyword" ? (
                  <div className="rw-method">
                    <label>
                      当前Trace内检索
                      <div className="rw-inline-search">
                        <Search size={15} />
                        <input
                          aria-label="当前Trace关键词"
                          value={inv.keyword}
                          onChange={(e) => update({ keyword: e.target.value })}
                          placeholder="状态字段、工具名、参数或用户原话"
                        />
                      </div>
                    </label>
                    {keyword && (
                      <div className="rw-hits">
                        <p>
                          {hits.length} 条记录命中
                          {hits.length > 40 ? "，先显示40条" : ""}
                        </p>
                        {hits.slice(0, 40).map((hit) => (
                          <button
                            key={hit.record.id}
                            onClick={() => selectRecord(hit.record.id)}
                          >
                            <strong>
                              {hit.record.name}
                              <small>{hit.field}</small>
                            </strong>
                            <span>{hit.snippet}</span>
                          </button>
                        ))}
                        {!hits.length && (
                          <p>当前导出的这条Trace没有匹配，未扫描其他Trace。</p>
                        )}
                      </div>
                    )}
                  </div>
                ) : inv.method === "status" ? (
                  <div className="rw-method rw-hits">
                    {trace.observations
                      .filter((o) => ["ERROR", "WARNING"].includes(o.level))
                      .map((o) => (
                        <button key={o.id} onClick={() => selectRecord(o.id)}>
                          <strong>
                            {o.name}
                            <Badge tone={o.level === "ERROR" ? "red" : "amber"}>
                              {o.level}
                            </Badge>
                          </strong>
                          <span>
                            {o.statusMessage ||
                              "请回查该记录输入、输出与上下游。"}
                          </span>
                        </button>
                      ))}
                    {!trace.observations.some((o) =>
                      ["ERROR", "WARNING"].includes(o.level),
                    ) && (
                      <Notice>
                        可见记录未出现ERROR或WARNING。业务不符合预期时，继续用关键词或从头对比。
                      </Notice>
                    )}
                  </div>
                ) : (
                  <div className="rw-method">
                    <p>
                      先明确任务应达到的状态，再按实际记录检查首次可见偏差。时间顺序不等于因果关系。
                    </p>
                    <div className="rw-compare-cycles">
                      {map.loops.map((l) => (
                        <button
                          key={l.id}
                          onClick={() =>
                            pick(
                              l.modelIds?.[0] ?? l.phaseRecords[3]?.[0] ?? "",
                              l.index,
                              3,
                            )
                          }
                        >
                          循环 {l.index}
                          <ArrowRight size={13} />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <label className="rw-field">
                  本次期望表现
                  <textarea
                    rows={3}
                    value={inv.expected}
                    onChange={(e) => update({ expected: e.target.value })}
                    placeholder="用户希望完成什么？有哪些业务条件和约束？"
                  />
                </label>
                <section className="rw-current-check">
                  <h3>当前位置是否符合预期？</h3>
                  <code>
                    {selected?.id ?? `trace.${boundary?.field ?? "未选记录"}`}
                  </code>
                  <VerdictOptions
                    label="当前位置符合性"
                    value={check?.verdict ?? ""}
                    onChange={saveCheck}
                    labels={["符合", "不符合", "证据不足"]}
                  />
                  <textarea
                    aria-label="位置核对依据"
                    rows={3}
                    value={check?.note ?? ""}
                    onChange={(e) =>
                      update({
                        checks: {
                          ...inv.checks,
                          [checkKey]: {
                            verdict: check?.verdict ?? "",
                            note: e.target.value,
                          },
                        },
                      })
                    }
                    placeholder="写明偏差或缺口，也可引用左侧原文。"
                  />
                </section>
                <NoAssistance />
                <div className="rw-task-actions">
                  <Button onClick={continueLocation}>
                    确认位置，核对模型输入
                    <ArrowRight size={15} />
                  </Button>
                  <button
                    onClick={() => {
                      update({ noIssue: true, stage: 4 });
                      go(`/findings/${inv.id}`);
                    }}
                  >
                    暂未发现偏差，保存现状
                  </button>
                </div>
              </>
            ) : inv.stage === 2 ? (
              <>
                {!targetModel && (
                  <Notice tone="warning">
                    没有选中可用模型调用。可选择实际GENERATION记录，或保留证据不足。
                  </Notice>
                )}
                <div className="rw-criteria">
                  {criteria.map((c) => (
                    <section key={c.id}>
                      <h3>{c.name}</h3>
                      <p>{c.question}</p>
                      <VerdictOptions
                        label={c.name + "判断"}
                        value={inv.verdicts[c.id]}
                        onChange={(value) => criterion(c.id, value)}
                      />
                      <label>
                        {inv.verdicts[c.id] === "yes"
                          ? "备注（可选）"
                          : "判断依据或证据缺口"}
                        <textarea
                          aria-label={c.name + "依据"}
                          rows={2}
                          value={inv.notes[c.id]}
                          onChange={(e) =>
                            update({
                              notes: { ...inv.notes, [c.id]: e.target.value },
                            })
                          }
                          placeholder={
                            inv.verdicts[c.id] === "yes"
                              ? "可补充依据"
                              : "说明哪里不满足，或还缺什么。"
                          }
                        />
                      </label>
                    </section>
                  ))}
                </div>
                <p className="rw-common-model">
                  三项共用调用：<code>{targetModel?.id ?? "未选择"}</code>
                </p>
                <NoAssistance />
                <div className="rw-task-actions">
                  <Button onClick={submitInput}>
                    提交输入判断，选择优化方向
                    <ArrowRight size={15} />
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="rw-decision-history">
                  <span>已走过的判断</span>
                  {derived.path.map((p, index) => (
                    <button
                      key={p.id}
                      onClick={() => {
                        if (p.id === "D1") {
                          stage(2);
                          return;
                        }
                        const keep = derived.path
                          .slice(0, index)
                          .map((x) => x.id);
                        update({
                          answers: Object.fromEntries(
                            Object.entries(inv.answers).filter(([id]) =>
                              keep.includes(id),
                            ),
                          ),
                          reviewRequired: true,
                          history: [
                            ...inv.history,
                            "返回 " +
                              p.id +
                              " 复核；原路径：" +
                              JSON.stringify({
                                answers: inv.answers,
                                notes: inv.decisionNotes,
                              }),
                          ],
                        });
                      }}
                    >
                      <strong>
                        {p.id === "D1"
                          ? "模型输入"
                          : decisionNodes.find((n) => n.id === p.id)?.title}
                      </strong>
                      <small>{labels[p.answer]}</small>
                    </button>
                  ))}
                </div>
                <details className="rw-decision-graph">
                  <summary>
                    <GitBranch size={15} />
                    查看完整判断路线
                    <ChevronDown size={15} />
                  </summary>
                  <DecisionDiagram
                    current={derived.current ?? undefined}
                    selected={derived.path.map((p) => p.id)}
                    answers={Object.fromEntries(
                      derived.path.map((p) => [p.id, p.answer]),
                    )}
                    candidate={derived.candidate}
                    onPick={(id) => {
                      if (id === "D1") stage(2);
                    }}
                  />
                </details>
                {node ? (
                  <section className="rw-decision-question">
                    <h3>{node.title}</h3>
                    <p>{node.description}</p>
                    <VerdictOptions
                      label="当前决策答案"
                      value={decisionChoice}
                      onChange={setDecisionChoice}
                      labels={["是", "否", "证据不足"]}
                    />
                    {node.na && (
                      <label className="rw-na">
                        <input
                          type="radio"
                          checked={decisionChoice === "na"}
                          onChange={() => setDecisionChoice("na")}
                        />
                        本任务不适用此机制
                      </label>
                    )}
                    <label className="rw-field">
                      当前判断依据
                      <textarea
                        aria-label="决策依据"
                        value={decisionNote}
                        onChange={(e) => setDecisionNote(e.target.value)}
                        rows={4}
                        placeholder="记录实际依据、适用边界或缺少的信息。"
                      />
                    </label>
                    <NoAssistance />
                    <div className="rw-task-actions">
                      <Button onClick={submitDecision}>
                        保存此项判断
                        <ArrowRight size={15} />
                      </Button>
                    </div>
                  </section>
                ) : derived.candidate ? (
                  <section className="rw-candidate">
                    <GitBranch size={27} />
                    <h3>候选方向：{objectById(derived.candidate).name}</h3>
                    <p>
                      这是基于你当前答案形成的待验证方向，不代表根因已证实或改动已生效。
                    </p>
                    <Button onClick={() => stage(4)}>
                      整理排查记录
                      <ArrowRight size={15} />
                    </Button>
                  </section>
                ) : (
                  <section className="rw-candidate">
                    <FileSearch size={25} />
                    <h3>保留当前证据缺口</h3>
                    <p>
                      当前条件不足以形成候选方向，可补充后继续，也可保存进展。
                    </p>
                    <Button variant="secondary" onClick={() => stage(2)}>
                      返回输入核对
                    </Button>
                    <Button onClick={() => stage(4)}>保存待补充记录</Button>
                  </section>
                )}
              </>
            )}
            {formError && (
              <p className="rw-form-error" role="alert">
                {formError}
              </p>
            )}
            <details className="rw-pending">
              <summary>
                补充信息或记录缺口
                <ChevronDown size={14} />
              </summary>
              <textarea
                aria-label="待补信息"
                value={inv.pending}
                onChange={(e) => update({ pending: e.target.value })}
                rows={3}
                placeholder="还缺哪段日志、操作记录或业务约定？"
              />
            </details>
          </aside>
        </div>
      )}
    </main>
  );
}
export function Findings(props: Props) {
  const { trace, error, retry } = useTrace(props.inv.traceId);
  return trace ? (
    <LoadedFindings {...props} trace={trace} />
  ) : (
    <ReadState error={error} retry={retry} />
  );
}
function LoadedFindings({
  trace,
  inv,
  update,
  go,
  onLearn,
  saved,
  notify,
}: Props & { trace: RealTrace }) {
  const result = deriveDecision(inv.verdicts, inv.answers, inv.location?.entry, {
    gate: inv.gateAnswer || undefined,
    selectionFault: inv.selectionFault,
  });
  const brief = issueBriefOf(inv);
  const stale =
    inv.reviewRequired ||
    (!!inv.sourceFingerprint &&
      inv.sourceFingerprint !== trace.source.fingerprint);
  const candidate =
    !stale && result.candidate ? objectById(result.candidate) : null;
  const isPending = !candidate && !inv.noIssue && (result.pending || !result.candidate);
  const pending =
    inv.pending ||
    (isPending ? "当前证据或判断尚不完整，待继续核对。" : "");
  function back(stage: number) {
    update({ stage });
    go(`/work/${inv.id}`);
  }
  /** 返回核对：撤回最后一答，停在该节点重判，避免又被送回结案页。 */
  function backToReview(nodeId?: string) {
    const target = nodeId ?? result.path.at(-1)?.id;
    if (!target) {
      back(3);
      return;
    }
    if (target === "D1") {
      const practice = practiceState(inv);
      update({
        stage: 3,
        gateAnswer: "",
        answers: {},
        selectionFault: {},
        practice: {
          ...practice,
          rootSubmitted: false,
          gateDraft: inv.gateAnswer || undefined,
          gateNote: inv.decisionNotes.D1 || "",
          drafts: {},
          draftNotes: {},
        },
      });
      go(`/work/${inv.id}`);
      return;
    }
    const keep = keepAnswersBefore(inv, target);
    const practice = practiceState(inv);
    const last = result.path.find((item) => item.id === target);
    update({
      ...keep,
      stage: 3,
      practice: {
        ...practice,
        drafts: {
          ...(practice.drafts ?? {}),
          ...(last ? { [target]: last.answer } : {}),
        },
        draftNotes: {
          ...(practice.draftNotes ?? {}),
          [target]: inv.decisionNotes[target] || "",
        },
      },
    });
    go(`/work/${inv.id}`);
  }
  function exportSummary() {
    downloadFile(
      `agent-investigation-${inv.id}.md`,
      [
        "# 智能体调优排查记录",
        `数据：${trace.source.platform === "内网 Langfuse v4 API" ? "内网Langfuse实时只读查询" : "本地Langfuse实际导出（非实时）"}\n来源：${trace.sources.join("、")}\nTrace：${trace.id}\nSession：${trace.sessionId}\n内容指纹：${trace.source.fingerprint}\n映射：${trace.mapping.version} / ${inv.mappingConfirmed ? "已人工确认" : "待核对"}`,
        `## 问题与预期\n${brief || "未填写"}`,
        `## 当前方向\n${stale ? "上游已变更，需要复核" : (candidate?.name ?? (inv.noIssue ? "当前未发现明确偏差" : "待补材料（无优化对象）"))}\n${candidate ? "单一候选尚未验证。" : "本期不生成优化对象。"}`,
        `## 总问\n${inv.gateAnswer ? labels[inv.gateAnswer] : "未提交"}`,
        `## 决策路径\n${result.path.map((p) => `${p.id}：${labels[p.answer]}\n${inv.decisionNotes[p.id] ?? ""}`).join("\n")}`,
        `## 原文引用\n${(inv.references ?? []).map((r) => r.path).join("\n") || "尚未添加"}`,
        `## 待补充\n${pending || "未新增待补项"}`,
        `## 验证计划\n${inv.verification}`,
        `## 实际验证结果\n${inv.verificationResult || "尚未记录，不代表已执行验证。"}`,
      ].join("\n\n"),
    );
    notify("已导出包含实际来源与人工判断的摘要");
  }
  return (
    <main id="main" tabIndex={-1} className="real-findings">
      <header className="rw-page-heading">
        <div>
          <a href="#/cases">
            <ArrowLeft size={14} />
            返回轨迹列表
          </a>
          <h1>记录与验证</h1>
          <p>
            <code>{trace.id}</code>
            <span>{localTime(trace.startTime)}</span>
          </p>
        </div>
        <div>
          <Badge tone="green">导出实录</Badge>
          <Button variant="secondary" onClick={exportSummary}>
            <Download size={15} />
            导出摘要
          </Button>
        </div>
      </header>
      <div className="rf-status">
        <Badge
          tone={stale || pending ? "amber" : candidate ? "green" : "neutral"}
        >
          {stale
            ? "待复核"
            : candidate
              ? "形成候选 · 尚待验证"
              : inv.noIssue
                ? "暂未发现偏差"
                : "待补充"}
        </Badge>
        <span>
          {saved === "error" ? "本机保存失败" : "判断与笔记已保存在本机"}
        </span>
      </div>
      <div className="rf-layout">
        <div>
          <section className="rf-section">
            <h2>问题与预期</h2>
            <p className="rf-brief">{brief || "尚未填写，可返回定位阶段补充。"}</p>
          </section>
          <section className="rf-section">
            <h2>{candidate ? "候选优化方向" : "结案"}</h2>
            {candidate ? (
              <>
                <h3>{candidate.name}</h3>
                <p>{candidate.purpose}</p>
                <p>
                  依据来自本次人工提交的输入核对与决策路线；本期只收敛单一候选，需通过后续验证确认。
                </p>
                <button
                  className="text-button"
                  onClick={() => onLearn(candidate.course)}
                >
                  查看对应方法
                  <ArrowRight size={14} />
                </button>
              </>
            ) : (
              <Notice>
                {stale
                  ? "内容指纹与当前 Trace 不一致，请人工复核后再使用原判断。页面不会静默沿用文件中的原文。"
                  : inv.noIssue
                    ? "当前未发现明确偏差，保留实际检查范围，不强行归因。"
                    : `待补材料：不生成优化对象。${pending ? `缺项：${pending}` : "请写清还缺什么。"}`}
              </Notice>
            )}
          </section>
          <section className="rf-section">
            <h2>引用的原始记录</h2>
            {inv.references?.length ? (
              <ol className="rf-references">
                {inv.references.map((ref) => (
                  <li key={ref.path}>
                    <button
                      onClick={() => {
                        const where = recordLocation(
                          trace,
                          inv,
                          ref.observationId,
                        );
                        update({
                          stage: 1,
                          observationId: ref.observationId,
                          ...(where ?? {}),
                        });
                        go(`/work/${inv.id}`);
                      }}
                    >
                      <Quote size={15} />
                      <code>{ref.path}</code>
                      <ArrowRight size={14} />
                    </button>
                  </li>
                ))}
              </ol>
            ) : (
              <p>尚未添加原文引用。可返回工作台引用具体输入、输出或消息。</p>
            )}
          </section>
          <section className="rf-section">
            <h2>待补充与下一步验证</h2>
            <label className="rw-field">
              未决问题
              <textarea
                aria-label="编辑待补信息"
                value={inv.pending}
                onChange={(e) => update({ pending: e.target.value })}
                placeholder={pending || "可记录尚未解决的问题与所需材料"}
                rows={3}
              />
            </label>
            <label className="rw-field">
              验证计划
              <textarea
                aria-label="验证计划"
                value={inv.verification}
                onChange={(e) => update({ verification: e.target.value })}
                rows={4}
              />
            </label>
            <label className="rw-field">
              实际验证结果
              <textarea
                aria-label="实际验证结果"
                value={inv.verificationResult}
                onChange={(e) => update({ verificationResult: e.target.value })}
                placeholder="仅记录实际执行过的对照、回归和观察结果。"
                rows={4}
              />
            </label>
            <p>保存计划不代表验证已执行；候选改动需经过相应验证与审查。</p>
          </section>
          <div className="rf-actions">
            <Button onClick={() => backToReview()}>
              <RefreshCw size={15} />
              返回核对
            </Button>
            <Button variant="secondary" onClick={() => back(1)}>
              继续定位
            </Button>
          </div>
        </div>
        <aside>
          <section className="rf-section">
            <h2>人工判断</h2>
            <div className="rf-criterion">
              <button onClick={() => backToReview("D1")}>
                <strong>总问</strong>
                <Badge>
                  {inv.gateAnswer === "yes"
                    ? "是"
                    : inv.gateAnswer === "no"
                      ? "否"
                      : inv.gateAnswer === "unknown"
                        ? "证据不足"
                        : labels[inv.verdicts.complete] || "未提交"}
                </Badge>
              </button>
              <p>{inv.decisionNotes.D1 || inv.pending || "未记录备注"}</p>
            </div>
            <div className="rf-decision-path">
              {result.path.map((p) => (
                <button key={p.id} onClick={() => backToReview(p.id)}>
                  <span>
                    {p.id === "D1"
                      ? "本步模型输入是否齐全、精准、一致？"
                      : decisionNodes.find((n) => n.id === p.id)?.title}
                  </span>
                  <small>
                    {p.id === "D1" && p.answer === "yes"
                      ? "是"
                      : p.id === "D1" && p.answer === "no"
                        ? "否"
                        : labels[p.answer]}
                  </small>
                </button>
              ))}
            </div>
          </section>
          {trace.caseReferences.length > 0 && (
            <details className="rf-case-reference">
              <summary>
                随导出附带的参考分析
                <ChevronDown size={15} />
              </summary>
              <p>
                以下内容来自异常案例JSON附带的分析，文件未注明生成方式。它不是本站本次生成的结论，也不会自动写入你的判断。
              </p>
              {trace.caseReferences.map((c) => (
                <article key={c.id}>
                  <h3>{c.file}</h3>
                  <p>{c.summary}</p>
                  <pre>{recordText(c.analysis)}</pre>
                </article>
              ))}
            </details>
          )}
          <SourceDetails trace={trace} inv={inv} />
        </aside>
      </div>
    </main>
  );
}
