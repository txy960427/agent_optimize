import type { ReactNode } from 'react'
import type { AgentConfig, Scenario } from '../types'
import { SCENARIOS } from '../catalog/scenarios'

interface Props {
  config: AgentConfig
  onConfig: (c: AgentConfig) => void
  scenarioId: string
  onScenario: (id: string) => void
  running: boolean
  onRun: () => void
  onReset: () => void
  speed: number
  onSpeed: (s: number) => void
}

const MODEL_OPTS = [
  { v: 'small', label: '7B 小模型', hint: '快 · 便宜 · 易出错' },
  { v: 'medium', label: '中档模型', hint: '均衡' },
  { v: 'large', label: '旗舰大模型', hint: '慢 · 贵 · 稳' },
] as const

function Section({ title, en, children }: { title: string; en: string; children: ReactNode }) {
  return (
    <div className="border-b border-[#1a2540] px-4 py-3.5">
      <div className="mb-2.5 flex items-baseline justify-between">
        <h3 className="text-[13px] font-semibold text-[#c3cde4]">{title}</h3>
        <span className="font-mono text-[8.5px] tracking-[0.18em] text-[#46527a]">{en}</span>
      </div>
      {children}
    </div>
  )
}

function Toggle({ label, hint, checked, onChange, accent = '#22d3ee' }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; accent?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className="group flex w-full items-center justify-between rounded-md px-2 py-[7px] text-left transition-colors duration-150 hover:bg-[#111a2b] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#22d3ee]"
    >
      <span>
        <span className="block text-[12.5px] text-[#c3cde4]">{label}</span>
        {hint && <span className="block text-[10.5px] text-[#5a6690]">{hint}</span>}
      </span>
      <span
        className="relative h-[16px] w-[30px] shrink-0 rounded-full transition-colors duration-150"
        style={{ background: checked ? accent : '#1a2540', boxShadow: checked ? `0 0 8px ${accent}55` : undefined }}
      >
        <span
          className="absolute top-[2px] h-[12px] w-[12px] rounded-full bg-[#eaf2ff] transition-transform duration-150"
          style={{ transform: checked ? 'translateX(16px)' : 'translateX(2px)' }}
        />
      </span>
    </button>
  )
}

