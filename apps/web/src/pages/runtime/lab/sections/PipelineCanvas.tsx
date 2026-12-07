import { useMemo } from 'react'
import type { AgentConfig, ArchDef, NodeDef, NodeKind, StepKind } from '../types'

const KIND_COLOR: Record<NodeKind, string> = {
  io: '#8b93b8',
  guard: '#fbbf24',
  context: '#7c8cf8',
  llm: '#22d3ee',
  decide: '#a78bfa',
  tool: '#e879f9',
  observe: '#7c8cf8',
  memory: '#34d399',
  reflect: '#34d399',
  agent: '#22d3ee',
  gateway: '#f97316',
  skill: '#c084fc',
}

const STEP_KIND_COLOR: Record<StepKind, string> = {
  info: '#22d3ee', llm: '#22d3ee', tool: '#e879f9', guard: '#fbbf24',
  mem: '#34d399', plan: '#a78bfa', retry: '#fbbf24', error: '#f87171',
  block: '#f87171', success: '#34d399', skill: '#c084fc',
}

const W = 128
const H = 46

interface Props {
  arch: ArchDef
  config: AgentConfig
  activeNodeId?: string
  activeEdgeId?: string
  activeKind?: StepKind
  doneNodeIds: Set<string>
  errorNodeIds: Set<string>
  selectedNodeId?: string
  onSelectNode: (n: NodeDef) => void
  running: boolean
}

function visible<T extends { requires?: string }>(items: T[], config: AgentConfig): T[] {
  return items.filter(i => !i.requires || (config as unknown as Record<string, boolean>)[i.requires])
}

function edgePath(from: NodeDef, to: NodeDef, bend = 0): string {
  const mx = (from.x + to.x) / 2
  const my = (from.y + to.y) / 2
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy) || 1
  const nx = -dy / len
  const ny = dx / len
  const cx = mx + nx * bend
  const cy = my + ny * bend
  // 起止点裁到节点边缘
  const t0 = 0.14
  const t1 = 0.86
  const sx = (1 - t0) ** 2 * from.x + 2 * (1 - t0) * t0 * cx + t0 ** 2 * to.x
  const sy = (1 - t0) ** 2 * from.y + 2 * (1 - t0) * t0 * cy + t0 ** 2 * to.y
  const ex = (1 - t1) ** 2 * from.x + 2 * (1 - t1) * t1 * cx + t1 ** 2 * to.x
  const ey = (1 - t1) ** 2 * from.y + 2 * (1 - t1) * t1 * cy + t1 ** 2 * to.y
  return `M ${sx} ${sy} Q ${cx} ${cy} ${ex} ${ey}`
}

