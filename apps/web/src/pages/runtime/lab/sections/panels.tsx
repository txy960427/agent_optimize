import { useEffect, useRef } from 'react'
import type { ArchDef, NodeDef, Outcome, StepKind, TraceStep } from '../types'

const KIND_STYLE: Record<StepKind, { color: string; tag: string }> = {
  info: { color: '#9aa5c4', tag: 'INFO' },
  llm: { color: '#22d3ee', tag: 'LLM' },
  tool: { color: '#e879f9', tag: 'TOOL' },
  guard: { color: '#fbbf24', tag: 'GUARD' },
  mem: { color: '#34d399', tag: 'MEM' },
  plan: { color: '#a78bfa', tag: 'PLAN' },
  retry: { color: '#fbbf24', tag: 'RETRY' },
  error: { color: '#f87171', tag: 'ERROR' },
  block: { color: '#f87171', tag: 'BLOCK' },
  skill: { color: '#c084fc', tag: 'SKILL' },
  success: { color: '#34d399', tag: 'OK' },
}

export function TraceView({ steps, cursor, nodeLabel }: { steps: TraceStep[]; cursor: number; nodeLabel: (id: string) => string }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: 'smooth' })
  }, [cursor])
  if (steps.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center">
        <p className="text-[12px] leading-relaxed text-[#46527a]">
          在左侧选择任务场景与组件配置，<br />点击「运行」观察数据在架构中的流动。
        </p>
      </div>
    )
  }
  return (
    <div ref={ref} className="h-full overflow-y-auto px-3 py-2">
      {steps.slice(0, cursor + 1).map((s, i) => {
        const st = KIND_STYLE[s.kind]
        return (
          <div key={i} className="trace-in flex gap-2 border-b border-[#131c30] py-1.5">
            <span className="mt-0.5 w-[46px] shrink-0 font-mono text-[8.5px] font-bold tracking-wider" style={{ color: st.color }}>
              {st.tag}
            </span>
            <div className="min-w-0">
              <span className="mr-1.5 rounded-sm bg-[#131c30] px-1 font-mono text-[8.5px] text-[#7c8cf8]">{nodeLabel(s.nodeId)}</span>
              <span className="text-[11.5px] leading-relaxed text-[#c3cde4]">{s.message}</span>
              {(s.tokens || s.latency) && (
                <span className="ml-1.5 font-mono text-[9px] text-[#46527a]">
                  {s.tokens ? `+${s.tokens}tok ` : ''}{s.latency ? `+${s.latency}ms` : ''}
                </span>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}

export function MetricsStrip({ steps, cursor, outcome, done }: { steps: TraceStep[]; cursor: number; outcome: Outcome | null; done: boolean }) {
  const shown = steps.slice(0, cursor + 1)
  const tok = shown.reduce((a, s) => a + (s.tokens ?? 0), 0)
  const lat = shown.reduce((a, s) => a + (s.latency ?? 0), 0)
  const tools = shown.filter(s => s.kind === 'tool').length
  const items: Array<[string, string, string?]> = [
    ['TOKEN', tok > 0 ? String(tok) : '—'],
    ['耗时', lat > 0 ? `${(lat / 1000).toFixed(1)}s` : '—'],
    ['工具调用', shown.length > 0 ? String(tools) : '—'],
    ['质量分', done && outcome ? String(outcome.quality) : '—', done && outcome ? qualityColor(outcome.quality) : undefined],
  ]
  return (
    <div className="grid grid-cols-4 divide-x divide-[#1a2540] border-b border-[#1a2540]">
      {items.map(([k, v, color]) => (
        <div key={k} className="px-3 py-2.5 text-center">
          <div className="font-mono text-[8.5px] tracking-[0.18em] text-[#46527a]">{k}</div>
          <div className="mt-0.5 font-mono text-[16px] font-bold tabular-nums" style={{ color: color ?? '#eaf2ff' }}>{v}</div>
        </div>
      ))}
    </div>
  )
}

export function qualityColor(q: number): string {
  return q >= 75 ? '#34d399' : q >= 45 ? '#fbbf24' : '#f87171'
}

export function NodeInspector({ node }: { node: NodeDef | null }) {
  if (!node) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-center">
        <p className="text-[12px] leading-relaxed text-[#46527a]">点击架构图中的任意节点，<br />查看它的职责、输入输出与典型失败模式。</p>
      </div>
    )
  }
  return (
    <div className="overflow-y-auto px-4 py-3">
      <div className="flex items-baseline justify-between">
        <h4 className="text-[15px] font-semibold text-[#eaf2ff]">{node.label}</h4>
        <span className="font-mono text-[9px] tracking-[0.18em] text-[#22d3ee]">{node.sub}</span>
      </div>
      <dl className="mt-3 space-y-3">
        <div>
          <dt className="font-mono text-[9px] tracking-[0.18em] text-[#46527a]">职责 ROLE</dt>
          <dd className="mt-1 text-[12.5px] leading-relaxed text-[#c3cde4]">{node.desc}</dd>
        </div>
        <div>
          <dt className="font-mono text-[9px] tracking-[0.18em] text-[#46527a]">数据流 I/O</dt>
          <dd className="mt-1 font-mono text-[11.5px] leading-relaxed text-[#7c8cf8]">{node.io}</dd>
        </div>
        <div>
          <dt className="font-mono text-[9px] tracking-[0.18em] text-[#f87171]">典型失败模式 FAILURE</dt>
          <dd className="mt-1 text-[12.5px] leading-relaxed text-[#c3cde4]">{node.failure}</dd>
        </div>
      </dl>
    </div>
  )
}

export function ArchBrief({ arch }: { arch: ArchDef }) {
  return (
    <div className="overflow-y-auto px-4 py-3">
      <div className="flex items-baseline justify-between">
        <h4 className="text-[15px] font-semibold text-[#eaf2ff]">{arch.name}</h4>
        <span className="font-mono text-[9px] tracking-[0.18em] text-[#22d3ee]">{arch.en}</span>
      </div>
      <p className="mt-0.5 text-[11.5px] text-[#5a6690]">{arch.tagline}</p>
      <p className="mt-3 text-[12.5px] leading-relaxed text-[#c3cde4]">{arch.principle}</p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div>
          <div className="font-mono text-[9px] tracking-[0.18em] text-[#34d399]">优势 PROS</div>
          <ul className="mt-1.5 space-y-1.5">
            {arch.pros.map((x, i) => <li key={i} className="border-l border-[#34d39944] pl-2 text-[11.5px] leading-relaxed text-[#9aa5c4]">{x}</li>)}
          </ul>
        </div>
        <div>
          <div className="font-mono text-[9px] tracking-[0.18em] text-[#f87171]">代价 CONS</div>
          <ul className="mt-1.5 space-y-1.5">
            {arch.cons.map((x, i) => <li key={i} className="border-l border-[#f8717144] pl-2 text-[11.5px] leading-relaxed text-[#9aa5c4]">{x}</li>)}
          </ul>
        </div>
      </div>
      <div className="mt-4 rounded-md border border-[#1a2540] bg-[#050810] px-3 py-2">
        <span className="font-mono text-[9px] tracking-[0.18em] text-[#fbbf24]">适用 BEST FOR · </span>
        <span className="text-[11.5px] text-[#c3cde4]">{arch.bestFor}</span>
      </div>
    </div>
  )
}
