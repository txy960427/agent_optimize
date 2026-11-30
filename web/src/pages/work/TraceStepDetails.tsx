import type { Observation } from "../../domain/data";
import type {
  WorkspacePosition,
  WorkspaceSegment,
  Execution,
} from "../../../../shared/trace-workspace.mjs";
import {
  actualOutputText,
  callArgs,
  callName,
  classifyInput,
  messageContent,
  toolCalls,
} from "../../../../shared/trace-workspace.mjs";
import { contentText, recordText } from "../../api/realData";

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
export function inputSummary(input: unknown) {
  const { groups, externalDefinitions } = classifyInput(input);
  return [
    ["系统指令", groups.system.length, "项"],
    ["用户与历史", groups.conversation.length, "条"],
    ["工具返回", groups.results.length, "条"],
    ["工具定义", groups.definitions.length + externalDefinitions.length, "项"],
    ["其他", groups.other.length, "项"],
  ]
    .filter(([, count]) => count)
    .map(([name, count, unit]) => (
      <span key={name}>
        {name} {count} {unit}
      </span>
    ));
}
function ExecutionRow({
  execution,
  onRecord,
}: {
  execution: Execution;
  onRecord: (id: string) => void;
}) {
  const args =
    execution.args === undefined ? "未记录" : JSON.stringify(execution.args);
  return (
    <div className="tw-execution">
      <details>
        <summary>
          <span className="tw-tag">
            {execution.recordedCall ? "工具" : "执行记录"}
          </span>
          <code>{execution.name}</code>
          <span className="tw-args" title={args}>
            参数 {args}
          </span>
        </summary>
        <TraceValue value={execution.args} />
      </details>
      <button onClick={() => onRecord(execution.recordId)}>原文</button>
    </div>
  );
}
function previewText(value: unknown, limit = 72) {
  if (value == null || value === "") return "";
  const text = typeof value === "string" ? value : recordText(value);
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return "";
  return flat.length > limit ? flat.slice(0, limit) + "…" : flat;
}
function ExecutionOutput({
  execution,
  multiple,
  onRecord,
}: {
  execution: Execution;
  multiple: boolean;
  onRecord: (id: string) => void;
}) {
  let value = execution.result
    ? contentText(messageContent(execution.result))
    : execution.directOutput;
  if (typeof value === "string") {
    try {
      value = JSON.parse(value);
    } catch {
      /* Keep exact non-JSON text. */
    }
  }
  const envelope =
    value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  const text =
    envelope &&
    typeof envelope.content === "string" &&
    Object.keys(envelope).every((key) =>
      ["content", "tool_call_id"].includes(key),
    );
  const shown = text
    ? envelope!.content
    : (value ?? "当前未找到与本次调用关联的返回内容");
  const preview = previewText(shown) || "未记录返回";
  return (
    <div className="tw-output">
      <header>
        <span className="tw-tag">
          {execution.recordedCall ? "工具返回" : "执行记录输出"}
        </span>
        {multiple && <code>{execution.name}</code>}
      </header>
      <p className="tw-output-preview">{preview}</p>
      <details>
        <summary>原文</summary>
        <TraceValue value={shown} />
        <button onClick={() => onRecord(execution.recordId)}>完整记录</button>
      </details>
    </div>
  );
}
export function TraceStepDetails({
  item,
  traceInput,
  traceOutput,
  nodeRecord,
  modelChoice,
  onModel,
  onContext,
  onRecord,
  onEnter,
}: {
  item: WorkspacePosition;
  traceInput: string;
  traceOutput: string;
  nodeRecord?: Observation;
  modelChoice?: string;
  onModel: (id: string) => void;
  onContext: (model: Observation) => void;
  onRecord: (id: string) => void;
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
            <span>
              {item.key === "input" ? "未记录用户请求" : "未记录最终回复"}
            </span>
            {item.key === "input"
              ? "输入里没有可提取的文本。"
              : "输出里没有可提取的文本。"}
          </p>
        ) : (
          <p className="tw-boundary-body">{raw}</p>
        )}
        <p className="tw-method-hint">
          {item.key === "input"
            ? "这是这次任务的起点。后面每一步都拿它对照：输入已经偏了，就回查上游。"
            : "这是这次运行交出去的结果。拿它对照任务预期，再决定要不要回头找第一处偏差。"}
        </p>
      </section>
    );
  }
  const source = item.source;
  if (item.kind === "flow-step")
    return (
      <>
        <section className="tw-judge" aria-label="这一步要判断什么">
          <h3>这一步要判断</h3>
          <p>输入符合要求、处理或输出异常，才标为候选；输入已经异常，就回查上游。</p>
          <dl>
            <div>
              <dt>输入</dt>
              <dd>{previewText(nodeRecord?.input) || "未记录节点输入"}</dd>
            </div>
            <div>
              <dt>处理</dt>
              <dd>{item.rawName || "未记录节点名称"}</dd>
            </div>
            <div>
              <dt>输出</dt>
              <dd>{previewText(nodeRecord?.output) || "未记录节点输出"}</dd>
            </div>
          </dl>
        </section>
        <section className="tw-phase" data-phase="input">
          <header>
            <h3>输入</h3>
            <span>节点输入</span>
          </header>
          <details>
            <summary>原文</summary>
            <TraceValue value={nodeRecord?.input} />
          </details>
        </section>
        <section className="tw-phase" data-phase="execution">
          <header>
            <h3>执行</h3>
            <span className="tw-tag">Workflow 节点</span>
            <code>{item.rawName}</code>
            <button onClick={() => onRecord(source.containerId!)}>原文</button>
          </header>
          {item.children.map((child) => (
            <ScopeLink
              key={child.id}
              group={child}
              caller={item.key}
              onEnter={onEnter}
            />
          ))}
        </section>
        <section className="tw-phase" data-phase="output">
          <header>
            <h3>输出</h3>
            <span>节点输出</span>
          </header>
          <details>
            <summary>原文</summary>
            <TraceValue value={nodeRecord?.output} />
          </details>
        </section>
      </>
    );
  const model =
    item.models.find((record) => record.id === modelChoice) ??
    (item.models.length === 1 ? item.models[0] : undefined);
  const recorded = new Set(
    item.executions.map((execution) => execution.call?.id).filter(Boolean),
  );
  const unmatched = toolCalls(model?.output).filter(
    (call) => !call.id || !recorded.has(call.id),
  );
  const text = actualOutputText(model).trim();
  const processLine = item.executions.length
    ? item.executions.map((execution) => execution.name).join("、")
    : unmatched.length
      ? unmatched.map((call) => callName(call)).join("、") + "（未关联执行记录）"
      : "未记录工具调用";
  const firstOutput = item.executions[0]
    ? item.executions[0].result
      ? contentText(messageContent(item.executions[0].result))
      : item.executions[0].directOutput
    : text;
  return (
    <>
      <section className="tw-judge" aria-label="这一步要判断什么">
        <h3>这一步要判断</h3>
        <p>输入符合要求、处理或输出异常，才标为候选；输入已经异常，就回查上游。</p>
        <dl>
          <div>
            <dt>输入</dt>
            <dd>
              {model ? (
                inputSummary(model.input)
              ) : item.models.length ? (
                "请选择具体模型调用"
              ) : (
                "本步未找到模型调用"
              )}
            </dd>
          </div>
          <div>
            <dt>处理</dt>
            <dd>{processLine}</dd>
          </div>
          <div>
            <dt>输出</dt>
            <dd>{previewText(firstOutput) || "未记录返回"}</dd>
          </div>
        </dl>
      </section>
      {item.models.length > 1 && (
        <label className="tw-model-picker">
          查看模型调用
          <select
            value={modelChoice ?? ""}
            onChange={(event) => onModel(event.target.value)}
          >
            <option value="">选择实际调用</option>
            {item.models.map((record) => (
              <option key={record.id} value={record.id}>
                {record.name} · {record.id}
              </option>
            ))}
          </select>
        </label>
      )}
      <section className="tw-phase" data-phase="input">
        <header>
          <h3>输入</h3>
          {model && (
            <>
              <div className="tw-input-counts">{inputSummary(model.input)}</div>
              <button onClick={() => onContext(model)}>完整上下文 ↗</button>
            </>
          )}
        </header>
        {!model && (
          <p className="tw-empty">
            {item.models.length
              ? "请选择具体模型调用。"
              : "本步未找到模型调用记录。"}
          </p>
        )}
      </section>
      <section className="tw-phase" data-phase="execution">
        <header>
          <h3>执行</h3>
          {"parallel" in source && source.parallel && (
            <span className="tw-tag">含并行动作</span>
          )}
        </header>
        {item.executions.map((execution, index) => (
          <ExecutionRow
            key={execution.recordId + ":" + index}
            execution={execution}
            onRecord={onRecord}
          />
        ))}
        {unmatched.map((call, index) => (
          <div key={call.id ?? index} className="tw-unmatched">
            <span className="tw-tag">工具调用请求</span>
            <code>{callName(call)}</code>
            <span>未关联执行记录</span>
            <TraceValue value={callArgs(call)} />
          </div>
        ))}
        {!item.executions.length && !unmatched.length && (
          <p className="tw-empty">未记录工具调用。</p>
        )}
        {item.children.map((child) => (
          <ScopeLink
            key={child.id}
            group={child}
            caller={item.key}
            onEnter={onEnter}
          />
        ))}
        {item.skillReads.map((skill) => (
          <button
            className="tw-skill"
            key={skill.recordId}
            onClick={() => onRecord(skill.recordId)}
          >
            Skill 读取线索 · {skill.skillId}
          </button>
        ))}
      </section>
      <section className="tw-phase" data-phase="output">
        <header>
          <h3>输出</h3>
        </header>
        {item.executions.map((execution, index) => (
          <ExecutionOutput
            key={execution.recordId + ":" + index}
            execution={execution}
            multiple={item.executions.length > 1}
            onRecord={onRecord}
          />
        ))}
        {text && (
          <details
            className="tw-model-text"
            open={item.executions.length ? undefined : true}
          >
            <summary>
              <span className="tw-tag">模型文本</span>
            </summary>
            <TraceValue value={text} />
            <button onClick={() => onRecord(model!.id)}>完整模型记录</button>
          </details>
        )}
        {!item.executions.length && !text && (
          <p className="tw-empty">当前未记录可展示的返回内容。</p>
        )}
      </section>
    </>
  );
}
