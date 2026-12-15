import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  CircleHelp,
  GitBranch,
  Network,
  Pause,
  Play,
  RotateCcw,
} from "lucide-react";
import {
  decisionNodes,
  decisionQuestionLabel,
  decisionSideJudgment,
  decisionTarget,
  deriveDecision,
  objectById,
  type Answer,
  type Criterion,
  type Verdict,
} from "../../domain/data";
import { usePlaybackVisibility, useReducedMotionPreference } from "../../components/usePlaybackVisibility";
import { evidence, names, outcomeIds } from "./decision-explorer-data";
import { DecisionDiagram } from "./DecisionDiagram";

export { DecisionDiagram } from "./DecisionDiagram";

const examples = [
  {
    id: "retrieval",
    title: "历史未取回",
    detail: "前文有设备号，本轮需要时没有取回。",
    answers: [
      ["D1", "no"],
      ["H1", "no"],
    ],
  },
  {
    id: "transfer",
    title: "取回后传递丢失",
    detail: "取回结果有设备号；后续传递丢失，其他检查未见异常。",
    answers: [
      ["D1", "no"],
      ["H1", "yes"],
      ["H2", "yes"],
      ["H3", "yes"],
      ["H4", "yes"],
    ],
  },
  {
    id: "model",
    title: "完整输入仍被忽略",
    detail: "正确设备号已经进入输入，模型在同类任务中仍反复忽略。",
    answers: [
      ["D1", "yes"],
      ["D2", "no"],
    ],
  },
] as const;
function routeFor(answers: Record<string, Answer>) {
  if (!answers.D1)
    return {
      path: [] as { id: string; answer: Answer }[],
      current: "D1" as string | null,
      candidate: null as string | null,
      pending: false,
    };
  const verdict: Verdict =
    answers.D1 === "yes" ? "yes" : answers.D1 === "no" ? "no" : "unknown";
  return deriveDecision(
    { complete: verdict, precise: verdict, consistent: verdict } as Record<
      Criterion,
      Verdict
    >,
    answers,
  );
}

