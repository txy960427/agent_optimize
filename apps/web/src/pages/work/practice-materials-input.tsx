import { useState } from "react";
import Markdown from "react-markdown";
import { Quote } from "lucide-react";
import {
  assemblyMaterialParts,
  deskAssemblyStructure,
  ENVIRONMENT_ALERT_EMPTY,
  ENVIRONMENT_FAILURE_EMPTY,
  ENVIRONMENT_INDIRECT_NOTE,
  ENVIRONMENT_TAG_EMPTY,
  historyMaterialParts,
  inputMaterialParts,
  type DeskEvidenceItem,
  type DeskHistoryActionBreakdown,
  type DeskHistoryBreakdown,
  type DeskToolRuntimeBreakdown,
  type DeskInputBreakdown,
  type DeskStepOutput,
} from "../../domain/decision-desk";
import { EntryBody, EnvironmentMaterials, ExecutionMaterials, executionStatusLabel, JsonBlock } from "./practice-materials-judge";

/** Tab 短名；完整名见 inputMaterialParts / assemblyMaterialParts。 */
const inputTabLabels: Record<string, string> = {
  taskFeedback: "任务与反馈",
  rules: "系统提示词",
  historyRelated: "历史相关",
  tools: "Skill·工具",
};

const historyTabLabels: Record<string, string> = {
  history: "会话历史",
  knowledge: "记忆知识",
  taskState: "任务状态",
};

function tabFilled(breakdown: DeskInputBreakdown, id: string): boolean {
  if (id === "taskFeedback") return !!(breakdown.task || breakdown.priorSteps.length);
  if (id === "rules") return breakdown.rules.some((item) => !item.empty);
  if (id === "historyRelated") return breakdown.earlierTurns.length > 0;
  if (id === "tools") return breakdown.tools.some((item) => !item.empty);
  return false;
}

function historyTabFilled(breakdown: DeskHistoryBreakdown, id: string): boolean {
  if (id === "history") return breakdown.history.some((item) => !item.empty);
  if (id === "knowledge") return breakdown.knowledge.some((item) => !item.empty);
  if (id === "taskState") return breakdown.taskState.some((item) => !item.empty);
  return false;
}

function DecisionBlock({
  decisions,
}: {
  decisions: { name: string; args: unknown; argsText: string }[];
}) {
  return (
    <>
      {decisions.map((decision, decisionIndex) => (
        <div key={`decision:${decisionIndex}:${decision.name}`}>
          <div className="pt-step-fold-item">
            <em>决策</em>
            <p className="pt-decision-use">使用了工具 {decision.name}</p>
          </div>
          <div className="pt-step-fold-item">
            <em>调用入参</em>
            {decision.args &&
            typeof decision.args === "object" &&
            !Array.isArray(decision.args) &&
            Object.keys(decision.args as object).length ? (
              <JsonBlock value={decision.args} />
            ) : (
              <p>{decision.argsText}</p>
            )}
          </div>
        </div>
      ))}
    </>
  );
}

