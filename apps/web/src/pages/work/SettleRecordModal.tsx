import { ArrowRight } from "lucide-react";
import { useState } from "react";
import { CitationArchiveView } from "../../components/CitationArchiveView";
import { exportCitationBundle, importCitationBundle, type CitationArchive } from "../../domain/assist-source-storage";
import {
  type DeskSettleRecord,
  formatSettleExport,
} from "../../domain/decision-desk";
import { fixRouteForCandidate } from "../../domain/fix-route";
import { Button, Modal, downloadFile } from "../../components/ui";

function ClipText({
  label,
  text,
  limit = 160,
}: {
  label: string;
  text: string;
  limit?: number;
}) {
  if (!text) return null;
  if (text.length <= limit) {
    return (
      <p>
        <em>{label}</em>
        {text}
      </p>
    );
  }
  return (
    <details className="pt-settle-clip">
      <summary>
        <em>{label}</em>
        {text.slice(0, limit)}…
      </summary>
      <p>{text}</p>
    </details>
  );
}

function StepEvidenceButton({
  nodeId,
  onShowEvidence,
}: {
  nodeId: string;
  onShowEvidence: (nodeId: string) => void;
}) {
  return (
    <button
      type="button"
      className="pt-settle-evidence"
      title="查看本步的核对证据与提示词"
      onClick={() => onShowEvidence(nodeId)}
    >
      依据
    </button>
  );
}

