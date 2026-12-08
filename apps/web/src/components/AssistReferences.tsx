import { useId } from "react";
import { FileText, ArrowDownToLine } from "lucide-react";
import type { CitationContext, SourceEntry } from "@agent-optimize/shared/assist-sources.mjs";

const states: Record<string, string> = {
  ready: "来源已定位", needs_review: "依据待核实，尚未自动采纳", pending: "需要补充材料", legacy: "旧版结果，无结构化引用",
};
const matches: Record<string, string> = {
  matched: "原文匹配", normalized: "空白归一化匹配", multiple_matches: "原文多处匹配", source_only: "引用整份材料",
  quote_unmatched: "片段未核实", invalid_source: "来源无效",
};
function Highlight({ text, ranges }: { text: string; ranges: Array<{start:number;end:number}> }) {
  const merged: Array<{start:number;end:number}> = [];
  for (const range of [...ranges].sort((a,b) => a.start-b.start)) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
    else merged.push({...range});
  }
  let end = 0;
  const parts = merged.map((range, index) => {
    const before = text.slice(end, range.start); end = range.end;
    return <span key={index}>{before}<mark>{text.slice(range.start, range.end)}</mark></span>;
  });
  return <>{parts}{text.slice(end)}</>;
}

export function AssistReferences({ context, candidateIndex, onLocate, canLocate }: {
  context?: CitationContext | null;
  candidateIndex?: number;
  onLocate?: (source: SourceEntry) => void;
  canLocate?: (source: SourceEntry) => boolean;
}) {
  const id = useId();
  if (!context || context.mode === "off") return null;
  const state = candidateIndex == null ? context.state : context.groups.find(group => group.candidateIndex === candidateIndex)?.state || context.state;
  const resolutions = context.resolutions.filter(ref => candidateIndex == null || ref.candidateIndex === candidateIndex);
  return <section className="assist-references" aria-label="判断依据来源" data-state={state}>
    <p className="assist-references-status" role="status"><FileText size={15} aria-hidden="true"/>{states[state] || "依据待核实"}</p>
    {!resolutions.length && <p className="assist-references-empty">{state === "pending" ? "当前材料不足，未要求模型编造引用。" : "未提供可定位的引用，可人工核对当前材料。"}</p>}
    {resolutions.map((ref, index) => {
      const source = context.sources.find(item => item.sourceId === ref.sourceId);
      const parent = source?.parentId ? context.sources.find(item => item.sourceId === source.parentId) : null;
      return <article className="assist-reference" key={`${ref.sourceId}:${index}`}>
        <header><strong>{source?.title || "未找到对应材料"}</strong><span>{matches[ref.status] || "待核实"}</span></header>
        {ref.quote !== null ? <blockquote>{ref.quote || "引用内容无效"}</blockquote> : source ? <p className="assist-reference-preview"><span>材料预览：</span>{source.text.slice(0, 110)}{source.text.length > 110 ? "…" : ""}</p> : null}
        {source ? <>
          {source.coverage === "summary" && <p className="assist-reference-scope">模型引用的是当时提供的摘要。</p>}
          <details id={`${id}-${index}`}>
            <summary>展开完整材料</summary>
            <pre tabIndex={0}><Highlight text={source.text} ranges={ref.ranges}/></pre>
            {parent && <details><summary>查看所属完整记录</summary><pre tabIndex={0}>{parent.text}</pre></details>}
            {onLocate && source.origin.path && (!canLocate || canLocate(source)) && <button type="button" className="text-button" onClick={() => onLocate(source)}><ArrowDownToLine size={14} aria-hidden="true"/>定位原材料</button>}
            <p className="assist-reference-origin">{source.origin.traceId ? `Trace ${source.origin.traceId} · ` : ""}{source.origin.path || "本次材料快照"}</p>
          </details>
        </> : null}
      </article>;
    })}
  </section>;
}
