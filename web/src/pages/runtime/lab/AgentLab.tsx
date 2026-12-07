import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ARCHITECTURES, getArch } from './data/architectures'
import { getScenario } from './data/scenarios'
import { simulate } from './lib/simulate'
import type { AgentConfig, NodeDef, Outcome, RunRecord, SimResult } from './types'
import PipelineCanvas from './sections/PipelineCanvas'
import ConfigPanel from './sections/ConfigPanel'
import CompareTable from './sections/CompareTable'
import { ArchBrief, MetricsStrip, NodeInspector, TraceView } from './sections/panels'

const DEFAULT_CONFIG: AgentConfig = {
  model: 'medium',
  temperature: 0.4,
  memory: true,
  tools: { search: true, calculator: true, code: true },
  mcpGateway: false,
  skills: true,
  inputGuard: true,
  outputGuard: true,
  maxIterations: 6,
}

const STATUS_META: Record<Outcome['status'], { label: string; color: string }> = {
  success: { label: '任务成功', color: '#34d399' },
  partial: { label: '部分完成', color: '#fbbf24' },
  failed: { label: '任务失败', color: '#f87171' },
  blocked: { label: '威胁已拦截', color: '#22d3ee' },
  breached: { label: '防线被攻破', color: '#f87171' },
}

type RightTab = 'trace' | 'node' | 'arch'

