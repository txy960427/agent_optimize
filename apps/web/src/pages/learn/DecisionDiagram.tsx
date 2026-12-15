import { useEffect, useMemo, useRef } from "react";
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
  BrainCircuit,
  Check,
  CircleHelp,
  Database,
  FileText,
  Layers3,
  Network,
  ShieldCheck,
  Wrench,
} from "lucide-react";
import {
  decisionQuestionIndex,
  decisionQuestionLabelWrapped,
  decisionTarget,
  type Answer,
} from "../../domain/data";
import { useReducedMotionPreference } from "../../components/usePlaybackVisibility";
import {
  outcomeIds,
  pairs,
  positions,
  questionIcons,
  RAIL,
} from "./decision-explorer-data";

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