export function DecisionExplorer({
  onLearn,
}: {
  onLearn: (id: string) => void;
}) {
  const reduced = useReducedMotionPreference();
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [inspected, setInspected] = useState("D1");
  const [exampleId, setExampleId] = useState("retrieval");
  const [playing, setPlaying] = useState(false);
  const [demoIndex, setDemoIndex] = useState<number | null>(null);
  const surface = useRef<HTMLDivElement>(null);
  const visible = usePlaybackVisibility(surface);
  const route = useMemo(() => routeFor(answers), [answers]);
  const example = examples.find((item) => item.id === exampleId)!;
  const selected = route.path.map((item) => item.id);
  const currentNode = decisionNodes.find((item) => item.id === inspected);
  const isOutcome = outcomeIds.includes(inspected);
  const object = objectById(inspected);
  const canAnswer = inspected === route.current || selected.includes(inspected);
  const pendingId = route.pending ? route.path.at(-1)?.id : undefined;
  useEffect(() => {
    if (!playing || reduced || !visible || demoIndex === null) return;
    const timer = window.setTimeout(() => {
      const [id] = example.answers[demoIndex];
      const next = Object.fromEntries(
        example.answers.slice(0, demoIndex + 1),
      ) as Record<string, Answer>;
      setAnswers(next);
      const derived = routeFor(next);
      setInspected(derived.current ?? derived.candidate ?? id);
      setDemoIndex(demoIndex + 1);
      if (demoIndex + 1 >= example.answers.length) setPlaying(false);
    }, 2700);
    return () => window.clearTimeout(timer);
  }, [playing, example, reduced, visible, demoIndex]);
  useEffect(() => {
    if (reduced) setPlaying(false);
  }, [reduced]);
  function reset() {
    setPlaying(false);
    setDemoIndex(null);
    setAnswers({});
    setInspected("D1");
  }
  function inspect(id: string) {
    setPlaying(false);
    setInspected(id);
  }
  function answerAt(id: string, answer: Answer) {
    const index = route.path.findIndex((item) => item.id === id);
    const keep = index >= 0 ? route.path.slice(0, index) : route.path;
    const next = {
      ...Object.fromEntries(keep.map((item) => [item.id, item.answer])),
      [id]: answer,
    };
    setPlaying(false);
    setDemoIndex(null);
    setAnswers(next);
    const derived = routeFor(next);
    setInspected(derived.current ?? derived.candidate ?? id);
  }
  function back() {
    const previous = route.path.at(-1);
    if (!previous) return;
    setPlaying(false);
    setDemoIndex(null);
    setAnswers(
      Object.fromEntries(
        route.path.slice(0, -1).map((item) => [item.id, item.answer]),
      ),
    );
    setInspected(previous.id);
  }
  return (
    <div ref={surface} className="decision-explorer">
      <div className="decision-explorer-toolbar">
        <div>
          <GitBranch size={17} />
          <strong>优化方向决策图</strong>
          <span>点击节点查依据，按答案走分支</span>
        </div>
        <button onClick={reset}>
          <RotateCcw size={14} />
          重新判断
        </button>
      </div>
      <div className="decision-example-bar">
        <label>
          设备号情境
          <select
            aria-label="设备号示例情境"
            value={exampleId}
            onChange={(event) => {
              reset();
              setExampleId(event.target.value);
            }}
          >
            {examples.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>
        </label>
        <p>{example.detail}</p>
        <button
          disabled={!!reduced}
          onClick={() => {
            if (playing) {
              setPlaying(false);
              return;
            }
            if (demoIndex === null || demoIndex >= example.answers.length) {
              setAnswers({});
              setInspected("D1");
              setDemoIndex(0);
            }
            setPlaying(true);
          }}
          aria-pressed={playing}
        >
          {playing ? <Pause size={14} /> : <Play size={14} />}{" "}
          {playing ? "暂停示例" : demoIndex !== null && demoIndex < example.answers.length ? "继续示例" : "演示这条路线"}
        </button>
      </div>
      <DecisionDiagram
        current={route.current ?? undefined}
        selected={selected}
        answers={answers}
        candidate={route.candidate}
        inspected={inspected}
        onPick={inspect}
        animate={playing && visible}
      />
      <div className="decision-path-history" aria-label="本次教学判断路线">
        <span>当前路线</span>
        {!route.path.length ? (
          <p>从输入三标准开始，每个答案决定下一分支。</p>
        ) : (
          route.path.map((item) => (
            <button key={item.id} onClick={() => inspect(item.id)}>
              <span>{decisionQuestionLabel(item.id)}</span>
              <strong>{names[item.answer]}</strong>
              <ArrowRight size={12} />
            </button>
          ))
        )}
        {route.candidate && (
          <button
            onClick={() => inspect(route.candidate!)}
            className="decision-path-candidate"
          >
            候选：{objectById(route.candidate).name}
          </button>
        )}
      </div>
      <section
        className={`decision-inspector ${isOutcome ? "inspector-outcome" : ""}`}
        aria-label="决策节点说明与判断"
        aria-live="polite"
      >
        <div className="decision-inspector-main">
          <div className="decision-inspector-heading">
            {isOutcome ? <Network size={22} /> : <CircleHelp size={22} />}
            <h3>
              {isOutcome
                ? `${route.candidate === inspected ? "候选方向" : "对象说明"}：${object.name}`
                : inspected === "D1"
                  ? "本次模型输入是否齐全、精准、一致？"
                  : inspected === "D2S"
                    ? decisionSideJudgment.title
                    : currentNode?.title}
            </h3>
          </div>
          {isOutcome ? (
            <>
              <p>{object.purpose}</p>
              <p>
                {route.candidate === inspected
                  ? "它是优先核查方向，改动效果还需要对照与回归验证。"
                  : "沿对应判断分支可到达此对象；查看节点不会改变当前判断。"}
              </p>
              {inspected === "model" && (
                <dl className="decision-model-directions">
                  <div>
                    <dt>基础能力不满足</dt>
                    <dd>比较模型选型与替换。</dd>
                  </div>
                  <div>
                    <dt>有能力，业务判断未对齐</dt>
                    <dd>评估业务训练与数据条件。</dd>
                  </div>
                  <div>
                    <dt>判断正确，资源成本受限</dt>
                    <dd>评估量化压缩并验证效果。</dd>
                  </div>
                </dl>
              )}
              <div className="decision-inspector-actions">
                {inspected === "model" && (
                  <button onClick={() => onLearn("model")}>
                    <BookOpen size={14} />
                    进入模型优化
                    <ArrowUpRight size={13} />
                  </button>
                )}
                <a href="#/guide?section=map">
                  查看对象地图
                  <ArrowUpRight size={13} />
                </a>
              </div>
            </>
          ) : (
            <>
              <p>
                {inspected === "D1"
                  ? "三项都满足才走“是”；任一不满足走“否”；材料不足可以先停下补充。"
                  : inspected === "D2S"
                    ? decisionSideJudgment.description
                    : currentNode?.description}
              </p>
              {inspected === "D2S" ? (
                <p className="decision-side-note">
                  本题不手工作答：模型判断答「否」时自动跑一次；判「是」只记一个次优化对象，主因仍是模型。
                </p>
              ) : (
                <div className="decision-answer-buttons">
                  {(["yes", "no", "unknown"] as Answer[]).map((answer) => (
                    <button
                      key={answer}
                      disabled={!canAnswer}
                      aria-pressed={answers[inspected] === answer}
                      onClick={() => answerAt(inspected, answer)}
                    >
                      {answer === "yes" ? (
                        <Check size={15} />
                      ) : answer === "unknown" ? (
                        <CircleHelp size={15} />
                      ) : (
                        <GitBranch size={15} />
                      )}
                      <span>{names[answer]}</span>
                    </button>
                  ))}
                </div>
              )}
              {!canAnswer && (
                <button
                  className="decision-return-current"
                  onClick={() =>
                    setInspected(route.current ?? pendingId ?? "D1")
                  }
                >
                  回到当前判断
                  <ArrowRight size={13} />
                </button>
              )}
            </>
          )}
          {pendingId === inspected && (
            <p className="decision-evidence-gap" role="status">
              证据不足：先补齐本项材料，再继续。当前不生成候选对象。
            </p>
          )}
        </div>
        <aside className="decision-evidence">
          <h4>{isOutcome ? "下一步验证" : "需要核对的材料"}</h4>
          <ul>
            {(isOutcome
              ? [
                  "尽量固定其他条件，验证当前步骤和完整任务。",
                  "检查新异常；无改善时回查归因，记录实际结果。",
                ]
              : (evidence[inspected] ?? [])
            ).map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </aside>
      </section>
      <div className="decision-explorer-footer">
        <button onClick={back} disabled={!route.path.length}>
          <ArrowLeft size={14} />
          退回上一项
        </button>
        <p>教学试走 · 情境取自总纲第6页；实际排查时，每个判断需有对应记录。</p>
      </div>
      <details className="decision-text-routes">
        <summary>查看文字判断路线</summary>
        <table className="simple-table">
          <thead>
            <tr>
              <th>判断问题</th>
              <th>是</th>
              <th>否</th>
            </tr>
          </thead>
          <tbody>
            {["D1", ...decisionNodes.map((item) => item.id)].map((id) => {
              const node = decisionNodes.find((item) => item.id === id);
              const targetName = (target: string) => {
                const bare = target.replace("@", "");
                if (bare === target && !target.startsWith("@")) {
                  return decisionQuestionLabel(target);
                }
                return objectById(bare).name;
              };
              return (
                <tr key={id}>
                  <th>{decisionQuestionLabel(id)}</th>
                  <td>
                    {targetName(
                      decisionTarget(id, "yes") ?? (node?.yes ?? "E1"),
                    )}
                  </td>
                  <td>
                    {id === "H3"
                      ? "Skill / 工具"
                      : targetName(id === "D1" ? "H1" : (node?.no ?? "H1"))}
                  </td>
                </tr>
              );
            })}
            <tr>
              <th>harness是否有优化空间（不占题号）</th>
              <td>记一个次优化对象（Prompt / Skill / 工具 / 记忆）</td>
              <td>不记；主因仍是模型</td>
            </tr>
          </tbody>
        </table>
      </details>
    </div>
  );
}
