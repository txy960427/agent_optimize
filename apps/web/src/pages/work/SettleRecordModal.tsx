import { ArrowRight } from "lucide-react";
import {
  type DeskSettleRecord,
  formatSettleExport,
} from "../../domain/decision-desk";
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

export function SettleRecordModal({
  open,
  record,
  onOpenChange,
  onReview,
}: {
  open: boolean;
  record: DeskSettleRecord | null;
  onOpenChange: (open: boolean) => void;
  onReview?: () => void;
}) {
  if (!record) return null;
  return (
    <Modal
      title="排查记录"
      description={record.badge}
      open={open}
      onOpenChange={onOpenChange}
    >
      <div className="dialog-body pt-settle-record">
        <section className="pt-settle-section pt-settle-key">
          <h3>关键信息</h3>
          <dl className="pt-settle-dl">
            <div>
              <dt>问题与预期</dt>
              <dd className="pt-settle-brief">{record.issueBrief || "未填写"}</dd>
            </div>
            <div>
              <dt>核对方式</dt>
              <dd>{record.reviewMode === "llm" ? "LLM 辅助" : "人工"}</dd>
            </div>
            <div>
              <dt>结案</dt>
              <dd>
                {record.outcome.kind === "candidate"
                  ? record.outcome.name
                  : record.outcome.kind === "pending"
                    ? "待补材料"
                    : "未结案"}
                {record.outcome.kind === "candidate" && record.outcome.purpose
                  ? ` · ${record.outcome.purpose}`
                  : ""}
                {record.outcome.kind === "pending" && record.outcome.missing
                  ? ` · ${record.outcome.missing}`
                  : ""}
              </dd>
            </div>
          </dl>
        </section>

        <section className="pt-settle-section">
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

        <section className="pt-settle-section">
          <h3>决策路径</h3>
          <ol className="pt-settle-path">
            {record.path.map((item) => (
              <li key={item.id}>
                <strong>{item.title}</strong>
                <span> → {item.answerLabel}</span>
                {item.llmAssisted ? (
                  <small>
                    {item.note ? "LLM 辅助" : "LLM 辅助（未留理由）"}
                  </small>
                ) : null}
                {item.note ? <p>{item.note}</p> : null}
              </li>
            ))}
          </ol>
          {record.outcome.summary ? (
            <p className="pt-settle-summary">{record.outcome.summary}</p>
          ) : null}
        </section>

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
