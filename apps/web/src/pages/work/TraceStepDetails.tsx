import { useState, type ReactNode } from "react";
import type { Observation } from "../../domain/data";
import type { WorkspacePosition } from '@agent-optimize/shared/trace-workspace.mjs';
import { actualOutputText } from '@agent-optimize/shared/trace-workspace.mjs';
import {
  historyEntries,
  isBlankPayload,
  reasoningText,
  systemPromptText,
  toolCatalog,
} from '@agent-optimize/shared/step-reading.mjs';
import { Payload, ScopeLink, TraceValue, preview } from "./trace-step-values";
import {
  Card,
  CallList,
  SystemPromptView,
  ToolCatalog,
  cardsFor,
  returnState,
} from "./trace-step-cards";
import { HistoryList, PreviousHandoff, historyRounds, previousOf } from "./trace-step-history";

export { TraceValue, ScopeLink } from "./trace-step-values";
export { StatusBadge, stepProblems } from "./trace-step-cards";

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
  const prompt = model ? systemPromptText(model.input) : "";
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
        <SystemPromptView text={prompt} />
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