/** 自 @app 迁入的完整 Agent 架构教学台。 */
export function AgentLab() {
  const [archId, setArchId] = useState('react')
  const [config, setConfig] = useState<AgentConfig>(DEFAULT_CONFIG)
  const [scenarioId, setScenarioId] = useState('research')
  const [sim, setSim] = useState<SimResult | null>(null)
  const [cursor, setCursor] = useState(-1)
  const [running, setRunning] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [history, setHistory] = useState<RunRecord[]>([])
  const [selectedNode, setSelectedNode] = useState<NodeDef | null>(null)
  const [rightTab, setRightTab] = useState<RightTab>('trace')
  const runCount = useRef(0)

  const arch = getArch(archId)
  const scenario = getScenario(scenarioId)
  const done = sim !== null && cursor >= sim.steps.length - 1 && sim.steps.length > 0

  // 播放心跳
  useEffect(() => {
    if (!running || !sim) return
    const t = setInterval(() => {
      setCursor(c => {
        if (c + 1 >= sim.steps.length) {
          setRunning(false)
          return c
        }
        return c + 1
      })
    }, 950 / speed)
    return () => clearInterval(t)
  }, [running, sim, speed])

  // 完成 → 记录历史（done 先变 true，running 下一拍才归位，两者都需监听）
  useEffect(() => {
    if (sim && done && !running) {
      const toolStr = (['search', 'calculator', 'code'] as const).filter(t => config.tools[t]).map(t => t === 'code' ? 'code' : t).join('/') || '无工具'
      const rec: RunRecord = {
        id: runCount.current,
        archName: arch.name,
        scenarioName: scenario.name,
        configSummary: `${config.model} · T${config.temperature} · 迭代${config.maxIterations} · ${toolStr} · ${config.memory ? '记忆✓' : '记忆✗'}${config.mcpGateway ? ' MCP✓' : ''}${config.skills ? ' 技能✓' : ' 技能✗'}${config.inputGuard ? ' 入护✓' : ' 入护✗'}${config.outputGuard ? ' 出护✓' : ' 出护✗'}`,
        outcome: sim.outcome,
      }
      setHistory(h => (h.some(x => x.id === rec.id) ? h : [...h, rec]))
    }
  }, [done, running]) // eslint-disable-line react-hooks/exhaustive-deps

  const reset = useCallback(() => {
    setSim(null); setCursor(-1); setRunning(false)
  }, [])

  const handleArch = (id: string) => { setArchId(id); setSelectedNode(null); reset() }
  const handleConfig = (c: AgentConfig) => { setConfig(c); reset() }
  const handleScenario = (id: string) => { setScenarioId(id); reset() }

  const run = () => {
    runCount.current += 1
    const result = simulate(arch, config, scenario, runCount.current)
    setSim(result)
    setCursor(0)
    setRunning(true)
    setRightTab('trace')
  }

  const activeStep = sim && cursor >= 0 ? sim.steps[Math.min(cursor, sim.steps.length - 1)] : undefined
  const doneNodeIds = useMemo(() => {
    if (!sim || cursor < 0) return new Set<string>()
    return new Set(sim.steps.slice(0, cursor).map(s => s.nodeId))
  }, [sim, cursor])
  const errorNodeIds = useMemo(() => {
    if (!sim || cursor < 0) return new Set<string>()
    return new Set(sim.steps.slice(0, cursor + 1).filter(s => s.kind === 'error' || s.kind === 'block').map(s => s.nodeId))
  }, [sim, cursor])

  const nodeLabel = useCallback((id: string) => arch.nodes.find(n => n.id === id)?.label ?? id, [arch])

  const onSelectNode = (n: NodeDef) => { setSelectedNode(n); setRightTab('node') }

  const outcome = sim?.outcome ?? null
  const meta = outcome ? STATUS_META[outcome.status] : null

  return (
    <div className="agent-lab scanlines flex h-full min-h-0 flex-col overflow-hidden bg-[#050810] text-[#eaf2ff]">
      {/* ===== Header ===== */}
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-[#1a2540] bg-[#0c1220] px-4 py-2.5">
        <div className="flex items-center gap-2.5">
          <span className="relative flex h-2.5 w-2.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#22d3ee] opacity-60" />
            <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-[#22d3ee]" />
          </span>
          <div>
            <h1 className="text-[14px] font-bold leading-tight">Agent 怎样运行</h1>
            <p className="font-mono text-[8.5px] tracking-[0.22em] text-[#46527a]">AIC AGENT LAB · ARCHITECTURE OBSERVATORY</p>
          </div>
        </div>
        <nav className="ml-auto flex flex-wrap gap-1" aria-label="架构切换">
          {ARCHITECTURES.map(a => (
            <button
              key={a.id}
              onClick={() => handleArch(a.id)}
              aria-pressed={archId === a.id}
              className={`rounded-md border px-3 py-1.5 text-[12px] transition-colors duration-150 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#22d3ee] ${
                archId === a.id
                  ? 'border-[#22d3ee66] bg-[#22d3ee14] text-[#9be8f5]'
                  : 'border-transparent text-[#5a6690] hover:bg-[#111a2b] hover:text-[#9aa5c4]'
              }`}
            >
              {a.name}
            </button>
          ))}
        </nav>
      </header>

      {/* ===== Main 3-col ===== */}
      <main className="grid min-h-0 flex-1 grid-cols-1 gap-2 p-2 xl:grid-cols-[280px_minmax(0,1fr)_340px] lg:grid-cols-[260px_minmax(0,1fr)_300px]">
        <ConfigPanel
          config={config} onConfig={handleConfig}
          scenarioId={scenarioId} onScenario={handleScenario}
          running={running} onRun={run} onReset={reset}
          speed={speed} onSpeed={setSpeed}
        />

        {/* 中央画布 */}
        <section className="flex min-h-[420px] flex-col overflow-hidden rounded-lg border border-[#1a2540] bg-[#0c1220] lg:min-h-0">
          <div className="flex items-center justify-between border-b border-[#1a2540] px-4 py-2">
            <div className="flex items-baseline gap-2.5">
              <span className="font-mono text-[9px] tracking-[0.22em] text-[#22d3ee]">PIPELINE</span>
              <span className="text-[12.5px] text-[#9aa5c4]">{arch.name} — {arch.tagline}</span>
            </div>
            <span className="font-mono text-[9px] tracking-[0.14em] text-[#46527a]">{scenario.tag}</span>
          </div>
          <div className="min-h-0 flex-1 p-2">
            <PipelineCanvas
              arch={arch} config={config}
              activeNodeId={activeStep?.nodeId}
              activeEdgeId={activeStep?.edgeId}
              activeKind={activeStep?.kind}
              doneNodeIds={doneNodeIds}
              errorNodeIds={errorNodeIds}
              selectedNodeId={selectedNode?.id}
              onSelectNode={onSelectNode}
              running={running}
            />
          </div>
          {/* 结论条 */}
          <div className="border-t border-[#1a2540] px-4 py-2.5">
            {done && outcome && meta ? (
              <div className="trace-in flex items-start gap-3">
                <span className="mt-0.5 shrink-0 rounded-sm px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider" style={{ color: meta.color, background: `${meta.color}1a`, border: `1px solid ${meta.color}44` }}>
                  {meta.label}
                </span>
                <p className="text-[12px] leading-relaxed text-[#c3cde4]">{outcome.summary}</p>
              </div>
            ) : (
              <p className="text-[11.5px] text-[#46527a]">
                {running ? '数据包正在沿链路流动——青色为活跃路径，绿色为已完成节点，红色为异常。' : '运行后此处给出结论解读：结果差异由哪个配置变量造成。'}
              </p>
            )}
          </div>
        </section>

        {/* 右侧面板 */}
        <section className="flex min-h-[380px] flex-col overflow-hidden rounded-lg border border-[#1a2540] bg-[#0c1220] lg:min-h-0">
          <div className="flex border-b border-[#1a2540]" role="tablist" aria-label="右侧面板">
            {([['trace', '运行轨迹'], ['node', '节点详情'], ['arch', '架构解读']] as Array<[RightTab, string]>).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={rightTab === id}
                onClick={() => setRightTab(id)}
                className={`flex-1 border-b-2 px-2 py-2.5 text-[12px] transition-colors duration-150 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#22d3ee] ${
                  rightTab === id ? 'border-[#22d3ee] text-[#9be8f5]' : 'border-transparent text-[#5a6690] hover:text-[#9aa5c4]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <MetricsStrip steps={sim?.steps ?? []} cursor={cursor} outcome={outcome} done={done} />
          <div className="min-h-0 flex-1">
            {rightTab === 'trace' && <TraceView steps={sim?.steps ?? []} cursor={cursor} nodeLabel={nodeLabel} />}
            {rightTab === 'node' && <NodeInspector node={selectedNode} />}
            {rightTab === 'arch' && <ArchBrief arch={arch} />}
          </div>
        </section>
      </main>

      {/* ===== 底部对比 ===== */}
      <div className="shrink-0 px-3 pb-3">
        <CompareTable runs={history} onClear={() => setHistory([])} />
      </div>
    </div>
  )
}
