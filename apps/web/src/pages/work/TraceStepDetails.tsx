import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Observation } from "../../domain/data";
import type {
  WorkspacePosition,
  WorkspaceSegment,
  Execution,
} from '@agent-optimize/shared/trace-workspace.mjs';
import {
  actualOutputText,
  callArgs,
  callName,
  messageContent,
  toolCalls,
} from '@agent-optimize/shared/trace-workspace.mjs';
import {
  definitionFor,
  historyEntries,
  isBlankPayload,
  parsePayload,
  reasoningText,
  skillHeading,
  systemSections,
  toolCatalog,
  type ToolDefinition,
} from '@agent-optimize/shared/step-reading.mjs';
import { contentText, recordText } from "../../api/realData";
import { Modal } from "../../components/ui";

export function TraceValue({ value }: { value: unknown }) {
  if (value == null) return <p className="tw-empty">未记录</p>;
  return (
    <pre className="tw-value">
      {typeof value === "string" ? value : recordText(value)}
    </pre>
  );
}
export function ScopeLink({
  group,
  caller,
  onEnter,
}: {
  group: WorkspaceSegment;
  caller: string;
  onEnter: (id: string, caller: string) => void;
}) {
  return (
    <button
      className="tw-scope-link"
      onClick={() => onEnter(group.id, caller)}
      title={`运行记录 ${group.containerId}`}
    >
      <span className="tw-tag">
        {group.kind === "agent" ? "Agent" : "Workflow"}
      </span>
      <span>{group.name}</span>
      <small>{group.steps.length} 步</small>
      <span>进入 ›</span>
    </button>
  );
}

function preview(value: string, limit = 72) {
  const flat = value.replace(/\s+/g, " ").trim();
  if (!flat) return "（正文为空）";
  return flat.length > limit ? flat.slice(0, limit) + "…" : flat;
}

function executionValue(execution: Execution) {
  let value = execution.result
    ? contentText(messageContent(execution.result))
    : execution.directOutput;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      /* 非 JSON 文本保持原样。 */
    }
  }
  const envelope =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  if (
    envelope &&
    typeof envelope.content === "string" &&
    Object.keys(envelope).every((key) => ["content", "tool_call_id"].includes(key))
  )
    return envelope.content;
  return value ?? null;
}

function Payload({ value, empty }: { value: unknown; empty: string }) {
  const parsed = parsePayload(value);
  if (parsed.kind === "empty") return <p className="tw-empty">{empty}</p>;
  if (parsed.kind === "text") return <p className="tw-prose">{parsed.text}</p>;
  if (parsed.kind === "invalid")
    return (
      <>
        <p className="tw-muted">这段返回不是 JSON</p>
        <TraceValue value={parsed.raw} />
      </>
    );
  return (
    <div className="tw-payload">
      <TraceValue value={parsed.data} />
    </div>
  );
}

type Card = {
  key: string;
  kind: "tool" | "skill" | "run";
  name: string;
  description: string;
  hasDefinition: boolean;
  parameters: unknown;
  args: unknown;
  unmatched: boolean;
  result: unknown;
  missingRecord: boolean;
  body: string;
  errorMessage: string;
};

type Problem = { id: string; name: string; message: string };

function problemsFor(
  item: WorkspacePosition,
  model: Observation | undefined,
  nodeRecord: Observation | undefined,
  byId?: Map<string, Observation>,
): Problem[] {
  const ids = "errorIds" in item.source ? item.source.errorIds : [];
  const records = [
    model,
    nodeRecord,
    ...item.executions.map((execution) => execution.record),
    ...ids.map((id: string) => byId?.get(id)),
  ].filter((record): record is Observation => Boolean(record));
  return [...new Map(records.map((record) => [record.id, record])).values()]
    .filter((record) => record.level === "ERROR")
    .map((record) => ({
      id: record.id,
      name: record.name || "未命名记录",
      message: record.statusMessage?.trim() || "未记录错误说明",
    }));
}

