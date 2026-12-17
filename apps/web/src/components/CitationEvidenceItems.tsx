import { ArrowDownToLine } from "lucide-react";
import type { CitationContext, SourceEntry } from "@agent-optimize/shared/assist-sources.mjs";

const CITATION_MATCH_LABEL: Record<string, string> = {
  matched: "原文匹配",
  normalized: "空白归一化匹配",
  multiple_matches: "原文多处匹配",
  source_only: "引用整份材料",
  quote_unmatched: "摘录未命中",
  invalid_source: "来源无效",
};

function statusTone(status: string) {
  if (status === "matched" || status === "normalized") return "ok";
  if (status === "multiple_matches" || status === "source_only") return "warn";
  if (status === "quote_unmatched" || status === "invalid_source") return "bad";
  return "muted";
}

function excerptOf(
  ref: CitationContext["resolutions"][number],
  source?: SourceEntry,
) {
  if (typeof ref.quote === "string") return ref.quote.trim() || "引用内容无效";
  if (!source) return "未找到对应材料";
  const text = source.text.trim();
  if (!text) return "（材料正文为空）";
  return text.length > 160 ? `${text.slice(0, 160)}…` : text;
}

export function CitationEvidenceItems({
  context,
  candidateIndex,
  showIndex = false,
  emptyReady = "未提供可定位的引用。",
  emptyPending = "当前材料不足，未要求辅助AI编造引用。",
  onLocate,
  canLocate,
}: {
  context?: CitationContext | null;
  candidateIndex?: number;
  showIndex?: boolean;
  emptyReady?: string;
  emptyPending?: string;
  onLocate?: (source: SourceEntry) => void;
  canLocate?: (source: SourceEntry) => boolean;
}) {
  if (!context || context.mode === "off") return null;

  const state =
    candidateIndex == null
      ? context.state
      : context.groups.find((group) => group.candidateIndex === candidateIndex)?.state ||
        context.state;
  const resolutions = context.resolutions.filter(
    (ref) => candidateIndex == null || ref.candidateIndex === candidateIndex,
  );

  if (!resolutions.length) {
    return (
      <p className="citation-ref-empty">
        {state === "pending" ? emptyPending : emptyReady}
      </p>
    );
  }

  return (
    <div className="citation-ref-table-wrap">
      <table className="citation-ref-table">
        <thead>
          <tr>
            {showIndex ? <th scope="col" className="citation-ref-num">#</th> : null}
            <th scope="col" className="citation-ref-excerpt">摘录</th>
            <th scope="col" className="citation-ref-status">核对</th>
            <th scope="col" className="citation-ref-source">材料</th>
          </tr>
        </thead>
        <tbody>
          {resolutions.map((ref, index) => {
            const source = context.sources.find((item) => item.sourceId === ref.sourceId);
            const status = ref.status || "muted";
            const tone = statusTone(status);
            const whole = ref.quote === null;
            return (
              <tr key={`${ref.sourceId}:${index}`} data-status={status}>
                {showIndex ? <td className="citation-ref-num">{index + 1}</td> : null}
                <td className="citation-ref-excerpt">
                  {whole ? <span className="citation-ref-whole-tag">整份</span> : null}
                  {excerptOf(ref, source)}
                </td>
                <td className="citation-ref-status">
                  <span className={`citation-ref-badge is-${tone}`}>
                    {CITATION_MATCH_LABEL[status] || "待核实"}
                  </span>
                </td>
                <td className="citation-ref-source">
                  {source?.title || "未知材料"}
                  {onLocate && source?.origin.path && (!canLocate || canLocate(source)) ? (
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => onLocate(source)}
                    >
                      <ArrowDownToLine size={14} aria-hidden="true" />
                      定位原材料
                    </button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