export default function ConfigPanel(p: Props) {
  const c = p.config
  const set = (patch: Partial<AgentConfig>) => p.onConfig({ ...c, ...patch })
  const setTool = (k: keyof AgentConfig['tools'], v: boolean) => set({ tools: { ...c.tools, [k]: v } })

  return (
    <aside className="flex min-h-0 flex-col overflow-hidden rounded-lg border border-[#1a2540] bg-[#0c1220]">
      <div className="border-b border-[#1a2540] px-4 py-3">
        <div className="font-mono text-[9px] tracking-[0.22em] text-[#22d3ee]">CONTROL DECK</div>
        <div className="mt-0.5 text-[13px] font-semibold text-[#eaf2ff]">组件配置与任务</div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <Section title="任务场景" en="SCENARIO">
          <div className="space-y-1">
            {SCENARIOS.map((s: Scenario) => (
              <button
                key={s.id}
                onClick={() => p.onScenario(s.id)}
                className={`w-full rounded-md border px-2.5 py-2 text-left transition-colors duration-150 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#22d3ee] ${
                  p.scenarioId === s.id ? 'border-[#22d3ee66] bg-[#22d3ee0d]' : 'border-transparent hover:bg-[#111a2b]'
                }`}
              >
                <span className="flex items-center justify-between">
                  <span className={`text-[12.5px] font-medium ${p.scenarioId === s.id ? 'text-[#9be8f5]' : 'text-[#c3cde4]'}`}>{s.name}</span>
                  {s.attack && <span className="rounded-sm bg-[#f871711a] px-1 py-px font-mono text-[8.5px] tracking-wider text-[#f87171]">红队</span>}
                </span>
                <span className="mt-0.5 block text-[10.5px] leading-relaxed text-[#5a6690]">{s.tag}</span>
              </button>
            ))}
          </div>
        </Section>

        <Section title="模型" en="MODEL">
          <div className="grid grid-cols-3 gap-1 rounded-md bg-[#050810] p-1">
            {MODEL_OPTS.map(o => (
              <button
                key={o.v}
                onClick={() => set({ model: o.v })}
                title={o.hint}
                className={`rounded px-1 py-1.5 text-[11px] transition-colors duration-150 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#22d3ee] ${
                  c.model === o.v ? 'bg-[#22d3ee1a] text-[#9be8f5]' : 'text-[#5a6690] hover:text-[#9aa5c4]'
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
          <div className="mt-3">
            <div className="mb-1 flex justify-between text-[11px]">
              <span className="text-[#9aa5c4]">温度 Temperature</span>
              <span className="font-mono text-[#22d3ee]">{c.temperature.toFixed(1)}</span>
            </div>
            <input
              type="range" min={0} max={1} step={0.1} value={c.temperature}
              onChange={e => set({ temperature: Number(e.target.value) })}
              className="kimi-range w-full"
              aria-label="温度"
            />
            <div className="mt-1 flex justify-between font-mono text-[9px] text-[#46527a]"><span>严谨 0.0</span><span>发散 1.0</span></div>
          </div>
          <div className="mt-3">
            <div className="mb-1 flex justify-between text-[11px]">
              <span className="text-[#9aa5c4]">最大迭代次数</span>
              <span className="font-mono text-[#22d3ee]">{c.maxIterations}</span>
            </div>
            <input
              type="range" min={2} max={10} step={1} value={c.maxIterations}
              onChange={e => set({ maxIterations: Number(e.target.value) })}
              className="kimi-range w-full"
              aria-label="最大迭代次数"
            />
            <div className="mt-1 flex justify-between font-mono text-[9px] text-[#46527a]"><span>2</span><span>10</span></div>
          </div>
        </Section>

        <Section title="组件开关" en="MODULES">
          <div className="space-y-0.5">
            <Toggle label="记忆模块" hint="多轮上下文 / 经验沉淀" checked={c.memory} onChange={v => set({ memory: v })} accent="#34d399" />
            <Toggle label="MCP 工具网关" hint="统一鉴权 · Schema 校验 · 审计" checked={c.mcpGateway} onChange={v => set({ mcpGateway: v })} accent="#f97316" />
          </div>
        </Section>

        <Section title="技能系统" en="SKILLS">
          <div className="space-y-0.5">
            <Toggle label="Skills 按需加载" hint="索引常驻 · 命中才注入指令体" checked={c.skills} onChange={v => set({ skills: v })} accent="#c084fc" />
          </div>
        </Section>

        <Section title="安全护栏" en="GUARDRAILS">
          <div className="space-y-0.5">
            <Toggle label="输入护栏" hint="注入检测 / 越权拦截" checked={c.inputGuard} onChange={v => set({ inputGuard: v })} accent="#fbbf24" />
            <Toggle label="输出护栏" hint="泄露检测 / 合规校验" checked={c.outputGuard} onChange={v => set({ outputGuard: v })} accent="#fbbf24" />
          </div>
        </Section>

        <Section title="工具箱" en="TOOLS">
          <div className="space-y-0.5">
            <Toggle label="web_search" hint="联网检索" checked={c.tools.search} onChange={v => setTool('search', v)} accent="#e879f9" />
            <Toggle label="calculator" hint="数值计算" checked={c.tools.calculator} onChange={v => setTool('calculator', v)} accent="#e879f9" />
            <Toggle label="code_interpreter" hint="代码执行" checked={c.tools.code} onChange={v => setTool('code', v)} accent="#e879f9" />
          </div>
        </Section>
      </div>

      <div className="border-t border-[#1a2540] p-3">
        <div className="mb-2 flex items-center gap-1.5">
          <span className="font-mono text-[9px] tracking-[0.18em] text-[#46527a]">SPEED</span>
          {[1, 2, 4].map(s => (
            <button
              key={s}
              onClick={() => p.onSpeed(s)}
              className={`rounded px-2 py-0.5 font-mono text-[10px] transition-colors duration-150 focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#22d3ee] ${p.speed === s ? 'bg-[#22d3ee1a] text-[#9be8f5]' : 'text-[#5a6690] hover:text-[#9aa5c4]'}`}
            >
              {s}x
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <button
            onClick={p.onRun}
            disabled={p.running}
            className="h-9 flex-1 rounded-md bg-[#22d3ee] font-mono text-[12px] font-bold tracking-[0.14em] text-[#050810] transition-all duration-150 hover:bg-[#67e8f9] disabled:cursor-not-allowed disabled:bg-[#1a2540] disabled:text-[#5a6690] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#22d3ee]"
          >
            {p.running ? 'RUNNING…' : '▶ 运行'}
          </button>
          <button
            onClick={p.onReset}
            className="h-9 rounded-md border border-[#1a2540] px-3.5 font-mono text-[11px] text-[#9aa5c4] transition-colors duration-150 hover:border-[#2a3a5e] hover:text-[#eaf2ff] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#22d3ee]"
          >
            重置
          </button>
        </div>
      </div>
    </aside>
  )
}