export function SettleRecordModal({
  open,
  record,
  candidateId,
  onOpenChange,
  onReview,
  citations = {},
  onImportCitations,
  onShowEvidence,
}: {
  open: boolean;
  record: DeskSettleRecord | null;
  /** S4 结案的候选对象 id；可在调试台修复时用于展示修复对象 */
  candidateId?: string | null;
  onOpenChange: (open: boolean) => void;
  onReview?: () => void;
  citations?: CitationArchive;
  onImportCitations?: (records: CitationArchive) => void;
  /** 点击某步「依据」时回调该步节点 id；级联台用它打开本步的核对证据 */
  onShowEvidence?: (nodeId: string) => void;
}) {
  const [citationError,setCitationError] = useState("");
  const [citationBusy,setCitationBusy] = useState(false);
  async function exportReferences(includeMaterials: boolean) {
    if (!record) return;
    setCitationError(""); setCitationBusy(true);
    try {
      const bundle = await exportCitationBundle(record.trace.id, citations, includeMaterials);
      downloadFile(`sources-${record.trace.id.slice(0,12)}${includeMaterials?"-full":"-index"}.json`,JSON.stringify(bundle,null,2));
    } catch (error) {setCitationError(String((error as Error)?.message || error));}
    finally {setCitationBusy(false);}
  }
  async function importReferences(file?: File) {
    if (!record || !file || !onImportCitations) return;
    setCitationError(""); setCitationBusy(true);
    try {
      if (file.size > 20 * 1024 * 1024) throw new Error("依据文件超过 20 MB，请按较小的排查记录分别导入。");
      const imported = await importCitationBundle(JSON.parse(await file.text()),record.trace.id);
      onImportCitations(imported);
    } catch (error) {setCitationError(String((error as Error)?.message || error));}
    finally {setCitationBusy(false);}
  }
  if (!record) return null;
  // 调试台修复对象：候选可在调试台修复（prompt/skill/tool）时展示载体，跳转前先看这里。
  const fixRoute = candidateId ? fixRouteForCandidate(candidateId) : null;
  // 分层时间线：有线索步（判否/落对象）才收灰其余判是步；无标记（如待补）时全部完整展示
  const tiered = record.path.some((item) => item.clue);
  return (
    <Modal
      title="排查记录"
      description={`从 ${record.locate.stepLabel} 起查 · ${record.trace.id}`}
      open={open}
      onOpenChange={onOpenChange}
    >
      <div className="dialog-body pt-settle-record">
        <section className="pt-settle-section pt-settle-verdict" aria-label="结论">
          <h3>结论</h3>
          <p className="pt-settle-badge">{record.badge}</p>
          {record.outcome.kind === "candidate" && record.outcome.purpose ? (
            <p className="pt-settle-purpose">{record.outcome.purpose}</p>
          ) : null}
          {record.outcome.kind === "pending" && record.outcome.missing ? (
            <p className="pt-settle-purpose">还缺：{record.outcome.missing}</p>
          ) : null}
          {record.outcome.summary ? (
            <p className="pt-settle-summary">{record.outcome.summary}</p>
          ) : null}
          <dl className="pt-settle-dl">
            <div>
              <dt>问题与预期</dt>
              <dd className="pt-settle-brief">{record.issueBrief || "未填写"}</dd>
            </div>
            <div>
              <dt>核对方式</dt>
              <dd>{record.reviewMode === "llm" ? "LLM 辅助" : "人工"}</dd>
            </div>
            {fixRoute?.fixable ? (
              <div>
                <dt>调试台修复对象</dt>
                <dd>{fixRoute.artifact}</dd>
              </div>
            ) : null}
          </dl>
        </section>

        <section className="pt-settle-section" aria-label="判定路径">
          <h3>判定路径</h3>
          {tiered ? (
            <p className="pt-settle-tier-hint">
              判否与落对象的步骤完整展示（★ 首个判否为源头，⇒ 为落到待优化对象的那步）；其余判是步骤已排除该侧问题，收起为一行，点开可看理由。
            </p>
          ) : null}
          <ol className="pt-settle-path pt-settle-timeline">
            {record.path.map((item) =>
              item.clue || !tiered ? (
                <li
                  key={item.id}
                  className={
                    "pt-settle-step" +
                    (item.clue ? " is-clue" : "") +
                    (item.source ? " is-source" : "") +
                    (item.landing ? " is-landing" : "")
                  }
                >
                  <span className="pt-settle-dot" aria-hidden="true" />
                  <div className="pt-settle-step-body">
                    <p className="pt-settle-step-head">
                      <strong title={item.title}>{item.shortTitle}</strong>
                      <span className="pt-settle-step-verdict">
                        → {item.answerLabel}
                      </span>
                      {item.source ? (
                        <em className="pt-settle-mark">★ 源头</em>
                      ) : null}
                      {item.landing ? (
                        <em className="pt-settle-mark is-landing">
                          ⇒ 待优化对象
                        </em>
                      ) : null}
                      {item.llmAssisted ? (
                        <small>
                          {item.note ? "LLM 辅助" : "LLM 辅助（未留理由）"}
                        </small>
                      ) : null}
                      {onShowEvidence ? (
                        <StepEvidenceButton
                          nodeId={item.id}
                          onShowEvidence={onShowEvidence}
                        />
                      ) : null}
                    </p>
                    {item.note ? (
                      <p className="pt-settle-step-note">{item.note}</p>
                    ) : null}
                  </div>
                </li>
              ) : (
                <li key={item.id} className="pt-settle-step is-dim">
                  <span className="pt-settle-dot" aria-hidden="true" />
                  <details className="pt-settle-step-dim">
                    <summary>
                      <strong title={item.title}>{item.shortTitle}</strong>
                      <span className="pt-settle-step-verdict">
                        → {item.answerLabel}
                      </span>
                      {item.llmAssisted ? <small>LLM 辅助</small> : null}
                    </summary>
                    <p className="pt-settle-step-note">
                      {item.note || "（本步未留理由）"}
                    </p>
                    {onShowEvidence ? (
                      <StepEvidenceButton
                        nodeId={item.id}
                        onShowEvidence={onShowEvidence}
                      />
                    ) : null}
                  </details>
                </li>
              ),
            )}
          </ol>
        </section>

        <details className="pt-settle-archive">
          <summary>存档 · 定位与已采纳的判断依据</summary>
          <div className="pt-settle-archive-body">
            <section className="pt-settle-section" aria-label="定位">
              <h3>定位</h3>
              <dl className="pt-settle-dl">
                <div>
                  <dt>Session</dt>
                  <dd>
                    <code>{record.session.id}</code>
                    {record.session.traceCount != null
                      ? ` · ${record.session.traceCount} 条 Trace`
                      : ""}
                  </dd>
                </div>
                <div>
                  <dt>Trace</dt>
                  <dd>
                    <code>{record.trace.id}</code>
                    {record.trace.startTime ? ` · ${record.trace.startTime}` : ""}
                    {record.trace.platform ? ` · ${record.trace.platform}` : ""}
                  </dd>
                </div>
                <div>
                  <dt>步骤</dt>
                  <dd>
                    共 {record.trace.stepCount} 步 · 从 {record.locate.stepLabel}{" "}
                    起查 · 模型 {record.locate.modelLabel}
                  </dd>
                </div>
                <div>
                  <dt>工具顺序</dt>
                  <dd>
                    {record.trace.toolOrder.length
                      ? record.trace.toolOrder.join(" → ")
                      : "无"}
                  </dd>
                </div>
              </dl>
              <ClipText label="输入" text={record.trace.inputSummary} />
              <ClipText label="输出" text={record.trace.outputSummary} />
            </section>

            {(Object.keys(citations).length > 0 || onImportCitations) && <section className="pt-settle-section" aria-label="已采纳的判断依据">
              <h3>已采纳的判断依据</h3>
              {Object.entries(citations).sort((a,b)=>b[1].savedAt.localeCompare(a[1].savedAt)).map(([key,item])=><CitationArchiveView key={key} record={item}/>)}
              {!Object.keys(citations).length && <p>本条记录尚未保存结构化引用。</p>}
              {citationError && <p className="pt-assist-error" role="alert">{citationError}</p>}
              <div className="pt-settle-actions">
                <Button variant="secondary" disabled={citationBusy || !Object.keys(citations).length} onClick={()=>void exportReferences(false)}>导出依据索引</Button>
                <Button variant="secondary" disabled={citationBusy || !Object.keys(citations).length} onClick={()=>void exportReferences(true)}>导出完整依据（含材料）</Button>
              </div>
              {onImportCitations && <label className="assist-reference-import">导入依据文件<input type="file" accept="application/json,.json" disabled={citationBusy} onChange={event=>{void importReferences(event.target.files?.[0]);event.target.value="";}}/></label>}
            </section>}
          </div>
        </details>
        <div className="pt-settle-actions">
          <Button
            variant="secondary"
            onClick={() =>
              downloadFile(
                `settle-${record.trace.id.slice(0, 12)}.md`,
                formatSettleExport(record),
              )
            }
          >
            导出摘要
          </Button>
          {onReview ? (
            <Button
              variant="secondary"
              onClick={() => {
                onOpenChange(false);
                onReview();
              }}
            >
              返回核对
            </Button>
          ) : null}
          <Button onClick={() => onOpenChange(false)}>
            关闭
            <ArrowRight size={14} />
          </Button>
        </div>
      </div>
    </Modal>
  );
}
