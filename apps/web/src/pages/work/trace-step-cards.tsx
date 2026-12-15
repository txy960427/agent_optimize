import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import type { Observation } from "../../domain/data";
import type { WorkspacePosition } from '@agent-optimize/shared/trace-workspace.mjs';
import { callArgs, callName, toolCalls } from '@agent-optimize/shared/trace-workspace.mjs';
import {
  definitionFor,
  isBlankPayload,
  skillHeading,
  toolCatalog,
  type ToolDefinition,
} from '@agent-optimize/shared/step-reading.mjs';
import { contentText } from "../../api/realData";
import { Modal } from "../../components/ui";
import { Payload, TraceValue, executionValue } from "./trace-step-values";

export type Card = {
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

export function cardsFor(item: WorkspacePosition, model?: Observation): Card[] {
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

export function returnState(card: Card) {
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

export function SystemPromptView({ text }: { text: string }) {
  const source = text.trim();
  if (!source) return <p className="tw-empty">没有系统提示词</p>;
  return (
    <div className="tw-system-prompt" aria-label="系统提示词原文">
      <div className="pt-md">
        <Markdown>{source}</Markdown>
      </div>
    </div>
  );
}

export function CallList({ cards }: { cards: Card[] }) {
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

export function ToolCatalog({ catalog, used }: { catalog: ToolDefinition[]; used: string[] }) {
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
