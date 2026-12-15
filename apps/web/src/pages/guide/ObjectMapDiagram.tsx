import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  ControlButton,
  Handle,
  Position,
  MarkerType,
  BaseEdge,
  getSmoothStepPath,
  type EdgeProps,
  type Node,
  type NodeProps,
  type Edge,
  type Viewport,
} from "@xyflow/react";
import { BookOpen, Maximize2, Network } from "lucide-react";
import { objectById } from "../../domain/data";
import { useReducedMotionPreference } from "../../components/usePlaybackVisibility";
import { icons, specs, supportRelations, toneOf } from "./object-map-data";

type MapData = {
  label: string;
  objectId: string;
  active: boolean;
  related: boolean;
  tone: string;
  live: boolean;
};
type MapNode = Node<MapData>;
function ObjectNode({ data }: NodeProps<MapNode>) {
  const Icon = icons[data.objectId] ?? BookOpen;
  return (
    <div
      className={`object-node tone-${data.tone} ${data.active ? "object-active" : ""} ${data.related ? "object-related" : ""} ${data.live ? "object-live" : ""}`}
    >
      <Icon size={18} />
      <span>{data.label}</span>
      <Handle type="source" position={Position.Bottom} id="feedback" />
    </div>
  );
}
function GroupNode({ data }: NodeProps<MapNode>) {
  const Icon = icons[data.objectId] ?? Network;
  return (
    <div
      className={`group-node tone-${data.tone} ${data.active ? "group-active" : data.related ? "group-related" : ""} ${data.live ? "group-live" : ""}`}
    >
      <div className="group-title">
        <Icon size={19} />
        {data.label}
        <span>
          {data.objectId === "model"
            ? "理解与判断"
            : data.objectId === "harness"
              ? "组织与执行"
              : data.objectId === "environment"
                ? "执行条件"
                : "验证 · 反馈 · 适配"}
        </span>
      </div>
      <Handle
        type="source"
        position={Position.Right}
        id="rs"
        style={{ top: "35%" }}
      />
      <Handle
        type="target"
        position={Position.Right}
        id="rt"
        style={{ top: "65%" }}
      />
      <Handle
        type="source"
        position={Position.Left}
        id="ls"
        style={{ top: "65%" }}
      />
      <Handle
        type="target"
        position={Position.Left}
        id="lt"
        style={{ top: "35%" }}
      />
      <Handle
        type="source"
        position={Position.Bottom}
        id="bs"
        style={{ left: "70%" }}
      />
      <Handle
        type="target"
        position={Position.Top}
        id="tt"
        style={{ left: "70%" }}
      />
      <Handle
        type="target"
        position={Position.Top}
        id="feedback-top"
        style={{ left: "50%" }}
      />
      <Handle
        type="target"
        position={Position.Right}
        id="feedback-right"
        style={{ top: "50%" }}
      />
    </div>
  );
}
function SystemBoundary({ data }: NodeProps<MapNode>) {
  return (
    <div className={`system-boundary ${data.related ? "system-related" : ""}`}>
      <span>智能体系统</span>
      <Handle
        type="target"
        position={Position.Right}
        id="improvement"
        style={{ top: "68%" }}
      />
    </div>
  );
}
const nodeTypes = {
  object: ObjectNode,
  groupObject: GroupNode,
  systemBoundary: SystemBoundary,
};
function SignalEdge(props: EdgeProps) {
  const calculated = getSmoothStepPath(props);
  let path = calculated[0];
  if (props.data?.feedback) {
    const channel = Number(props.data.channel);
    const bottom = Number(props.data.bottom);
    path =
      props.target === "model"
        ? `M ${props.sourceX} ${props.sourceY} V ${bottom} H ${channel} V 8 H ${props.targetX} V ${props.targetY}`
        : `M ${props.sourceX} ${props.sourceY} V ${bottom} H ${channel} V ${props.targetY} H ${props.targetX}`;
  }
  return (
    <>
      <BaseEdge
        id={props.id}
        path={path}
        markerEnd={props.markerEnd}
        style={props.style}
        label={props.label}
        labelX={calculated[1]}
        labelY={calculated[2]}
        labelStyle={props.labelStyle}
        labelBgStyle={props.labelBgStyle}
        labelBgPadding={props.labelBgPadding}
        labelBgBorderRadius={props.labelBgBorderRadius}
      />
      {props.data?.moving && (
        <circle
          className="moving-token"
          r={props.data.feedback ? 3.5 : 4}
          fill={String(props.data.color ?? "#5a6dca")}
        >
          <animateMotion
            dur={props.data.feedback ? "3.2s" : "1.8s"}
            repeatCount="indefinite"
            path={path}
          />
        </circle>
      )}
    </>
  );
}
const edgeTypes = { signal: SignalEdge };

