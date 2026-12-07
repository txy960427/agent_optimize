import type { RunRecord } from '../types'
import { qualityColor } from './panels'

const STATUS_LABEL: Record<string, [string, string]> = {
  success: ['成功', '#34d399'],
  partial: ['部分完成', '#fbbf24'],
  failed: ['失败', '#f87171'],
  blocked: ['已拦截', '#22d3ee'],
  breached: ['被攻破', '#f87171'],
}

export default function CompareTable({ runs, onClear }: { runs: RunRecord[]; onClear: () => void }) {
  return (
    <section className="flex min-h-0 flex-col rounded-lg border border-[#1a2540] bg-[#0c1220]">
      <div className="flex items-center justify-between border-b border-[#1a2540] px-4 py-2.5">
        <div className="flex items-baseline gap-3">
          <span className="font-mono text-[9px] tracking-[0.22em] text-[#22d3ee]">COMPARE</span>
          <h3 className="text-[13px] font-semibold text-[#eaf2ff]">运行记录对比</h3>
          <span className="text-[10.5px] text-[#5a6690]">改一个变量再跑一次，差异即教学点</span>
        </div>
        {runs.length > 0 && (
          <button onClick={onClear} className="rounded border border-[#1a2540] px-2 py-1 font-mono text-[10px] text-[#5a6690] transition-colors duration-150 hover:border-[#2a3a5e] hover:text-[#9aa5c4] focus-visible:outline focus-visible:outline-1 focus-visible:outline-[#22d3ee]">
            清空
          </button>
        )}
      </div>
      {runs.length === 0 ? (
        <div className="px-4 py-3 text-[11.5px] text-[#46527a]">暂无记录。每次运行结束后，结果会自动追加到这里用于横向对比。</div>
      ) : (
        <div className="max-h-[180px] overflow-auto">
          <table className="w-full border-collapse text-left">
            <thead className="sticky top-0 bg-[#0c1220]">
              <tr className="border-b border-[#1a2540] font-mono text-[8.5px] tracking-[0.16em] text-[#46527a]">
                <th className="px-3 py-2 font-medium">#</th>
                <th className="px-3 py-2 font-medium">架构</th>
                <th className="px-3 py-2 font-medium">场景</th>
                <th className="px-3 py-2 font-medium">关键配置</th>
                <th className="px-3 py-2 font-medium">结果</th>
                <th className="px-3 py-2 text-right font-medium">质量</th>
                <th className="px-3 py-2 text-right font-medium">TOKEN</th>
                <th className="px-3 py-2 text-right font-medium">耗时</th>
                <th className="px-3 py-2 text-right font-medium">迭代</th>
              </tr>
            </thead>
            <tbody>
              {runs.map(r => {
                const [label, color] = STATUS_LABEL[r.outcome.status]
                return (
                  <tr key={r.id} className="border-b border-[#131c30] text-[11.5px] text-[#c3cde4] transition-colors duration-150 hover:bg-[#111a2b]">
                    <td className="px-3 py-2 font-mono text-[#46527a]">{r.id}</td>
                    <td className="px-3 py-2">{r.archName}</td>
                    <td className="px-3 py-2 text-[#9aa5c4]">{r.scenarioName}</td>
                    <td className="max-w-[260px] truncate px-3 py-2 font-mono text-[10px] text-[#5a6690]" title={r.configSummary}>{r.configSummary}</td>
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-1.5" style={{ color }}>
                        <span className="inline-block h-[6px] w-[6px] rounded-full" style={{ background: color, boxShadow: `0 0 6px ${color}` }} />
                        {label}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums" style={{ color: qualityColor(r.outcome.quality) }}>{r.outcome.quality}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#9aa5c4]">{r.outcome.totalTokens}</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#9aa5c4]">{(r.outcome.totalLatency / 1000).toFixed(1)}s</td>
                    <td className="px-3 py-2 text-right font-mono tabular-nums text-[#9aa5c4]">{r.outcome.iterations}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
