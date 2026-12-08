import { useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  Controls,
  Handle,
  Position,
  MarkerType,
  BaseEdge,
  EdgeLabelRenderer,
  type EdgeProps,
  type Node,
  type NodeProps,
  type Edge,
  type ReactFlowInstance,
} from "@xyflow/react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  BrainCircuit,
  Check,
  CircleHelp,
  Database,
  FileText,
  GitBranch,
  Layers3,
  Network,
  Pause,
  Play,
  RotateCcw,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import {
  decisionNodes,
  decisionBranches,
  decisionQuestionIndex,
  decisionQuestionLabel,
  decisionQuestionLabelWrapped,
  decisionTarget,
  deriveDecision,
  objectById,
  type Answer,
  type Criterion,
  type Verdict,
} from "../../domain/data";
import { usePlaybackVisibility, useReducedMotionPreference } from "../../components/usePlaybackVisibility";
const questionIcons: Record<string, typeof BrainCircuit> = {
  D1: FileText,
  H1: Database,
  H2: FileText,
  H3: Layers3,
  H4: Wrench,
  D2: BrainCircuit,
  E1: ShieldCheck,
};
const outcomeIds = [
  "memory",
  "prompt",
  "skill",
  "tool",
  "model",
  "environment",
  "architecture",
];
const positions: Record<
  string,
  { x: number; y: number; w: number; h: number }