export function HistoryActionMaterials({
  breakdown,
  onCite,
}: {
  breakdown: DeskHistoryActionBreakdown;
  onCite: (item: DeskEvidenceItem) => void;
}) {
  return (
    <>
      <div className="pt-assembly" aria-label="取回动作概况">
        <div className="pt-assembly-top">
          <strong>{breakdown.summary}</strong>
          <span className="pt-pane-hint">
            历史材料仍空：{breakdown.historyEmpty ? "是（旁证）" : "否"}
          </span>
        </div>
      </div>
      <div className="pt-input-panel">
        <div className="pt-task-rail">
          <article className="pt-input-entry">
            <div className="pt-step-fold-body">
              {breakdown.calls.length ? (
                breakdown.calls.map((call) => (
                  <div key={call.key} className="pt-decision-call">
                    <div className="pt-step-fold-item">
                      <em>调用</em>
                      <p className="pt-decision-use">
                        {call.name}
                        {call.retrievalLike ? (
                          <span className="pt-used-tag">像取回/检索</span>
                        ) : null}
                        <span className="pt-used-tag">{executionStatusLabel[call.status]}</span>
                      </p>
                    </div>
                    <div className="pt-step-fold-item">
                      <em>入参</em>
                      <p>{call.argsText || "无参数"}</p>
                    </div>
                    {call.result ? (
                      <div className="pt-step-fold-item">
                        <em>返回</em>
                        <p>{call.result.text || "（空）"}</p>
                        {call.result.sourcePath ? (
                          <button type="button" onClick={() => onCite(call.result!)}>
                            <Quote size={12} />
                            引用
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                ))
              ) : (
                <p className="is-absent">未见可核对的调用列表</p>
              )}
            </div>
          </article>
        </div>
      </div>
      <HistoryMaterials breakdown={breakdown.historySide} onCite={onCite} />
    </>
  );
}

export function HistoryRetrievalAside({
  breakdown,
  onCite,
}: {
  breakdown: DeskHistoryActionBreakdown;
  onCite: (item: DeskEvidenceItem) => void;
}) {
  const retrieval = breakdown.calls.filter((call) => call.retrievalLike);
  if (!breakdown.calls.length) return null;
  return (
    <div className="pt-assembly" aria-label="取回侧旁证">
      <div className="pt-assembly-top">
        <strong>{breakdown.summary}</strong>
        <span className="pt-pane-hint">
          旁证：区分「没发起/取坏」与「取对了没装进」
        </span>
      </div>
      {retrieval.length ? (
        <div className="pt-step-fold-body">
          {retrieval.map((call) => (
            <div key={call.key} className="pt-decision-call">
              <div className="pt-step-fold-item">
                <em>调用</em>
                <p className="pt-decision-use">
                  {call.name}
                  <span className="pt-used-tag">{executionStatusLabel[call.status]}</span>
                </p>
              </div>
              <div className="pt-step-fold-item">
                <em>入参</em>
                <p>{call.argsText || "无参数"}</p>
              </div>
              {call.result ? (
                <div className="pt-step-fold-item">
                  <em>返回</em>
                  <p>{call.result.text || "（空）"}</p>
                  {call.result.sourcePath ? (
                    <button type="button" onClick={() => onCite(call.result!)}>
                      <Quote size={12} />
                      引用
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : (
        <p className="is-absent">
          未见取回/检索类调用（倾向漏取：本题否 → 下一题核是否已发起）
        </p>
      )}
    </div>
  );
}

export function ToolRuntimeMaterials({
  breakdown,
  onCite,
}: {
  breakdown: DeskToolRuntimeBreakdown;
  onCite: (item: DeskEvidenceItem) => void;
}) {
  return (
    <>
      <div className="pt-assembly" aria-label="失败线索概况">
        <div className="pt-assembly-top">
          <strong>{breakdown.summary}</strong>
        </div>
        {breakdown.priorReason ? (
          <p className="pt-desk-note">
            <em>工具侧判定理由</em> {breakdown.priorReason}
          </p>
        ) : (
          <p className="pt-desk-note">尚未记录上游 H4 判断依据。</p>
        )}
      </div>
      <ExecutionMaterials
        breakdown={{
          summary: breakdown.summary,
          calls: breakdown.calls,
          orphanResults: [],
        }}
        onCite={onCite}
      />
      <EnvironmentMaterials
        breakdown={{
          summary: breakdown.summary,
          alerts: breakdown.environmentClues.filter((item) => item.kind === "alert"),
          failureHints: breakdown.environmentClues.filter(
            (item) => item.kind === "failure_hint",
          ),
          tags: [],
          alertEmptyText: ENVIRONMENT_ALERT_EMPTY,
          failureEmptyText: ENVIRONMENT_FAILURE_EMPTY,
          tagEmptyText: ENVIRONMENT_TAG_EMPTY,
          records: breakdown.environmentClues.map((clue) => ({
            id: clue.id,
            name: clue.name,
            text: clue.text,
            sourcePath: clue.sourcePath,
          })),
          empty: !breakdown.environmentClues.length,
          note: ENVIRONMENT_INDIRECT_NOTE,
        }}
        onCite={onCite}
      />
    </>
  );
}

export function HistoryMaterials({
  breakdown,
  onCite,
}: {
  breakdown: DeskHistoryBreakdown;
  onCite: (item: DeskEvidenceItem) => void;
}) {
  const [part, setPart] = useState("history");
  const active = historyMaterialParts.find(([id]) => id === part) ?? historyMaterialParts[0];
  const rows =
    active[0] === "knowledge"
      ? breakdown.knowledge
      : active[0] === "taskState"
        ? breakdown.taskState
        : breakdown.history;
  return (
    <>
      <div className="pt-input-tabs" role="tablist" aria-label="历史相关取回">
        {historyMaterialParts.map(([id, label]) => {
          const filled = historyTabFilled(breakdown, id);
          const short = historyTabLabels[id] ?? label;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              title={label}
              aria-label={`${label}（${filled ? "有" : "无"}）`}
              aria-selected={id === active[0]}
              data-filled={filled ? "yes" : "no"}
              onClick={() => setPart(id)}
            >
              {short}
              <small>{filled ? "有" : "无"}</small>
            </button>
          );
        })}
      </div>
      <div className="pt-input-panel" role="tabpanel">
        {rows.every((item) => item.empty) ? (
          <p className="is-absent">{rows[0]?.text || "这一类没有对应消息"}</p>
        ) : (
          rows
            .filter((item) => !item.empty)
            .map((item) => (
              <article key={item.key} className="pt-input-entry">
                <em>{item.label}</em>
                <EntryBody item={item} />
                {item.sourcePath ? (
                  <button type="button" onClick={() => onCite(item)}>
                    <Quote size={12} />
                    引用
                  </button>
                ) : null}
              </article>
            ))
        )}
      </div>
    </>
  );
}

export function InputMaterials({
  breakdown,
  stepOutput,
  stepResults,
  variant = "input",
}: {
  breakdown: DeskInputBreakdown;
  stepOutput: DeskStepOutput;
  stepResults: { id: string; name: string; text: string }[];
  variant?: "input" | "assembly";
}) {
  const assembly = variant === "assembly";
  const parts = assembly ? assemblyMaterialParts : inputMaterialParts;
  const [part, setPart] = useState(assembly ? "rules" : "taskFeedback");
  const [openKey, setOpenKey] = useState("");
  const [priorsOpen, setPriorsOpen] = useState(false);
  const [openPriorKey, setOpenPriorKey] = useState("");
  const [currentOpen, setCurrentOpen] = useState(!assembly);
  const active = parts.find(([id]) => id === part) ?? parts[0];
  const structure = assembly ? deskAssemblyStructure(breakdown) : null;
  const stepToolNames = new Set(stepOutput.decisions.map((item) => item.name).filter(Boolean));
  const tools = breakdown.tools
    .filter((item) => !item.empty && item.kind === "tool")
    .slice()
    .sort(
      (left, right) =>
        Number(stepToolNames.has(right.label)) - Number(stepToolNames.has(left.label)) ||
        Number(!!right.usedInRound) - Number(!!left.usedInRound),
    );
  const skills = breakdown.tools.filter((item) => !item.empty && item.kind === "skill");
  const toolAbsent = breakdown.tools.every((item) => item.empty);
  const priorCount = breakdown.priorSteps.length;
  const hasCurrent = !stepOutput.empty || stepResults.length > 0;
  return (
    <>
      {structure ? (
        <div className="pt-assembly" aria-label="装配结构">
          <div className="pt-assembly-top">
            <strong>装配结构</strong>
            {structure.specPending ? (
              <span className="pt-assembly-spec" title={structure.specText}>
                暂无装配规范
              </span>
            ) : null}
          </div>
          <div className="pt-assembly-flow" role="tablist" aria-label="Prompt 装配材料">
            {structure.slots.map((slot, index) => (
              <span key={slot.id} className="pt-assembly-slot">
                {index > 0 ? <span className="pt-assembly-arrow">→</span> : null}
                <button
                  type="button"
                  role="tab"
                  title={slot.label}
                  aria-label={`${slot.label}（${slot.filled ? "有" : "无"}）`}
                  aria-selected={part === slot.id}
                  aria-current={part === slot.id}
                  data-filled={slot.filled ? "yes" : "no"}
                  onClick={() => setPart(slot.id)}
                >
                  {slot.short}
                  <small>{slot.filled ? "有" : "无"}</small>
                </button>
              </span>
            ))}
          </div>
        </div>
      ) : (
        <div
          className="pt-input-tabs"
          role="tablist"
          aria-label="本步模型输入"
        >
          {parts.map(([id, label]) => {
            const filled = tabFilled(breakdown, id);
            const short = inputTabLabels[id] ?? label;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                title={label}
                aria-label={`${label}（${filled ? "有" : "无"}）`}
                aria-selected={id === active[0]}
                data-filled={filled ? "yes" : "no"}
                onClick={() => setPart(id)}
              >
                {short}
                <small>{filled ? "有" : "无"}</small>
              </button>
            );
          })}
        </div>
      )}
      <div className="pt-input-panel" role="tabpanel">
        {active[0] === "tools" ? (
          toolAbsent ? (
            <p className="is-absent">{breakdown.tools[0]?.text || "这次输入里没有。"}</p>
          ) : (
            <>
              <p className="pt-catalog-count">
                {tools.length} 个工具，{skills.length} 个技能
              </p>
              <ul className="pt-catalog">
                {[...tools, ...skills].map((item) => {
                  const open = openKey === item.key;
                  const names = (item.parameters ?? []).map((parameter) => parameter.name);
                  const usedInStep = stepToolNames.has(item.label);
                  const used = usedInStep || !!item.usedInRound;
                  return (
                    <li key={item.key} data-used={used ? "yes" : undefined}>
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setOpenKey(open ? "" : item.key)}
                      >
                        <span className="pt-kind">{item.kind === "skill" ? "技能" : "工具"}</span>
                        <span className="pt-catalog-title">
                          <strong>{item.label}</strong>
                          {usedInStep ? (
                            <span className="pt-used-tag">本步用过</span>
                          ) : item.usedInRound ? (
                            <span className="pt-used-tag">本轮用过</span>
                          ) : null}
                        </span>
                        {item.text ? <span className="pt-desc">{item.text}</span> : null}
                        {names.length ? <span className="pt-extra">{names.join("、")}</span> : null}
                      </button>
                      {open ? (
                        <div className="pt-catalog-detail">
                          {item.text ? <p>{item.text}</p> : null}
                          {item.parameters?.length ? (
                            <ul>
                              {item.parameters.map((parameter) => (
                                <li key={parameter.name}>
                                  <b>{parameter.name}</b>
                                  {parameter.detail ? <span>{parameter.detail}</span> : null}
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </>
          )
        ) : active[0] === "taskFeedback" ? (
          <div className="pt-task-rail">
            {breakdown.task ? (
              <article className="pt-input-entry">
                <em>{breakdown.task.label}</em>
                <EntryBody item={breakdown.task} />
              </article>
            ) : (
              <p className="is-absent">本轮未见用户任务。</p>
            )}
            <details
              className="pt-input-entry pt-step-fold"
              open={currentOpen}
              onToggle={(event) => setCurrentOpen(event.currentTarget.open)}
            >
              <summary>
                <em>本步决策</em>
              </summary>
              <div className="pt-step-fold-body">
                {hasCurrent ? (
                  <>
                    {stepOutput.text ? (
                      <div className="pt-step-fold-item">
                        <em>发言</em>
                        <p>{stepOutput.text}</p>
                      </div>
                    ) : null}
                    <DecisionBlock decisions={stepOutput.decisions} />
                    {stepResults.map((item) => (
                      <div key={item.id} className="pt-step-fold-item">
                        <em>工具结果 · {item.name || "未命名"}</em>
                        {(() => {
                          const trimmed = item.text.trim();
                          if (
                            (trimmed.startsWith("{") || trimmed.startsWith("[")) &&
                            trimmed.length
                          ) {
                            try {
                              return <JsonBlock value={JSON.parse(trimmed)} />;
                            } catch {
                              /* fallthrough */
                            }
                          }
                          return item.text ? <p>{item.text}</p> : <p className="is-absent">无返回正文</p>;
                        })()}
                      </div>
                    ))}
                    {!stepOutput.decisions.length && !stepOutput.text && !stepResults.length ? (
                      <p className="is-absent">本步未见决策或工具返回。</p>
                    ) : null}
                  </>
                ) : (
                  <p className="is-absent">本步未见决策或工具返回。</p>
                )}
              </div>
            </details>
            {priorCount ? (
              <details
                className="pt-input-entry pt-step-fold"
                open={priorsOpen}
                onToggle={(event) => setPriorsOpen(event.currentTarget.open)}
              >
                <summary>
                  <em>前序步骤（{priorCount}）</em>
                </summary>
                <div className="pt-step-fold-body pt-prior-list">
                  {breakdown.priorSteps.map((step) => (
                    <details
                      key={step.key}
                      className="pt-prior-item"
                      open={openPriorKey === step.key}
                      onToggle={(event) => {
                        event.stopPropagation();
                        const next = event.currentTarget.open;
                        setOpenPriorKey(
                          next ? step.key : openPriorKey === step.key ? "" : openPriorKey,
                        );
                      }}
                    >
                      <summary>
                        <em>{step.title}</em>
                      </summary>
                      <div className="pt-step-fold-body">
                        {step.reply ? (
                          <div className="pt-step-fold-item">
                            <em>发言</em>
                            <EntryBody item={step.reply} />
                          </div>
                        ) : null}
                        <DecisionBlock decisions={step.decisions} />
                        {step.results.map((item) => (
                          <div key={item.key} className="pt-step-fold-item">
                            <em>{item.label}</em>
                            <EntryBody item={item} />
                          </div>
                        ))}
                      </div>
                    </details>
                  ))}
                </div>
              </details>
            ) : (
              <article className="pt-input-entry">
                <em>前序步骤</em>
                <p className="is-absent">当前多半是本轮第一步，输入里还没有前序步骤。</p>
              </article>
            )}
          </div>
        ) : active[0] === "rules" ? (
          breakdown.rules.every((item) => item.empty) ? (
            <p className="is-absent">{breakdown.rules[0]?.text || "这次输入里没有。"}</p>
          ) : (
            breakdown.rules
              .filter((item) => !item.empty)
              .map((item) => (
                <article key={item.key} className="pt-input-entry pt-system-prompt">
                  <div className="pt-md">
                    <Markdown>{item.text}</Markdown>
                  </div>
                </article>
              ))
          )
        ) : (
          <>
            {assembly ? (
              <p className="pt-assembly-tab-note">
                本节点不主核取回对错（上一节点已判）；这里只看历史相关信息是否作为输入块被装入。
              </p>
            ) : null}
            {breakdown.earlierTurns.length === 0 ? (
              <p className="is-absent">没有更早轮次（本 Trace 可能从当前用户话开始）。</p>
            ) : (
              <div className="pt-task-rail">
                <article className="pt-input-entry">
                  <em>更早轮次（{breakdown.earlierTurns.length}）</em>
                </article>
                {breakdown.earlierTurns.map((turn) => (
                  <details key={turn.key} className="pt-input-entry pt-step-fold">
                    <summary>
                      <em>{turn.title}</em>
                    </summary>
                    <div className="pt-step-fold-body">
                      {turn.entries.map((item) => (
                        <div key={item.key} className="pt-step-fold-item">
                          <em>{item.label}</em>
                          <EntryBody item={item} />
                        </div>
                      ))}
                    </div>
                  </details>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
}
