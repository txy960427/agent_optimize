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
  Search,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import {
  decisionNodes,
  decisionBranches,
  decisionQuestionIndex,
  decisionQuestionLabel,
  decisionQuestionLabelWrapped,
  decisionSideJudgment,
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
  H1A: Search,
  H2: FileText,
  H3: Layers3,
  H4: Wrench,
  H4E: ShieldCheck,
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
  // 严格按参考图：左 Harness 一组（主链|分流|候选），大空隙，右环境/模型一组
  // 左候选右缘约 620，右栏从 820 起，中间只走跨栏回边
  D1: { x: 380, y: 0, w: 240, h: 70 },

  H1: { x: 24, y: 130, w: 200, h: 62 },
  H1A: { x: 310, y: 130, w: 200, h: 62 },
  memory: { x: 600, y: 136, w: 118, h: 48 },
  E1: { x: 780, y: 130, w: 180, h: 62 },
  // 下移，便于 7→环境自然上行；标题三行（含副标题）
  environment: { x: 1000, y: 210, w: 128, h: 72 },

  H2: { x: 24, y: 270, w: 200, h: 62 },
  prompt: { x: 300, y: 276, w: 118, h: 48 },
  D2: { x: 780, y: 270, w: 210, h: 62 },
  // 模型挂在 9 正下方，拉长 9→模型
  model: { x: 820, y: 420, w: 130, h: 48 },
  // 旁挂小框：环境候选正下方，避开 9→模型连边与工具核对竖轨（x=680）之间的中段
  D2S: { x: 1010, y: 316, w: 184, h: 48 },

  H3: { x: 24, y: 410, w: 200, h: 62 },
  skill: { x: 300, y: 416, w: 110, h: 48 },

  H4: { x: 24, y: 550, w: 200, h: 62 },
  H4E: { x: 300, y: 550, w: 200, h: 62 },
  tool: { x: 580, y: 556, w: 140, h: 48 },

  architecture: { x: 24, y: 680, w: 200, h: 48 },
};
/** 跨栏专用竖轨（互不共用，左右错开） */
const RAIL = {
  toD2: 700, // 3→9 横穿后的落点（进 9 顶）
  // 参考图：9→6 走左右栏间隔，在 5 与 6 之间折向 6
  verify: 680,
  // 7→环境：竖轨改走环境右侧（旁挂框在环境正下方），从右口进入，不穿卡
  toEnv: 1220,
};
// Conditions come from the same domain rules as the real workbench.
// Only connection ports belong to this diagram's presentation.
const pairs: [string, string, string, string, string, string?][] = [
  ...decisionBranches.flatMap((node) =>
    (["yes", "no"] as const).map((answer) => {
      const target = node[answer].replace(/^@/, "");
      const toolVerifyYes = node.id === "D2" && answer === "yes";
      const h1aToD2 = node.id === "H1A" && answer === "no";
      const h4eToEnv = node.id === "H4E" && answer === "no";
      let sourceHandle = answer === "yes" ? "b" : "r";
      let targetHandle = answer === "yes" ? "t" : "l";
      let edgeType = "smoothstep";
      if (node.id === "D1") {
        sourceHandle = answer;
        targetHandle = "t";
        edgeType = "gate";
      } else if (toolVerifyYes) {
        // 参考图：9 左出 → 间隔下行 → 在 5 与 6 之间横折 → 落入 6 顶
        sourceHandle = "sl";
        targetHandle = "t";
        edgeType = "toolVerify";
      } else if (node.id === "H1" && answer === "no") {
        sourceHandle = "r";
        targetHandle = "l";
      } else if (node.id === "H1A" && answer === "yes") {
        sourceHandle = "r";
        targetHandle = "l";
      } else if (h1aToD2) {
        // 3→9：横穿后从顶部落入 9，避免与 9→6 抢左侧
        sourceHandle = "b";
        targetHandle = "t";
        edgeType = "toD2";
      } else if (node.id === "H2" && answer === "no") {
        sourceHandle = "r";
        targetHandle = "l";
        edgeType = "stub";
      } else if (node.id === "H3" && answer === "no") {
        sourceHandle = "r";
        targetHandle = "l";
        edgeType = "stub";
      } else if (node.id === "H4" && answer === "yes") {
        sourceHandle = "b";
        targetHandle = "t";
      } else if (node.id === "H4" && answer === "no") {
        sourceHandle = "r";
        targetHandle = "l";
      } else if (node.id === "H4E" && answer === "yes") {
        sourceHandle = "r";
        targetHandle = "l";
        edgeType = "stub";
      } else if (h4eToEnv) {
        // 7→环境：底出 → 环境右侧竖轨上行 → 右口进入（旁挂框占了环境正下方）
        sourceHandle = "b";
        targetHandle = "rt";
        edgeType = "toEnv";
      } else if (node.id === "E1" && answer === "yes") {
        sourceHandle = "b";
        targetHandle = "t";
      } else if (node.id === "E1" && answer === "no") {
        // 环境已下移：右出后下折再进
        sourceHandle = "r";
        targetHandle = "t";
        edgeType = "smoothstep";
      } else if (node.id === "D2" && answer === "no") {
        // 模型在 9 正下方
        sourceHandle = "b";
        targetHandle = "t";
        edgeType = "smoothstep";
      }
      const label = toolVerifyYes
        ? "是，涉及工具调用时，核对执行"
        : answer === "yes"
          ? "是"
          : "否";
      return [node.id, target, label, sourceHandle, targetHandle, edgeType] as [
        string,
        string,
        string,
        string,
        string,
        string?,
      ];
    }),
  ),
  // 旁挂边：模型判断答否时指向旁挂框；不在 decisionBranches 里，不参与路由
  // 标签留空（触发条件在点击后的说明面板里），从 9 右下角出、左口进
  ["D2", "D2S", "", "br", "l", "side"],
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
  H1A: [
    "上游已判定历史结果不对；本题只核有没有发起取回类调用。",
    "对照 tool_calls / 检索类 SPAN；返回空也算已发起。历史三块仍空仅作旁证。",
  ],
  H2: [
    "核对任务要求、规则、Skill说明原文和适用版本。",
    "说明是否清楚、完整并进入本次输入，不能只看配置页或摘要。",
  ],
  H3: [
    "对照 Skill 适用条件、步骤与实际 Skill 相关调用。",
    "只核 Skill 选用及其点名工具链；无 Skill 场景不算问题，判是。",
  ],
  H4: [
    "对照直连工具目录与实际直连调用顺序；核对选用与顺序。",
    "核对工具请求参数、执行过程、返回与能力缺口；不复审 Skill 选用。",
  ],
  H4E: [
    "上游工具侧已否；本题只区分运行类失败与工具约定内失败。",
    "对照权限/超时/沙箱线索与本次配对返回；是仍归工具，否转环境。",
  ],
  E1: [
    "列执行所需权限、服务、配置与资源；对照请求、返回与报错。",
    "核可用、看影响；状态/错误是否表明条件问题影响了本步执行。",
  ],
  D2: [
    "在运行条件已核对的条件下，对照实际输入、模型回答、选用与调用参数。",
    "观察可重复表现；一次失败不足以决定训练或换模型。",
  ],
  D2S: [
    "锚定本次错误：改动对着模型这次错的方式，泛泛的「输入还能更好」不算。",
    "说得出具体改动：一句话说不出「改什么、为什么可能管用」→ 否，默认否、宁可漏报。",
    "只算文本/配置级：重排、精简、补示例、改措辞、调取回触发；造新工具、新 Skill、改流程不算。",
    "判是只记一个次优化对象（Prompt / Skill / 工具 / 记忆）；主因仍是模型。",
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
  /** 旁挂小框：虚线边、「旁挂」角标、无编号、无出口 */
  side: boolean;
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
      className={`decision-card ${data.outcome ? "decision-outcome" : "decision-question"} ${data.side ? "decision-side" : ""} decision-tone-${data.tone} ${data.current ? "is-current" : ""} ${data.visited ? "is-visited" : ""} ${data.inspected ? "is-inspected" : ""} ${data.running ? "is-running" : ""} ${data.finding ? "is-finding" : ""}`}
    >
      <Icon size={data.outcome ? 15 : 17} />
      <div>
        {data.outcome ? (
          <>
            <strong>
              {data.label.split("\n").map((line, i) => (
                <span
                  key={`${i}-${line}`}
                  style={{ display: "block", whiteSpace: "nowrap" }}
                >
                  {line}
                </span>
              ))}
            </strong>
            <span>{data.finding ? "待优化对象" : "候选 · 待验证"}</span>
          </>
        ) : (
          <strong>
            {data.label.split("\n").map((line, i) => (
              <span
                key={`${i}-${line}`}
                style={{ display: "block", whiteSpace: "nowrap" }}
              >
                {line}
              </span>
            ))}
          </strong>
        )}
      </div>
      {data.visited && !data.outcome && !data.side && (
        <Check className="decision-card-check" size={13} />
      )}
      {data.side ? (
        <em className="decision-side-badge">旁挂</em>
      ) : data.finding ? (
        <em className="decision-finding-badge">1</em>
      ) : null}
      <Handle type="target" position={Position.Top} id="t" />
      <Handle type="target" position={Position.Top} id="tr" style={{ left: "78%" }} />
      <Handle type="target" position={Position.Bottom} id="tb" />
      <Handle type="target" position={Position.Left} id="l" />
      <Handle type="target" position={Position.Right} id="rt" />
      {!data.outcome && (
        <>
          <Handle type="source" position={Position.Top} id="st" />
          <Handle type="source" position={Position.Bottom} id="b" />
          <Handle type="source" position={Position.Right} id="r" />
          <Handle type="source" position={Position.Bottom} id="br" style={{ left: "100%" }} />
          {/* 与 target「l」分 id，避免 9→6 被当成反方向 */}
          <Handle type="source" position={Position.Left} id="sl" />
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

function labeledPathEdge(
  props: EdgeProps,
  path: string,
  labelX: number,
  labelY: number,
  dashed = false,
) {
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        style={{
          ...props.style,
          ...(dashed ? { strokeDasharray: "6 4" } : {}),
        }}
        markerEnd={props.markerEnd}
      />
      <EdgeLabelRenderer>
        {props.label ? (
          <span
            className="decision-return-label"
            style={{
              transform: `translate(-50%,-50%) translate(${labelX}px,${labelY}px)`,
              maxWidth: 120,
              textAlign: "center",
              whiteSpace: "normal",
              lineHeight: 1.35,
              background: "#fff",
              padding: "2px 6px",
              borderRadius: 4,
            }}
          >
            {props.label}
          </span>
        ) : null}
      </EdgeLabelRenderer>
    </>
  );
}

/** D1 是/否：先落到两栏上方走廊再分向左右。 */
function GateEdge(props: EdgeProps) {
  const corridorY = Math.min(props.sourceY + 28, props.targetY - 18);
  const path = `M ${props.sourceX} ${props.sourceY} V ${corridorY} H ${props.targetX} V ${props.targetY}`;
  const labelX =
    props.sourceX +
    (props.targetX - props.sourceX) * (props.targetX < props.sourceX ? 0.32 : 0.68);
  return labeledPathEdge(props, path, labelX, corridorY - 12);
}

/** 同侧短横线（题→候选）：直线，绝不延伸出候选右侧。 */
function StubEdge(props: EdgeProps) {
  const path = `M ${props.sourceX} ${props.sourceY} H ${props.targetX}`;
  const labelX = props.sourceX + (props.targetX - props.sourceX) * 0.45;
  return labeledPathEdge(props, path, labelX, props.sourceY - 14, false);
}

/** 3→9：下折横穿间隔，从顶部落入 9（虚线，不占 9 左侧）。 */
function ToD2Edge(props: EdgeProps) {
  const corridorY = props.sourceY + 40;
  const path = `M ${props.sourceX} ${props.sourceY} V ${corridorY} H ${RAIL.toD2} V ${props.targetY - 28} H ${props.targetX} V ${props.targetY}`;
  return labeledPathEdge(
    props,
    path,
    props.sourceX + (RAIL.toD2 - props.sourceX) * 0.55,
    corridorY - 12,
    true,
  );
}

/**
 * 参考图 9→6：
 * 从 9 左侧出 → 左右栏间隔竖下行 → 在 5 与 6 之间的空隙横折 → 落入 6 顶部。
 */
function ToolVerifyEdge(props: EdgeProps) {
  // targetY 是 6 顶；在其上方留出「5 与 6 之间」的横折走廊
  const betweenY = props.targetY - 24;
  const path = `M ${props.sourceX} ${props.sourceY} H ${RAIL.verify} V ${betweenY} H ${props.targetX} V ${props.targetY}`;
  return labeledPathEdge(
    props,
    path,
    RAIL.verify + 16,
    (props.sourceY + betweenY) / 2,
    true,
  );
}

/** 7→环境：H4E 底出 → 环境右侧竖轨上行、右口接入（虚线；旁挂框占了环境正下方）。 */
function ToEnvEdge(props: EdgeProps) {
  const dropY = props.sourceY + 36;
  const path = `M ${props.sourceX} ${props.sourceY} V ${dropY} H ${RAIL.toEnv} V ${props.targetY} H ${props.targetX}`;
  return labeledPathEdge(
    props,
    path,
    (props.sourceX + RAIL.toEnv) / 2,
    dropY + 12,
    true,
  );
}

/** 9→旁挂框：判否时从 9 右下角短折虚线接入左口；旁挂框无出口边。 */
function SideEdge(props: EdgeProps) {
  const path = `M ${props.sourceX} ${props.sourceY} V ${props.targetY} H ${props.targetX}`;
  return labeledPathEdge(
    props,
    path,
    (props.sourceX + props.targetX) / 2,
    props.targetY,
    true,
  );
}

const edgeTypes = {
  gate: GateEdge,
  stub: StubEdge,
  toD2: ToD2Edge,
  toolVerify: ToolVerifyEdge,
  toEnv: ToEnvEdge,
  side: SideEdge,
};
type DiagramProps = {
  current?: string;
  selected?: string[];
  onPick?: (id: string) => void;
  answers?: Record<string, Answer>;
  /** @deprecated 拆分 Skill/工具侧后不再影响边；保留 props 兼容调用方 */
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
  // 旁挂框只在模型判断答否时点亮（触发条件与主路一致）
  const d2Answer = answers.D2;
  const nodes: DiagramNode[] = useMemo(
    () =>
      Object.entries(positions).map(([id, s]) => {
        const index = !outcomeIds.includes(id)
          ? decisionQuestionIndex(id)
          : null;
        const baseLabel = decisionQuestionLabelWrapped(id);
        // 序号贴在第一行，整段只保留数据里的一个 \n（恰好两行）
        const label =
          index != null
            ? (() => {
                const [first = "", ...rest] = baseLabel.split("\n");
                return [`${index}. ${first}`, ...rest].join("\n");
              })()
            : baseLabel;
        return {
          id,
          type: "decision",
          position: { x: s.x, y: s.y },
          style: { width: s.w, height: s.h },
          data: {
            label,
            outcome: outcomeIds.includes(id),
            side: id === "D2S",
            current: id === current || id === candidate,
            visited:
              selected.includes(id) ||
              findingSet.has(id) ||
              (id === "D2S" && d2Answer === "no"),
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
          ariaLabel: `${id === "D2S" ? "旁挂判断" : outcomeIds.includes(id) ? "候选对象" : "判断问题"}：${label.replace(/\n/g, "")}，查看说明`,
        };
      }),
    [compact, current, selected.join("|"), candidate, inspected, running, findingSet, d2Answer],
  );
  const edges: Edge[] = useMemo(
    () =>
      pairs.map(([source, target, label, sourceHandle, targetHandle, edgeType]) => {
        const answer = answers[source];
        const next = decisionTarget(source, answer);
        // 旁挂边不在路由表里：模型判断答否即视为激活
        const isSideEdge = source === "D2" && target === "D2S";
        const active = isSideEdge
          ? answer === "no"
          : next === target ||
            next === "@" + target ||
            (!answer &&
              selected.includes(source) &&
              (selected.includes(target) || candidate === target));
        const edgeActive = active;
        return {
          id: `${source}-${target}-${label}`,
          source,
          target,
          sourceHandle,
          targetHandle,
          label: answer === "na" && edgeActive ? "不适用" : label,
          type: edgeType || "smoothstep",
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
            fontWeight: edgeActive ? 600 : 500,
          },
          labelBgStyle: { fill: edgeActive ? "#eaf0ff" : "#ffffff" },
          labelBgPadding: [6, 4],
          labelBgBorderRadius: 4,
          labelShowBg: true,
          pathOptions: { borderRadius: 10, offset: 28 },
        };
      }),
    [
      answers,
      selected.join("|"),
      candidate,
      reduced,
      animate,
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
