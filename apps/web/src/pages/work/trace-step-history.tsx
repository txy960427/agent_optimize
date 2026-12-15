import { useState } from "react";
import type { WorkspacePosition } from '@agent-optimize/shared/trace-workspace.mjs';
import { actualOutputText } from '@agent-optimize/shared/trace-workspace.mjs';
import { isBlankPayload } from '@agent-optimize/shared/step-reading.mjs';
import { Modal } from "../../components/ui";
import { TraceValue, executionValue, preview } from "./trace-step-values";

type HistoryEntry = { label: string; name: string; stepLabel: string; text: string };

export function historyRounds(entries: HistoryEntry[]) {
  const rounds: HistoryEntry[][] = [];
  let current: HistoryEntry[] = [];
  for (const entry of entries) {
    if (entry.label === "用户" && current.length) {
      rounds.push(current);
      current = [entry];
      continue;
    }
    current.push(entry);
  }
  if (current.length) rounds.push(current);
  return rounds;
}

function roundTitle(fromEnd: number) {
  const labels = ["前一轮", "前两轮", "前三轮", "前四轮", "前五轮", "前六轮", "前七轮", "前八轮", "前九轮", "前十轮"];
  return labels[fromEnd] ?? `前${fromEnd + 1}轮`;
}

function HistoryRoundBlock({
  round,
  fromEnd,
  keyPrefix,
}: {
  round: HistoryEntry[];
  fromEnd: number;
  keyPrefix: string;
}) {
  return (
    <section className="tw-history-round" aria-label={roundTitle(fromEnd)}>
      <h5>{roundTitle(fromEnd)}</h5>
      {round.map((entry, entryIndex) => (
        <details key={`${keyPrefix}:${entryIndex}`} className="tw-fold tw-history">
          <summary>
            <span className="tw-tag">{entry.label}</span>
            {entry.name && <code>{entry.name}</code>}
            <span className="tw-line">{preview(entry.text)}</span>
            {entry.stepLabel && <span className="tw-step-ref">{entry.stepLabel}</span>}
          </summary>
          <TraceValue value={entry.text || "（正文为空）"} />
        </details>
      ))}
    </section>
  );
}

export function HistoryList({ entries }: { entries: HistoryEntry[] }) {
  const rounds = historyRounds(entries);
  const [open, setOpen] = useState(false);
  const newest = rounds[rounds.length - 1];
  const previewBits = (newest ?? [])
    .slice(0, 3)
    .map((entry) => `${entry.label} ${preview(entry.text, 28)}`)
    .join(" · ");
  return (
    <div className="tw-history-summary">
      {newest ? (
        <p className="tw-inline-summary" aria-label="历史消息摘要">
          <button
            type="button"
            className="tw-inline-summary-main"
            onClick={() => setOpen(true)}
          >
            前一轮
            {previewBits && <span className="tw-inline-summary-preview">{previewBits}</span>}
          </button>
          {rounds.length > 1 && (
            <span className="tw-inline-summary-muted">
              · 另有更早 {rounds.length - 1} 轮
            </span>
          )}
          <button
            type="button"
            className="tw-inline-summary-link"
            onClick={() => setOpen(true)}
          >
            查看全部
          </button>
        </p>
      ) : (
        <p className="tw-empty">没有更早的对话或工具返回</p>
      )}
      <Modal
        title="历史消息"
        description={`共 ${rounds.length} 轮，从近到远排列；点开条目可看全文。`}
        open={open}
        onOpenChange={setOpen}
      >
        <div className="dialog-body tw-history-browser">
          {[...rounds].reverse().map((round, index) => (
            <HistoryRoundBlock
              key={`all:${rounds.length - 1 - index}`}
              round={round}
              fromEnd={index}
              keyPrefix={`all:${rounds.length - 1 - index}`}
            />
          ))}
        </div>
      </Modal>
    </div>
  );
}

export function previousOf(item: WorkspacePosition) {
  return (item.segment?.steps ?? []).filter((step) => step.index < item.index).sort((a, b) => b.index - a.index)[0];
}

export function PreviousHandoff({ step }: { step: WorkspacePosition | undefined }) {
  if (!step) return <p className="tw-empty">没有上一步</p>;
  const text = actualOutputText(step.models[0]).trim();
  const tools = step.executions.map((execution) => ({
    name: execution.name || "未命名",
    state: execution.record?.level === "ERROR" ? "报错" : isBlankPayload(executionValue(execution)) ? "返回为空" : "有返回",
  }));
  return (
    <div className="tw-handoff">
      <p>
        <b>步骤 {step.index}</b>
        {tools.length === 0 && <span>没有工具调用</span>}
        {tools.map((tool) => (
          <span key={tool.name} className={tool.state === "有返回" ? "" : "is-warn"}>
            {tool.name} · {tool.state}
          </span>
        ))}
      </p>
      {text ? (
        <details className="tw-fold tw-history">
          <summary>
            <span className="tw-tag">文本</span>
            <span className="tw-line">{preview(text)}</span>
          </summary>
          <TraceValue value={text} />
        </details>
      ) : (
        <p className="tw-empty">没有写下文本</p>
      )}
    </div>
  );
}