function cardsFor(item: WorkspacePosition, model?: Observation): Card[] {
  const catalog = model ? toolCatalog(model.input) : [];
  const recorded = new Set(item.executions.map((execution) => execution.call?.id).filter(Boolean));
  const cards: Card[] = item.executions.map((execution, index) => {
    const skill = execution.skillLoad;
    const result = executionValue(execution);
    if (skill) {
      const body = typeof result === "string" ? result : contentText(result);
      return {
        key: execution.recordId + ":" + index,
        kind: "skill",
        name: skill.skillId,
        description: skillHeading(body),
        hasDefinition: false,
        parameters: null,
        args: execution.args,
        result,
        missingRecord: Boolean(execution.missing),
        unmatched: false,
        body,
        errorMessage: execution.record?.level === "ERROR" ? execution.record.statusMessage?.trim() || "未记录错误说明" : "",
      };
    }
    const definition = definitionFor(catalog, execution.name);
    return {
      key: execution.recordId + ":" + index,
      kind: execution.recordedCall || execution.call ? "tool" : "run",
      name: execution.name,
      description: definition?.description ?? "",
      hasDefinition: Boolean(definition),
      parameters: definition?.parameters ?? null,
      args: execution.args,
      result,
      missingRecord: Boolean(execution.missing),
      unmatched: false,
      body: "",
      errorMessage: execution.record?.level === "ERROR" ? execution.record.statusMessage?.trim() || "未记录错误说明" : "",
    };
  });
  for (const [index, call] of toolCalls(model?.output).entries()) {
    if (call.id && recorded.has(call.id)) continue;
    const name = callName(call);
    const definition = definitionFor(catalog, name);
    cards.push({
      key: "unmatched:" + (call.id ?? index),
      kind: "tool",
      name,
      description: definition?.description ?? "",
      hasDefinition: Boolean(definition),
      parameters: definition?.parameters ?? null,
      args: callArgs(call),
      result: undefined,
      missingRecord: false,
      unmatched: true,
      body: "",
      errorMessage: "",
    });
  }
  return cards;
}

function returnState(card: Card) {
  if (card.unmatched) return "没有对应执行记录";
  if (card.missingRecord) return "未记录执行内容";
  if (card.errorMessage) return "报错";
  if (card.kind !== "skill" && isBlankPayload(card.result)) return "返回为空";
  return "有返回";
}