export function ObjectMap({
  selected,
  onSelect,
  compact = false,
  moving = false,
  actor = "",
  onInspect,
  onLeave,
  inspectorPinned = false,
}: {
  selected: string;
  onSelect: (id: string) => void;
  compact?: boolean;
  moving?: boolean;
  actor?: string;
  onInspect?: (id: string, rect: DOMRect, pinned: boolean) => void;
  onLeave?: () => void;
  inspectorPinned?: boolean;
}) {
  const reduced = useReducedMotionPreference();
  const [hovered, setHovered] = useState("");
  const [viewport, setViewport] = useState<Viewport>({
    x: 14,
    y: 14,
    zoom: 0.9,
  });
  const canvas = useRef<HTMLDivElement>(null);
  function inspectElement(element: HTMLElement) {
    const id = element.dataset.id;
    if (!id) return;
    onInspect?.(id, element.getBoundingClientRect(), true);
    if (!onInspect) onSelect(id);
  }
  const focus = inspectorPinned
    ? selected
    : hovered || (moving ? actor : selected);
  const related = supportRelations[focus] ?? [];
  const crossSource = supportRelations[focus]
    ? focus === "support"
      ? "evaluation"
      : focus
    : "evaluation";
  const fit = useCallback(() => {
    if (!canvas.current) return;
    const width = canvas.current.clientWidth,
      height = canvas.current.clientHeight;
    if (!width || !height) return;
    const zoom = Math.max(
      0.25,
      Math.min(1.1, (width - 28) / 790, (height - 28) / 660),
    );
    const next = {
      x: (width - 790 * zoom) / 2,
      y: (height - 660 * zoom) / 2,
      zoom,
    };
    setViewport((previous) =>
      Math.abs(previous.x - next.x) < 0.1 &&
      Math.abs(previous.y - next.y) < 0.1 &&
      Math.abs(previous.zoom - next.zoom) < 0.001
        ? previous
        : next,
    );
  }, []);
  useEffect(() => {
    if (!canvas.current) return;
    const observer = new ResizeObserver(fit);
    observer.observe(canvas.current);
    const frame = requestAnimationFrame(fit);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [fit]);
  const nodes: MapNode[] = useMemo(
    () =>
      specs.map((s) => ({
        id: s.id,
        type:
          s.id === "system"
            ? "systemBoundary"
            : s.group
              ? "groupObject"
              : "object",
        position: { x: s.x, y: s.y },
        parentId: s.parent,
        style: { width: s.w, height: s.h },
        initialWidth: s.w,
        initialHeight: s.h,
        selectable: false,
        focusable: s.id !== "system",
        zIndex: s.id === "system" ? -1 : s.group ? 0 : 2,
        data: {
          label: objectById(s.id).name,
          objectId: s.id,
          active: s.id === selected,
          related:
            related.includes(s.id) ||
            specs.find((n) => n.id === selected)?.parent === s.id,
          tone: toneOf(s.id),
          live: !reduced && moving && actor === s.id,
        },
        draggable: false,
        connectable: false,
        ariaLabel: `${objectById(s.id).name}，查看定义与作用`,
      })),
    [selected, focus, moving, actor, reduced],
  );
  const edges: Edge[] = useMemo(() => {
    const base = [
      {
        id: "m-h",
        source: "model",
        target: "harness",
        sourceHandle: "rs",
        targetHandle: "lt",
        label: "判断与动作建议",
      },
      {
        id: "h-m",
        source: "harness",
        target: "model",
        sourceHandle: "ls",
        targetHandle: "rt",
        label: "任务信息与反馈",
      },
      {
        id: "h-e",
        source: "harness",
        target: "environment",
        sourceHandle: "bs",
        targetHandle: "tt",
        label: "执行与反馈",
      },
    ].map((e, i) => ({
      ...e,
      type: "signal",
      data: {
        moving:
          !reduced && moving && (e.source === actor || e.target === actor),
        color: ["#7766cf", "#397ac7", "#218d86"][i],
      },
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: ["#8c79cf", "#658dce", "#62a7a0"][i],
      },
      style: { stroke: ["#9a8bd3", "#7d9ed1", "#7cb1aa"][i], strokeWidth: 2 },
      labelStyle: { fill: "#53627b", fontSize: 12 },
      labelBgStyle: { fill: "#f9fafc" },
      labelBgPadding: [6, 4] as [number, number],
      labelBgBorderRadius: 4,
    }));
    const targets = ["collaboration", "personalization"].includes(focus)
      ? ["model", "harness"]
      : ["system"];
    const feedback = targets.map((target, index) => ({
      id: `feedback-${crossSource}-${target}`,
      source: crossSource,
      target,
      sourceHandle: "feedback",
      targetHandle:
        target === "system"
          ? "improvement"
          : target === "model"
            ? "feedback-top"
            : "feedback-right",
      type: "signal",
      data: {
        feedback: true,
        channel: 714 + index * 24,
        bottom: 616 + index * 15,
        moving: !reduced && moving && related.length > 0,
        color: "#b58c46",
      },
      markerEnd: { type: MarkerType.ArrowClosed, color: "#bc9657" },
      style: {
        stroke: "#bc9657",
        strokeWidth: related.length ? 2 : 1.4,
        strokeDasharray: "5 5",
        opacity: related.length ? 1 : 0.5,
      },
    }));
    return [...base, ...feedback];
  }, [focus, moving, actor, reduced, crossSource]);
  return (
    <div
      ref={canvas}
      className={`map-canvas ${compact ? "compact-map" : ""}`}
      data-related={related.join(" ")}
      onPointerOver={(event) => {
        const element = (event.target as Element).closest<HTMLElement>(
          ".react-flow__node",
        );
        const id = element?.dataset.id;
        const previous =
          event.relatedTarget instanceof Element
            ? event.relatedTarget.closest<HTMLElement>(".react-flow__node")
                ?.dataset.id
            : undefined;
        if (!element || !id || id === "system" || id === previous) return;
        setHovered(id);
        onInspect?.(id, element.getBoundingClientRect(), false);
      }}
      onPointerOut={(event) => {
        const next =
          event.relatedTarget instanceof Element
            ? event.relatedTarget.closest<HTMLElement>(".react-flow__node")
                ?.dataset.id
            : undefined;
        const id = (event.target as Element).closest<HTMLElement>(
          ".react-flow__node",
        )?.dataset.id;
        if (next === id) return;
        setHovered(next ?? "");
        if (!next) onLeave?.();
      }}
      onFocusCapture={(event) => {
        const id = (event.target as HTMLElement).closest<HTMLElement>(
          ".react-flow__node",
        )?.dataset.id;
        if (id) setHovered(id);
      }}
      onBlurCapture={(event) => {
        if (
          !(event.relatedTarget instanceof Element) ||
          !event.relatedTarget.closest(".react-flow__node")
        )
          setHovered("");
      }}
      onKeyDownCapture={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        const element = (event.target as HTMLElement).closest<HTMLElement>(
          ".react-flow__node",
        );
        const id = element?.dataset.id;
        if (!element || !id) return;
        event.preventDefault();
        event.stopPropagation();
        inspectElement(element);
      }}
    >
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodeClick={(event) =>
          inspectElement(event.currentTarget as HTMLElement)
        }
        viewport={viewport}
        onViewportChange={setViewport}
        elementsSelectable={false}
        selectNodesOnDrag={false}
        onlyRenderVisibleElements={false}
        minZoom={0.25}
        maxZoom={1.8}
        autoPanOnNodeFocus={false}
        panOnDrag={false}
        nodesDraggable={false}
        nodesConnectable={false}
        edgesFocusable={false}
        zoomOnScroll={false}
        panOnScroll={false}
        zoomOnDoubleClick={false}
        zoomOnPinch={false}
        preventScrolling={false}
        proOptions={{ hideAttribution: false }}
      >
        <Background color="#dce3ed" gap={22} size={1} />
        <Controls showInteractive={false} showFitView={false}>
          <ControlButton
            onClick={fit}
            title="显示全部对象"
            aria-label="显示全部对象"
          >
            <Maximize2 size={15} />
          </ControlButton>
        </Controls>
      </ReactFlow>
    </div>
  );
}
