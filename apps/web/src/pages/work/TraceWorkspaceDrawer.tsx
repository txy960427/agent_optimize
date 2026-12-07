import { useState } from "react";
import type { Observation } from "../../domain/data";
import type { RealTrace } from "../../api/realData";
import { contentText, roleOf } from "../../api/realData";
import {
  classifyInput,
  messageContent,
  toolCalls,
} from '@agent-optimize/shared/trace-workspace.mjs';
import { PracticeDrawer } from "./PracticeDrawer";
import { RecordReader, type Reference } from "./RecordReader";
import { TraceValue } from "./TraceStepDetails";

export type WorkspaceDrawer =
  | { kind: "records"; ids: string[]; title: string }
  | { kind: "context"; model: Observation }
  | { kind: "mapping" };
export function TraceWorkspaceDrawer({
  view,
  trace,
  onClose,
  onReference,
  notify,
}: {
  view: WorkspaceDrawer | null;
  trace: RealTrace;
  onClose: () => void;
  onReference: (reference: Reference) => void;
  notify: (text: string) => void;
}) {
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const input =
    view?.kind === "context" ? classifyInput(view.model.input) : null;
  const names: Record<string, string> = {
    system: "系统指令",
    conversation: "用户与历史内容",
    results: "工具返回",
    definitions: "工具定义",
    other: "其他记录",
  };
  return (
    <PracticeDrawer
      open={!!view}
      onClose={onClose}
      title={
        view?.kind === "context"
          ? "模型实际输入"
          : view?.kind === "records"
            ? view.title
            : "拆解依据"
      }
      description="原始记录只读；关闭后返回当前核对位置。"
    >
      {view?.kind === "mapping" && (
        <>
          <p>
            输入与输出是 Trace 的外层边界。Agent 决策循环、Workflow
            节点与子运行按现有语义映射分别阅读，完整观测记录始终保留。
          </p>
          <p>
            步骤名使用序号和实际记录名，不依赖业务摘要。时间相邻不证明因果；Skill
            读取线索不证明已成功加载或遵循。
          </p>
          <p>
            “输入／执行／输出”是阅读分区，不替代指南中的六环节。模型输入条目数包含系统指令、历史与工具定义，不等于对话轮次。
          </p>
          <p>
            {trace.observations.length} 个埋点 · 来源{" "}
            {trace.sources.join("、")}
          </p>
          {trace.mapping.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </>
      )}
      {view?.kind === "records" &&
        [...new Set(view.ids)]
          .map((id) => trace.observations.find((record) => record.id === id))
          .filter((record): record is Observation => !!record)
          .map((record) => (
            <details
              key={record.id}
              className="tw-drawer-record"
              onToggle={(event) => {
                const open = event.currentTarget.open;
                setOpened((old) =>
                  old[record.id] === open ? old : { ...old, [record.id]: open },
                );
              }}
            >
              <summary>
                {record.type} · {record.name} <code>{record.id}</code>
              </summary>
              {opened[record.id] && (
                <RecordReader
                  record={record}
                  traceId={trace.id}
                  onReference={onReference}
                  notify={notify}
                />
              )}
            </details>
          ))}
      {input && view?.kind === "context" && (
        <>
          <p>
            以下按本次导出的输入内容归类。工具定义不是工具执行次数；完整数组保留在原始输入中。
          </p>
          {Object.entries(input.groups)
            .filter(([, entries]) => entries.length)
            .map(([kind, entries]) => (
              <details
                key={kind}
                className="tw-drawer-record"
                open={kind === "conversation"}
              >
                <summary>
                  {names[kind]} · {entries.length} 项
                </summary>
                {kind === "definitions" && (
                  <p>这些是提供给模型的工具说明，不表示已调用。</p>
                )}
                {entries.map(({ message, index }) => {
                  const definition = messageContent(message) as
                    | { function?: { name?: string }; name?: string }
                    | undefined;
                  return (
                    <section key={index}>
                      <h3>
                        {kind === "definitions"
                          ? (definition?.function?.name ??
                            definition?.name ??
                            "工具定义")
                          : roleOf(message)}{" "}
                        <small>原输入条目 {index + 1}</small>
                      </h3>
                      <TraceValue
                        value={
                          kind === "definitions"
                            ? messageContent(message)
                            : contentText(messageContent(message))
                        }
                      />
                      {toolCalls(message).length > 0 && (
                        <TraceValue value={toolCalls(message)} />
                      )}
                    </section>
                  );
                })}
              </details>
            ))}
          {input.externalDefinitions.length > 0 && (
            <details className="tw-drawer-record">
              <summary>
                独立 tools 字段 · {input.externalDefinitions.length} 项
              </summary>
              <TraceValue value={input.externalDefinitions} />
            </details>
          )}
          <details className="tw-drawer-record">
            <summary>原始输入 JSON · 输入数组 {input.rawEntryCount} 项</summary>
            <RecordReader
              record={view.model}
              traceId={trace.id}
              onReference={onReference}
              notify={notify}
            />
          </details>
        </>
      )}
    </PracticeDrawer>
  );
}