export default function PipelineCanvas(p: Props) {
  const nodes = useMemo(() => visible(p.arch.nodes, p.config), [p.arch, p.config])
  const edges = useMemo(
    () => visible(p.arch.edges, p.config).filter(e => nodes.some(n => n.id === e.from) && nodes.some(n => n.id === e.to)),
    [p.arch, p.config, nodes],
  )
  const nodeById = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes])

  const activeColor = p.activeKind ? STEP_KIND_COLOR[p.activeKind] : '#22d3ee'

  return (
    <svg viewBox="0 0 760 540" className="h-full w-full" role="img" aria-label="Agent 架构流水线图">
      <defs>
        <filter id="node-glow" x="-60%" y="-60%" width="220%" height="220%">
          <feGaussianBlur stdDeviation="6" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
        <filter id="soft-glow" x="-40%" y="-40%" width="180%" height="180%">
          <feGaussianBlur stdDeviation="2.4" result="b" />
          <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>

      {/* 网格底纹 */}
      <pattern id="grid" width="38" height="38" patternUnits="userSpaceOnUse">
        <path d="M 38 0 L 0 0 0 38" fill="none" stroke="#131c30" strokeWidth="1" />
      </pattern>
      <rect width="760" height="540" fill="url(#grid)" rx="8" />

      {/* 边 */}
      {edges.map(e => {
        const a = nodeById.get(e.from)!
        const b = nodeById.get(e.to)!
        const d = edgePath(a, b, e.bend ?? 0)
        const isActive = e.id === p.activeEdgeId
        const isDone = p.doneNodeIds.has(e.from) && p.doneNodeIds.has(e.to)
        return (
          <g key={e.id}>
            <path
              d={d}
              fill="none"
              stroke={isActive ? activeColor : isDone ? '#2a3a5e' : '#1a2540'}
              strokeWidth={isActive ? 2 : 1}
              strokeDasharray={e.dashed ? '5 5' : undefined}
              opacity={isActive ? 1 : isDone ? 0.9 : 0.75}
              style={{ transition: 'stroke 200ms ease, stroke-width 200ms ease' }}
            />
            {isActive && (
              <>
                <path d={d} fill="none" stroke={activeColor} strokeWidth="1" strokeDasharray="4 10" opacity="0.9" className="edge-flow" />
                <circle r="3.4" fill={activeColor} filter="url(#soft-glow)">
                  <animateMotion dur="0.85s" repeatCount="indefinite" path={d} />
                </circle>
              </>
            )}
            {e.label && (
              <EdgeLabel path={d} text={e.label} active={isActive} />
            )}
          </g>
        )
      })}

      {/* 节点 */}
      {nodes.map(n => {
        const isActive = n.id === p.activeNodeId
        const isDone = p.doneNodeIds.has(n.id)
        const isErr = p.errorNodeIds.has(n.id)
        const isSel = n.id === p.selectedNodeId
        const c = KIND_COLOR[n.kind]
        const stroke = isErr ? '#f87171' : isActive ? activeColor : isDone ? '#34d399' : isSel ? '#e2e8f0' : '#2a3a5e'
        return (
          <g
            key={n.id}
            transform={`translate(${n.x - W / 2},${n.y - H / 2})`}
            onClick={() => p.onSelectNode(n)}
            className="cursor-pointer select-none"
            role="button"
            aria-label={`节点 ${n.label}`}
            tabIndex={0}
            onKeyDown={ev => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); p.onSelectNode(n) } }}
          >
            {isActive && (
              <rect x="-5" y="-5" width={W + 10} height={H + 10} rx="11" fill="none" stroke={activeColor} strokeWidth="1.2" opacity="0.7" className="node-pulse" />
            )}
            <rect
              width={W} height={H} rx="8"
              fill={isActive ? '#101a30' : '#0c1220'}
              stroke={stroke}
              strokeWidth={isActive || isSel ? 1.6 : 1}
              filter={isActive ? 'url(#node-glow)' : undefined}
              style={{ transition: 'stroke 200ms ease, fill 200ms ease' }}
            />
            {/* 状态 LED */}
            <circle
              cx="11" cy="11" r="3"
              fill={isErr ? '#f87171' : isActive ? activeColor : isDone ? '#34d399' : '#2a3a5e'}
              className={isActive ? 'led-blink' : undefined}
            />
            <text x={W / 2} y={20} textAnchor="middle" fill={isActive ? '#eaf2ff' : isDone ? '#c3cde4' : '#9aa5c4'} fontSize="12.5" fontWeight="600" style={{ fontFamily: "'PingFang SC','Microsoft YaHei',sans-serif" }}>
              {n.label}
            </text>
            <text x={W / 2} y={35} textAnchor="middle" fill={c} fontSize="8" letterSpacing="1.6" style={{ fontFamily: "'JetBrains Mono',monospace" }}>
              {n.sub}
            </text>
          </g>
        )
      })}
    </svg>
  )
}

function EdgeLabel({ path, text, active }: { path: string; text: string; active: boolean }) {
  // 取二次贝塞尔中点放置标签
  const m = /M ([\d.]+) ([\d.]+) Q ([\d.]+) ([\d.]+) ([\d.]+) ([\d.]+)/.exec(path)
  if (!m) return null
  const [, sx, sy, cx, cy, ex, ey] = m.map(Number)
  const t = 0.5
  const x = (1 - t) ** 2 * sx + 2 * (1 - t) * t * cx + t * t * ex
  const y = (1 - t) ** 2 * sy + 2 * (1 - t) * t * cy + t * t * ey
  return (
    <text x={x} y={y - 5} textAnchor="middle" fontSize="8.5" letterSpacing="1"
      fill={active ? '#9be8f5' : '#46527a'}
      style={{ fontFamily: "'JetBrains Mono',monospace", transition: 'fill 200ms ease' }}>
      {text}
    </text>
  )
}