> = {
  D1: { x: 250, y: 8, w: 250, h: 78 },
  H1: { x: 12, y: 148, w: 236, h: 72 },
  H2: { x: 12, y: 272, w: 236, h: 72 },
  H3: { x: 12, y: 396, w: 236, h: 72 },
  H4: { x: 12, y: 520, w: 236, h: 72 },
  // 候选对象统一相对判断题偏下偏左，与 environment / model 同口径
  memory: { x: 320, y: 198, w: 148, h: 52 },
  prompt: { x: 320, y: 322, w: 148, h: 52 },
  skill: { x: 320, y: 446, w: 148, h: 52 },
  tool: { x: 320, y: 570, w: 148, h: 52 },
  E1: { x: 560, y: 148, w: 220, h: 72 },
  D2: { x: 560, y: 272, w: 220, h: 72 },
  model: { x: 550, y: 430, w: 200, h: 58 },
  // E1「否」落右侧偏下；两行短标题后收窄并左移
  environment: { x: 810, y: 230, w: 148, h: 64 },
  architecture: { x: 490, y: 668, w: 240, h: 58 },
};
// Conditions come from the same domain rules as the real workbench.
// Only connection ports belong to this diagram's presentation.
// H3 否有双出口：Skill（decisionBranches.no）与工具（selectionFault=tool）。
const pairs: [string, string, string, string, string][] = [
  ...decisionBranches.flatMap((node) =>
    (["yes", "no"] as const).map((answer) => {
      const target = node[answer].replace(/^@/, "");
      const harnessResult = node.id.startsWith("H") && answer === "no";
      const environmentNo = node.id === "E1" && answer === "no";
      const toolVerifyYes = node.id === "D2" && answer === "yes";
      const sourceHandle =
        node.id === "D1"
          ? answer
          : environmentNo
            ? "r"
            : answer === "yes" && node.id === "E1"
              ? "b"
              : toolVerifyYes
                ? "l"
                : harnessResult
                  ? "r"
                  : "b";
      const targetHandle =
        harnessResult ||
        environmentNo ||
        (node.id === "H4" && answer === "yes")
          ? "l"
          : toolVerifyYes
            ? "rt"
            : "t";
      const label =
        node.id === "H3" && answer === "no"
          ? "否·Skill"
          : toolVerifyYes
            ? "是，涉及工具调用时，核对执行"
            : answer === "yes"
              ? "是"
              : "否";
      return [node.id, target, label, sourceHandle, targetHandle] as [
        string,
        string,
        string,
        string,
        string,
      ];
    }),
  ),
  ["H3", "tool", "否·工具", "br", "tr"],
];
const evidence: Record<string, string[]> = {
  D1: [
    "本次模型调用的完整实际输入，保留角色、顺序与版本。",
    "对照任务要求，逐项核对齐全、精准、一致；历史中存在不等于本次已经收到。",
  ],
  H1: [
    "该步骤需要跨轮次使用哪些历史信息？",
    "核对记忆取回请求、返回原文与实际输入；已取回后丢失，继续查组装与状态传递。",
  ],
  H2: [
    "核对任务要求、规则、Skill说明原文和适用版本。",
    "说明是否清楚、完整并进入本次输入，不能只看配置页或摘要。",
  ],
  H3: [
    "对照Skill的适用条件、步骤与实际调用记录。",
    "检查选择、顺序与覆盖范围；没有调用不自动等于调用错误。",
  ],
  H4: [
    "核对工具请求参数、执行过程、返回结果和异常反馈。",
    "检查约定是否清楚，以及反馈是否正确进入后续处理。",
  ],
  E1: [
    "列执行所需权限、服务、配置与资源；对照请求、返回与报错。",
    "核可用、看影响；状态/错误是否表明条件问题影响了本步执行。",
  ],
  D2: [
    "在运行条件已核对的条件下，对照实际输入、模型回答、选用与调用参数。",
    "观察可重复表现；一次失败不足以决定训练或换模型。",
  ],
};
const names: Record<Answer, string> = {
  yes: "是",
  no: "否",
  unknown: "证据不足",
  na: "不适用",
};
type DiagramData = {
  label: string;
  outcome: boolean;
  current: boolean;
  visited: boolean;
  inspected: boolean;
  running: boolean;
  finding: boolean;
  tone: string;
};
type DiagramNode = Node<DiagramData>;
function DiagramNodeView({ id, data }: NodeProps<DiagramNode>) {
  const Icon = data.outcome
    ? ({
        model: BrainCircuit,
        environment: ShieldCheck,
        memory: Database,
        prompt: FileText,
        skill: Layers3,
        tool: Wrench,
      }[id] ?? Network)
    : (questionIcons[id] ?? CircleHelp);
  return (
    <div
      className={`decision-card ${data.outcome ? "decision-outcome" : "decision-question"} decision-tone-${data.tone} ${data.current ? "is-current" : ""} ${data.visited ? "is-visited" : ""} ${data.inspected ? "is-inspected" : ""} ${data.running ? "is-running" : ""} ${data.finding ? "is-finding" : ""}`}
    >
      <Icon size={17} />
      <div>
        <strong>{data.label}</strong>
        {data.outcome && (
          <span>{data.finding ? "待优化对象" : "候选 · 待验证"}</span>
        )}
      </div>
      {data.visited && !data.outcome && (
        <Check className="decision-card-check" size={13} />
      )}
      {data.finding ? <em className="decision-finding-badge">1</em> : null}
      <Handle type="target" position={Position.Top} id="t" />
      <Handle type="target" position={Position.Top} id="tr" style={{ left: "78%" }} />
      <Handle type="target" position={Position.Left} id="l" />
      <Handle type="target" position={Position.Right} id="rt" />
      {!data.outcome && (
        <>
          <Handle type="source" position={Position.Bottom} id="b" />
          <Handle type="source" position={Position.Right} id="r" />
          <Handle type="source" position={Position.Bottom} id="br" style={{ left: "100%" }} />
          <Handle type="source" position={Position.Left} id="l" />
          <Handle
            type="source"
            position={Position.Bottom}
            id="no"
            style={{ left: "30%" }}
          />
          <Handle
            type="source"
            position={Position.Bottom}
            id="yes"
            style={{ left: "70%" }}
          />
        </>
      )}
    </div>
  );
}
const nodeTypes = { decision: DiagramNodeView };
/** H3「否·工具」从判断框右下角出发，走 Skill 下方的空档，再从工具右上进入。不与「否·Skill」或 H4「否」共线。 */
function SelectionToolEdge(props: EdgeProps) {
  const laneY = props.sourceY + 18;
  const path = `M ${props.sourceX} ${props.sourceY} V ${laneY} H ${props.targetX} V ${props.targetY}`;
  const labelX = (props.sourceX + props.targetX) / 2;
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        style={props.style}
        markerEnd={props.markerEnd}
      />
      <EdgeLabelRenderer>
        <span
          className="decision-return-label"
          style={{
            transform: `translate(-50%,-100%) translate(${labelX}px,${laneY - 2}px)`,
          }}
        >
          {props.label}
        </span>
      </EdgeLabelRenderer>
    </>
  );
}
/** D2「是」回核 H4：从模型决策左侧拐到工具执行右侧，虚线标注「涉及工具调用时，核对执行」。 */
function ToolVerifyEdge(props: EdgeProps) {
  const midX = props.sourceX - 48;
  const midY = (props.sourceY + props.targetY) / 2;
  const path = `M ${props.sourceX} ${props.sourceY} H ${midX} V ${props.targetY} H ${props.targetX}`;
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        style={{
          ...props.style,
          strokeDasharray: "6 4",
        }}
        markerEnd={props.markerEnd}
      />
      <EdgeLabelRenderer>
        <span
          className="decision-return-label"
          style={{
            transform: `translate(-50%,-50%) translate(${midX - 8}px,${midY}px)`,
            maxWidth: 120,
            textAlign: "center",
            whiteSpace: "normal",
            lineHeight: 1.35,
          }}
        >
          {props.label}
        </span>
      </EdgeLabelRenderer>
    </>
  );
}
const edgeTypes = {
  selectionTool: SelectionToolEdge,
  toolVerify: ToolVerifyEdge,
};
type DiagramProps = {
  current?: string;
  selected?: string[];
  onPick?: (id: string) => void;
  answers?: Record<string, Answer>;
  /** H3 否时落 Skill 或工具；影响图上双否边点亮 */
  selectionFault?: "skill" | "tool" | "";
  candidate?: string | null;
  /** 已发现的待优化对象 id（叶子角标） */
  findings?: string[];
  inspected?: string;
  /** 级联进行中的节点 */
  running?: string;
  animate?: boolean;
  compact?: boolean;
  /** compact 下默认居中；诊断台用 start 避免右侧被裁切 */
  align?: "center" | "start";
};
export function DecisionDiagram({
  current,
  selected = [],
  onPick,
  answers = {},
  selectionFault = "",
  candidate,
  findings = [],
  inspected,
  running,
  animate = false,
  compact = false,
  align = "center",
}: DiagramProps) {
  const reduced = useReducedMotionPreference();
  const canvasRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<ReactFlowInstance<DiagramNode> | null>(null);
  const fitDiagram = () => {
    const instance = flowRef.current;
    const host = canvasRef.current;
    if (!instance || !host) return;
    // 先整图适配进视口；start 仅在有富余边距时左上轻推，绝不裁掉右侧/底部
    void instance.fitView({
      padding: compact ? 0.2 : 0.1,
      minZoom: 0.1,
      maxZoom: compact ? 0.78 : 1,
    }).then(() => {
      if (align !== "start") return;
      const currentNodes = instance.getNodes();
      if (!currentNodes.length) return;
      // Read measured dimensions from this canvas's internal node lookup.
      // External nodes may only carry CSS sizes; treating those as zero width
      // would incorrectly allow the start alignment to push results offscreen.
      const bounds = instance.getNodesBounds(currentNodes);
      const zoom = instance.getZoom();
      const pad = compact ? 36 : 16;
      const contentW = bounds.width * zoom;
      const contentH = bounds.height * zoom;
      const view = instance.getViewport();
      const x =
        contentW + pad * 2 < host.clientWidth ? pad - bounds.x * zoom : view.x;
      const y =
        contentH + pad * 2 < host.clientHeight ? pad - bounds.y * zoom : view.y;
      if (x !== view.x || y !== view.y) {
        instance.setViewport({ x, y, zoom });
      }
    });
  };
  useEffect(() => {
    if (!compact || !canvasRef.current) return;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fitDiagram);
    });
    observer.observe(canvasRef.current);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [compact, align]);
  const findingSet = useMemo(() => new Set(findings), [findings.join("|")]);
  const nodes: DiagramNode[] = useMemo(
    () =>
      Object.entries(positions).map(([id, s]) => {
        const index =
          compact && !outcomeIds.includes(id) ? decisionQuestionIndex(id) : null;
        const baseLabel = decisionQuestionLabelWrapped(id);
        const label =
          index != null ? `${index}. ${baseLabel}` : baseLabel;
        return {
          id,
          type: "decision",
          position: { x: s.x, y: s.y },
          style: { width: s.w, height: s.h },
          data: {
            label,
            outcome: outcomeIds.includes(id),
            current: id === current || id === candidate,
            visited: selected.includes(id) || findingSet.has(id),
            inspected: inspected === id,
            running: running === id,
            finding: findingSet.has(id),
            tone:
              id === "D1" || id === "D2" || id === "model"
                ? "violet"
                : id === "E1" || id === "environment"
                  ? "teal"
                  : "blue",
          },
          draggable: false,
          connectable: false,
          ariaLabel: `${outcomeIds.includes(id) ? "候选对象" : "判断问题"}：${label.replace(/\n/g, "")}，查看说明`,
        };
      }),
    [compact, current, selected.join("|"), candidate, inspected, running, findingSet],
  );
  const edges: Edge[] = useMemo(
    () =>
      pairs.map(([source, target, label, sourceHandle, targetHandle]) => {
        const answer = answers[source];
        let next =
          source === "H3" && answer === "no"
            ? selectionFault === "tool"
              ? "@tool"
              : "@skill"
            : decisionTarget(source, answer);
        const active =
          next === target ||
          next === "@" + target ||
          (!answer &&
            selected.includes(source) &&
            (selected.includes(target) || candidate === target));
        // 未作答时不要同时点亮 H3→skill 与 H3→tool
        const twinIdle =
          source === "H3" &&
          target === "tool" &&
          !answer &&
          candidate !== "tool" &&
          !findingSet.has("tool");
        const edgeActive = twinIdle ? false : active;
        return {
          id: `${source}-${target}-${label}`,
          source,
          target,
          sourceHandle,
          targetHandle,
          label: answer === "na" && edgeActive ? "不适用" : label,
          type:
            source === "D2" && target === "H4"
              ? "toolVerify"
              : source === "H3" && target === "tool"
                ? "selectionTool"
                : "smoothstep",
          animated: edgeActive && animate && !reduced,
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: edgeActive ? "#526ec0" : "#aab8cc",
            width: 16,
            height: 16,
          },
          style: {
            stroke: edgeActive ? "#526ec0" : "#7b90ad",
            strokeWidth: edgeActive ? 2.6 : 2,
            opacity: 1,
          },
          labelStyle: {
            fontSize: 13,
            fill: edgeActive ? "#324f9c" : "#556982",
            fontWeight: edgeActive ? 600 : 400,
          },
          labelBgStyle: { fill: edgeActive ? "#eaf0ff" : "#f7f9fd" },
          labelBgPadding: [5, 3],
          labelBgBorderRadius: 3,
          pathOptions: { borderRadius: 8, offset: 18 },
        };
      }),
    [
      answers,
      selected.join("|"),
      candidate,
      selectionFault,
      reduced,
      animate,
      findingSet,
    ],
  );
  return (
    <div className="decision-graph-scroll" aria-label="优化方向完整决策图">
      <div
        className="decision-canvas decision-canvas-core"
        ref={canvasRef}
        onKeyDownCapture={(event) => {
          if (!["Enter", " "].includes(event.key)) return;
          const id = (event.target as HTMLElement).closest<HTMLElement>(
            ".react-flow__node",
          )?.dataset.id;
          if (id) {
            event.preventDefault();
            onPick?.(id);
          }
        }}
      >
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          edgeTypes={edgeTypes}
          onInit={(instance) => { flowRef.current = instance; }}
          onNodeClick={(_, node) => onPick?.(node.id)}
          fitView
          fitViewOptions={{
            padding: compact ? 0.2 : 0.08,
            maxZoom: compact ? 0.78 : 1,
            minZoom: compact ? 0.1 : 0.88,
          }}
          minZoom={compact ? 0.15 : 0.6}
          maxZoom={1.7}
          autoPanOnNodeFocus={false}
          nodesDraggable={false}
          nodesConnectable={false}
          edgesFocusable={false}
          zoomOnScroll={false}
          panOnScroll={false}
          zoomOnDoubleClick={false}
          preventScrolling={false}
        >
          <Controls showInteractive={false} />
        </ReactFlow>
      </div>
    </div>
  );
}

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
                  : currentNode?.description}
              </p>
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
                {currentNode?.na && (
                  <button
                    disabled={!canAnswer}
                    onClick={() => answerAt(inspected, "na")}
                    aria-pressed={answers[inspected] === "na"}
                  >
                    本任务不适用
                  </button>
                )}
              </div>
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
          </tbody>
        </table>
      </details>
    </div>
  );
}