function errorText(card: Card) {
  const fromResult = contentText(card.result).trim();
  if (fromResult) return fromResult;
  const raw = card.errorMessage.trim();
  if (!raw) return "未记录错误说明";
  try {
    const parsed = JSON.parse(raw.replace(/'/g, '"'));
    const text = contentText(parsed).trim();
    if (text) return text;
  } catch {
    /* statusMessage 可能是 Python repr，下面再抽 text 字段。 */
  }
  const matched = raw.match(/['"]text['"]\s*:\s*['"]((?:\\.|[^'\\"])*)['"]/);
  return matched ? matched[1].replace(/\\'/g, "'").replace(/\\"/g, '"') : raw;
}

function ResultBody({ card }: { card: Card }) {
  if (card.unmatched) return <p className="tw-flag">没有对应执行记录</p>;
  if (card.missingRecord) return <p className="tw-flag">未记录执行内容</p>;
  if (card.kind === "skill")
    return card.body.trim() ? <TraceValue value={card.body} /> : <p className="tw-empty">未记录说明正文</p>;
  if (card.errorMessage) return <p className="tw-error-msg">{errorText(card)}</p>;
  return <Payload value={card.result} empty="返回为空" />;
}

function CallRows({ card }: { card: Card }) {
  const state = returnState(card);
  const warned = state !== "有返回";
  const showArgs = card.kind !== "skill";
  const showSpec = card.kind === "tool";
  const kindLabel = card.kind === "skill" ? "Skill" : card.kind === "tool" ? "工具" : "执行";
  const spec = showSpec ? (
    <>
      <div className="tw-rowline">
        <h4>说明</h4>
        {card.description ? (
          <p className="tw-prose tw-clamp">{card.description}</p>
        ) : (
          <p className="tw-empty">{card.hasDefinition ? "这条工具定义没有说明" : "输入里没有这条工具的说明"}</p>
        )}
      </div>
      <div className="tw-rowline">
        <h4>参数定义</h4>
        {card.parameters == null ? (
          <p className="tw-empty">未记录参数定义</p>
        ) : (
          <TraceValue value={card.parameters} />
        )}
      </div>
    </>
  ) : null;
  const args = showArgs ? (
    <div className="tw-rowline">
      <h4>入参</h4>
      <Payload value={card.args} empty="未记录入参" />
    </div>
  ) : null;
  const result = (
    <div className="tw-rowline">
      <h4>结果</h4>
      <ResultBody card={card} />
    </div>
  );
  return (
    <div className={warned ? "tw-call-rows is-warn" : "tw-call-rows"}>
      <div className="tw-rowline">
        <h4>{kindLabel}</h4>
        <p className="tw-call-name">
          <strong>{card.name || "未命名"}</strong>
          <em className={warned ? "is-warn" : ""}>{state}</em>
        </p>
      </div>
      {card.errorMessage ? (
        <>
          {args}
          {result}
          {spec}
        </>
      ) : (
        <>
          {spec}
          {args}
          {result}
        </>
      )}
    </div>
  );
}

function SystemPromptSections({ sections }: { sections: { title: string; body: string }[] }) {
  const [active, setActive] = useState(0);
  const current = sections[Math.min(active, sections.length - 1)] ?? sections[0];
  return (
    <div className="tw-sections">
      <div className="tw-section-tabs" role="tablist" aria-label="系统提示词组成">
        {sections.map((section, index) => (
          <button
            key={section.title + ":" + index}
            type="button"
            role="tab"
            aria-selected={index === active}
            onClick={() => setActive(index)}
          >
            {section.title}
          </button>
        ))}
      </div>
      <div className="tw-section-panel" role="tabpanel">
        {current.body.trim() ? <TraceValue value={current.body} /> : <p className="tw-empty">这一段没有正文</p>}
      </div>
    </div>
  );
}

function CallList({ cards }: { cards: Card[] }) {
  if (!cards.length)
    return (
      <div className="tw-rowline">
        <h4>工具</h4>
        <p className="tw-empty">这一步没有工具或 Skill 调用</p>
      </div>
    );
  const list = cards.map((card) => <CallRows key={card.key} card={card} />);
  if (cards.length < 3) return <>{list}</>;
  return (
    <details className="tw-call-group">
      <summary>{cards.length} 个调用</summary>
      {list}
    </details>
  );
}

export function stepProblems(
  item: WorkspacePosition,
  model: Observation | undefined,
  nodeRecord: Observation | undefined,
  byId?: Map<string, Observation>,
) {
  return problemsFor(item, model, nodeRecord, byId);
}

export function StatusBadge({ problems }: { problems: Problem[] }) {
  if (!problems.length) return <span className="tw-status-badge is-ok">正常</span>;
  return <span className="tw-status-badge is-error">报错</span>;
}

function ToolCatalog({ catalog, used }: { catalog: ToolDefinition[]; used: string[] }) {
  const usedSet = new Set(used);
  const usedTools = catalog.filter((tool) => usedSet.has(tool.name));
  const otherTools = catalog.filter((tool) => !usedSet.has(tool.name));
  const ordered = [...usedTools, ...otherTools];
  const missing = [...new Set(used.filter((name) => name && !catalog.some((tool) => tool.name === name)))];
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const selected = ordered.find((tool) => tool.name === active) ?? ordered[0] ?? null;

  useEffect(() => {
    if (!open || !active || !listRef.current) return;
    const node = listRef.current.querySelector(
      `[data-tool-name="${CSS.escape(active)}"]`,
    ) as HTMLElement | null;
    node?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  function openBrowser(focusName?: string) {
    setActive(focusName || usedTools[0]?.name || ordered[0]?.name || null);
    setOpen(true);
  }

  if (!catalog.length && !missing.length) return <p className="tw-empty">输入里没有工具定义</p>;
  const usedLabel =
    usedTools.length === 0
      ? "本步未使用工具"
      : usedTools.length === 1
        ? usedTools[0].name
        : `${usedTools[0].name} 等 ${usedTools.length} 个`;
  return (
    <div className="tw-tools">
      <p className="tw-inline-summary" aria-label="可用工具摘要">
        {usedTools.length > 0 ? (
          <button
            type="button"
            className="tw-inline-summary-main"
            onClick={() => openBrowser(usedTools[0].name)}
          >
            {usedLabel}
            <small>本步使用</small>
          </button>
        ) : (
          <span className="tw-inline-summary-muted">{usedLabel}</span>
        )}
        {otherTools.length > 0 && (
          <span className="tw-inline-summary-muted">
            · 其余 {otherTools.length} 个
          </span>
        )}
        {catalog.length > 0 && (
          <button
            type="button"
            className="tw-inline-summary-link"
            onClick={() => openBrowser(usedTools[0]?.name)}
          >
            查看更多
          </button>
        )}
      </p>
      {missing.length > 0 && <p className="tw-flag">清单里没有：{missing.join("、")}</p>}
      <Modal
        title="可使用的工具列表"
        description="点左侧工具查看说明与参数；本步用过的已标出。"
        open={open}
        onOpenChange={setOpen}
      >
        <div className="dialog-body tw-tool-browser">
          <div className="tw-tool-browser-list" ref={listRef} role="tablist" aria-label="工具列表">
            {ordered.map((tool) => {
              const selectedChip = tool.name === (selected?.name ?? "");
              return (
                <button
                  key={tool.name}
                  type="button"
                  role="tab"
                  data-tool-name={tool.name}
                  aria-selected={selectedChip}
                  className={[
                    usedSet.has(tool.name) ? "is-used" : "",
                    selectedChip ? "is-active" : "",
                  ]
                    .filter(Boolean)
                    .join(" ")}
                  onClick={() => setActive(tool.name)}
                >
                  <span>{tool.name}</span>
                  {usedSet.has(tool.name) && <small>本步使用</small>}
                </button>
              );
            })}
          </div>
          <div className="tw-tool-browser-detail" role="tabpanel">
            {selected ? (
              <>
                <header>
                  <strong>{selected.name}</strong>
                  {usedSet.has(selected.name) && <span className="tw-tag">本步使用</span>}
                </header>
                {selected.description ? (
                  <p className="tw-prose">{selected.description}</p>
                ) : (
                  <p className="tw-empty">没有工具说明</p>
                )}
                <div className="tw-call-part">
                  <h4>参数定义</h4>
                  {selected.parameters == null ? (
                    <p className="tw-empty">未记录参数定义</p>
                  ) : (
                    <TraceValue value={selected.parameters} />
                  )}
                </div>
              </>
            ) : (
              <p className="tw-empty">没有可查看的工具</p>
            )}
          </div>
        </div>
      </Modal>
    </div>
  );
}

type HistoryEntry = { label: string; name: string; stepLabel: string; text: string };

function historyRounds(entries: HistoryEntry[]) {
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

function HistoryList({ entries }: { entries: HistoryEntry[] }) {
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

function previousOf(item: WorkspacePosition) {
  return (item.segment?.steps ?? []).filter((step) => step.index < item.index).sort((a, b) => b.index - a.index)[0];
}

function PreviousHandoff({ step }: { step: WorkspacePosition | undefined }) {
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

const phaseTabs = [
  ["seen", "这一步看到的"],
  ["decide", "这一步的决定"],
  ["handoff", "这一步交出"],
] as const;

type PhaseTab = (typeof phaseTabs)[number][0];

function PhaseTabs({
  tab,
  onChange,
  action,
  children,
}: {
  tab: PhaseTab;
  onChange: (id: PhaseTab) => void;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="tw-phase-block" aria-label="步骤材料">
      <div className="tw-phase-tabs" role="tablist" aria-label="步骤阶段">
        {phaseTabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => onChange(id)}
          >
            {label}
          </button>
        ))}
        {action}
      </div>
      <div className="tw-phase-panel" role="tabpanel">
        {children}
      </div>
    </section>
  );
}

function SeenBody({
  item,
  model,
  traceInput,
}: {
  item: WorkspacePosition;
  model?: Observation;
  traceInput: string;
}) {
  const sections = model ? systemSections(model.input) : [];
  const catalog = model ? toolCatalog(model.input) : [];
  const used = cardsFor(item, model).filter((card) => card.kind === "tool").map((card) => card.name);
  const earlier = (item.segment?.steps ?? []).filter((step) => step.index < item.index);
  const history = model ? historyEntries(model.input, traceInput, earlier) : [];
  const historyRoundCount = historyRounds(history).length;
  if (!model) return <p className="tw-empty">本步未找到模型调用</p>;
  return (
    <>
      <div className="tw-rowline">
        <h4>系统提示词</h4>
        <div>
          {sections.length ? (
            <SystemPromptSections sections={sections} />
          ) : (
            <p className="tw-empty">没有系统提示词</p>
          )}
        </div>
      </div>
      <div className="tw-rowline">
        <div className="tw-row-label">
          <h4>可用工具</h4>
          {catalog.length > 0 && (
            <span className="tw-row-count">【{catalog.length}个】</span>
          )}
        </div>
        <ToolCatalog key={item.key} catalog={catalog} used={used} />
      </div>
      <div className="tw-rowline">
        <h4>上一步交出</h4>
        <PreviousHandoff step={previousOf(item)} />
      </div>
      <div className="tw-rowline">
        <div className="tw-row-label">
          <h4>历史消息</h4>
          {historyRoundCount > 0 && (
            <span className="tw-row-count">【{historyRoundCount}轮】</span>
          )}
        </div>
        <div>
          {history.length ? (
            <HistoryList entries={history} />
          ) : (
            <p className="tw-empty">没有更早的对话或工具返回</p>
          )}
        </div>
      </div>
    </>
  );
}

function HandoffBody({ cards, text }: { cards: Card[]; text: string }) {
  const blanks = cards.filter((card) => card.kind !== "skill" && returnState(card) === "返回为空");
  return (
    <>
      <div className="tw-rowline">
        <h4>文本</h4>
        <p>{text ? preview(text, 96) : "没有写下文本"}</p>
      </div>
      <div className="tw-rowline">
        <h4>返回</h4>
        <p>
          {cards.length
            ? cards.map((card) => `${card.name || "未命名"} · ${returnState(card)}`).join("；")
            : "没有工具或 Skill 调用"}
        </p>
      </div>
      {text && blanks.length > 0 && (
        <p className="tw-flag">写下的文本有内容，{blanks.map((card) => card.name).join("、")} 的返回为空。</p>
      )}
    </>
  );
}

export function TraceStepDetails({
  item,
  traceInput,
  traceOutput,
  nodeRecord,
  byId,
  onContext,
  onEnter,
}: {
  item: WorkspacePosition;
  traceInput: string;
  traceOutput: string;
  nodeRecord?: Observation;
  byId?: Map<string, Observation>;
  onContext: (model: Observation) => void;
  onEnter: (id: string, caller: string) => void;
}) {
  if (item.kind === "boundary") {
    const raw = item.key === "input" ? traceInput : traceOutput;
    const empty = !String(raw ?? "").trim();
    return (
      <section className="tw-phase tw-boundary-copy">
        <h3>{item.key === "input" ? "用户请求" : "最终回复"}</h3>
        {empty ? (
          <p className="tw-boundary-empty">
            <span>{item.key === "input" ? "未记录用户请求" : "未记录最终回复"}</span>
            {item.key === "input" ? "输入里没有可提取的文本。" : "输出里没有可提取的文本。"}
          </p>
        ) : (
          <p className="tw-boundary-body">{raw}</p>
        )}
        <p className="tw-method-hint">
          {item.key === "input"
            ? "这是这次任务的起点。后面每一步都拿它对照。"
            : "这是这次运行交出去的结果。"}
        </p>
      </section>
    );
  }
  if (item.kind === "flow-step") {
    const blank = isBlankPayload(nodeRecord?.output);
    return (
      <FlowStepPhases
        key={item.key}
        blank={blank}
        item={item}
        nodeRecord={nodeRecord}
        onEnter={onEnter}
      />
    );
  }
  const model = item.models[0];
  const cards = cardsFor(item, model);
  const text = actualOutputText(model).trim();
  const thought = reasoningText(model?.output).trim();
  return (
    <AgentStepPhases
      key={item.key}
      item={item}
      model={model}
      cards={cards}
      text={text}
      thought={thought}
      traceInput={traceInput}
      onContext={onContext}
      onEnter={onEnter}
    />
  );
}

function FlowStepPhases({
  blank,
  item,
  nodeRecord,
  onEnter,
}: {
  blank: boolean;
  item: WorkspacePosition;
  nodeRecord?: Observation;
  onEnter: (id: string, caller: string) => void;
}) {
  const [tab, setTab] = useState<PhaseTab>("seen");
  return (
    <PhaseTabs tab={tab} onChange={setTab}>
      {tab === "seen" && (
        <div className="tw-rowline">
          <h4>收到</h4>
          <Payload value={nodeRecord?.input} empty="未记录节点输入" />
        </div>
      )}
      {tab === "decide" && (
        <>
          <div className={blank ? "tw-call-rows is-warn" : "tw-call-rows"}>
            <div className="tw-rowline">
              <h4>节点</h4>
              <p className="tw-call-name">
                <strong>{item.rawName || "未记录节点名称"}</strong>
                <em className={blank ? "is-warn" : ""}>{blank ? "返回为空" : "有输出"}</em>
              </p>
            </div>
            <div className="tw-rowline">
              <h4>输出</h4>
              <div>
                {blank && <p className="tw-flag">返回为空</p>}
                <Payload value={nodeRecord?.output} empty="未记录节点输出" />
              </div>
            </div>
          </div>
          {item.children.map((child) => (
            <ScopeLink key={child.id} group={child} caller={item.key} onEnter={onEnter} />
          ))}
        </>
      )}
      {tab === "handoff" && (
        <p>{blank ? "交给下一步的节点输出是空的。" : "交给下一步的是这个节点的输出。"}</p>
      )}
    </PhaseTabs>
  );
}

function AgentStepPhases({
  item,
  model,
  cards,
  text,
  thought,
  traceInput,
  onContext,
  onEnter,
}: {
  item: WorkspacePosition;
  model?: Observation;
  cards: Card[];
  text: string;
  thought: string;
  traceInput: string;
  onContext: (model: Observation) => void;
  onEnter: (id: string, caller: string) => void;
}) {
  const [tab, setTab] = useState<PhaseTab>("seen");
  return (
    <PhaseTabs
      tab={tab}
      onChange={setTab}
      action={
        tab === "seen" && model ? (
          <button type="button" className="tw-phase-action" onClick={() => onContext(model)}>
            完整上下文
          </button>
        ) : null
      }
    >
      {tab === "seen" && <SeenBody item={item} model={model} traceInput={traceInput} />}
      {tab === "decide" && (
        <>
          <div className="tw-rowline">
            <h4>思考</h4>
            {thought ? (
              <div className="tw-thought">
                <TraceValue value={thought} />
              </div>
            ) : (
              <p className="tw-empty">没有单独的思考文本</p>
            )}
          </div>
          <CallList cards={cards} />
          {item.children.map((child) => (
            <ScopeLink key={child.id} group={child} caller={item.key} onEnter={onEnter} />
          ))}
          <div className="tw-rowline">
            <h4>写下的文本</h4>
            {text ? <p className="tw-prose tw-clamp">{text}</p> : <p className="tw-empty">没有写下文本</p>}
          </div>
        </>
      )}
      {tab === "handoff" && <HandoffBody cards={cards} text={text} />}
    </PhaseTabs>
  );
}
