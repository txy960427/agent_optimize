import { ArrowRight, Copy } from "lucide-react";
import { useState } from "react";
import { CitationArchiveView } from "../../components/CitationArchiveView";
import { exportCitationBundle, importCitationBundle, type CitationArchive } from "../../domain/assist-source-storage";
import {
  type DeskSettleRecord,
  formatSettleExport,
} from "../../domain/decision-desk";
import { copyText } from "../../lib/copyText";
import { Button, Modal, downloadFile } from "../../components/ui";

/** 标题行里的长 id 截前 12 位（界面惯例同 Trace 显示）。 */
const shortId = (id: string) => (id.length > 12 ? `${id.slice(0, 12)}…` : id);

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
      <p className="pt-settle-clip-text">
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
      <p className="pt-settle-clip-text">{text}</p>
    </details>
  );
}

type PathEntry = DeskSettleRecord["path"][number];
type PathRow =
  | { kind: "step"; item: PathEntry }
  | { kind: "excluded"; items: PathEntry[] };

/** 有线索步时，把连续判是步合并成一行「已排除 N 步」，判定路径只留源头、判否与落点。 */
function buildPathRows(path: PathEntry[], tiered: boolean): PathRow[] {
  if (!tiered) return path.map((item) => ({ kind: "step", item }));
  const rows: PathRow[] = [];
  let excluded: PathEntry[] = [];
  const flush = () => {
    if (!excluded.length) return;
    rows.push({ kind: "excluded", items: excluded });
    excluded = [];
  };
  for (const item of path) {
    if (item.clue) {
      flush();
      rows.push({ kind: "step", item });
    } else {
      excluded.push(item);
    }
  }
  flush();
  return rows;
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
  onOpenChange,
  onReview,
  citations = {},
  onImportCitations,
  onShowEvidence,
}: {
  open: boolean;
  record: DeskSettleRecord | null;
  onOpenChange: (open: boolean) => void;
  onReview?: () => void;
  citations?: CitationArchive;
  onImportCitations?: (records: CitationArchive) => void;
  /** 点击某步「依据」时回调该步节点 id；级联台用它打开本步的核对证据 */
  onShowEvidence?: (nodeId: string) => void;
}) {
  const [citationError,setCitationError] = useState("");
  const [citationBusy,setCitationBusy] = useState(false);
  const [copiedId, setCopiedId] = useState<"" | "session" | "trace">("");
  function copyId(kind: "session" | "trace", value: string) {
    void copyText(value).then((ok) => {
      if (!ok) return;
      setCopiedId(kind);
      window.setTimeout(() => setCopiedId((cur) => (cur === kind ? "" : cur)), 1500);
    });
  }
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
  // 分层时间线：有线索步（判否/落对象）才收灰其余判是步；无标记（如待补）时全部完整展示
  const tiered = record.path.some((item) => item.clue);
  const rows = buildPathRows(record.path, tiered);
  const landingName = record.outcome.kind === "candidate" ? record.outcome.name : "";
  return (
    <Modal
      title="排查记录"
      description={
        <span className="pt-settle-meta">
          <span className="pt-settle-meta-id">
            Session <code title={record.session.id}>{shortId(record.session.id)}</code>
            {record.session.id && record.session.id !== "未记录" ? (
              <button
                type="button"
                aria-label="复制会话ID"
                title="复制完整会话ID"
                onClick={() => copyId("session", record.session.id)}
              >
                <Copy size={11} />
              </button>
            ) : null}
            {copiedId === "session" ? (
              <span role="status" className="pt-copy-tip">已复制</span>
            ) : null}
          </span>
          <span className="pt-settle-meta-sep">·</span>
          <span className="pt-settle-meta-id">
            Trace <code title={record.trace.id}>{shortId(record.trace.id)}</code>
            <button
              type="button"
              aria-label="复制Trace ID"
              title="复制完整Trace ID"
              onClick={() => copyId("trace", record.trace.id)}
            >
              <Copy size={11} />
            </button>
            {copiedId === "trace" ? (
              <span role="status" className="pt-copy-tip">已复制</span>
            ) : null}
          </span>
          <span className="pt-settle-meta-sep">·</span>
          <span>{record.locate.stepLabel}</span>
        </span>
      }
      open={open}
      onOpenChange={onOpenChange}
    >
      <div className="dialog-body pt-settle-record">
        <section className="pt-settle-section pt-settle-verdict" aria-label="记录概要">
          {record.outcome.kind === "pending" && record.outcome.missing ? (
            <p className="pt-settle-purpose">还缺：{record.outcome.missing}</p>
          ) : null}
          <dl className="pt-settle-dl">
            <div>
              <dt>问题与预期</dt>
              <dd className="pt-settle-brief">
                {record.issueBrief || "未填写"}
                <em className="pt-settle-mode-tag">
                  {record.reviewMode === "llm" ? "AI 辅助" : "人工排查"}
                </em>
              </dd>
            </div>
            {record.outcome.kind === "candidate" && record.outcome.name ? (
              <div>
                <dt>待优化对象</dt>
                <dd>{record.outcome.name}</dd>
              </div>
            ) : null}
          </dl>
        </section>

        <section className="pt-settle-section" aria-label="判定路径">
          <h3>判定路径</h3>
          <ol className="pt-settle-path pt-settle-timeline">
            {rows.map((row) =>
              row.kind === "excluded" ? (
                <li
                  key={`excluded-${row.items[0].id}`}
                  className="pt-settle-step is-dim"
                >
                  <span className="pt-settle-dot" aria-hidden="true" />
                  <details className="pt-settle-step-dim">
                    <summary>
                      <span className="pt-settle-dim-label">
                        已排除 {row.items.length} 步
                      </span>
                      <span className="pt-settle-dim-names">
                        {row.items.map((item) => item.shortTitle).join("、")}
                      </span>
                    </summary>
                    <div className="pt-settle-dim-list">
                      {row.items.map((item) => (
                        <div key={item.id} className="pt-settle-dim-item">
                          <p className="pt-settle-step-head">
                            <strong title={item.title}>{item.shortTitle}</strong>
                            <span className="pt-settle-step-verdict">
                              → {item.answerLabel}
                            </span>
                            {onShowEvidence ? (
                              <StepEvidenceButton
                                nodeId={item.id}
                                onShowEvidence={onShowEvidence}
                              />
                            ) : null}
                          </p>
                          <p className="pt-settle-step-note">
                            {item.note || "（本步未留理由）"}
                          </p>
                        </div>
                      ))}
                    </div>
                  </details>
                </li>
              ) : (
                <li
                  key={row.item.id}
                  className={
                    "pt-settle-step" +
                    (row.item.clue ? " is-clue" : "") +
                    (row.item.source ? " is-source" : "") +
                    (row.item.landing ? " is-landing" : "")
                  }
                >
                  <span className="pt-settle-dot" aria-hidden="true" />
                  <div className="pt-settle-step-body">
                    <p className="pt-settle-step-head">
                      <strong title={row.item.title}>{row.item.shortTitle}</strong>
                      <span
                        className={
                          "pt-settle-step-verdict" +
                          (row.item.answerLabel === "否" ? " is-no" : "")
                        }
                      >
                        → {row.item.answerLabel}
                      </span>
                      {row.item.source ? (
                        <em className="pt-settle-mark">源头</em>
                      ) : null}
                      {row.item.landing ? (
                        <em
                          className="pt-settle-mark is-landing"
                          title={
                            landingName
                              ? `落到待优化对象：${landingName}`
                              : "落到待优化对象"
                          }
                        >
                          {landingName ? `⇒ ${landingName}` : "⇒ 待优化对象"}
                        </em>
                      ) : null}
                      {onShowEvidence ? (
                        <StepEvidenceButton
                          nodeId={row.item.id}
                          onShowEvidence={onShowEvidence}
                        />
                      ) : null}
                    </p>
                    {row.item.note ? (
                      <p className="pt-settle-step-note">{row.item.note}</p>
                    ) : null}
                  </div>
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
