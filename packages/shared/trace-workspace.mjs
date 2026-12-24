import { messagesOf, roleOf, contentText } from "./read-message.mjs";
import { semanticTreeFromModel } from "./trace-semantic.mjs";

const list = (value) => (Array.isArray(value) ? value : []);
const unique = (values) => [...new Set(values.filter(Boolean))];
export const messageContent = (message) =>
  message?.content ?? message?.kwargs?.content ?? message?.data?.content;
export const callIdOf = (message) =>
  message?.tool_call_id ?? message?.kwargs?.tool_call_id;

export function toolCalls(value) {
  if (!value || typeof value !== "object") return [];
  if (Array.isArray(value)) {
    return value.flatMap((item) =>
      item?.type === "tool_call" || (item?.name && "args" in item)
        ? [item]
        : toolCalls(item),
    );
  }
  const direct = value.tool_calls ?? value.kwargs?.tool_calls;
  if (Array.isArray(direct)) return direct;
  return list(messagesOf(value)).flatMap(toolCalls);
}

export function callName(call) {
  return call?.name ?? call?.function?.name ?? "";
}
export function callArgs(call) {
  const value = call?.args ?? call?.function?.arguments;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

function isToolDefinition(message) {
  if (callIdOf(message)) return false;
  const content = messageContent(message);
  return Boolean(
    content &&
      !Array.isArray(content) &&
      typeof content === "object" &&
      ((content.type === "function" && content.function) ||
        (content.type === "tool" && content.input_schema) ||
        (content.input_schema && content.name)),
  );
}

export function classifyInput(input) {
  const messages = messagesOf(input) ?? [];
  const groups = {
    system: [],
    conversation: [],
    results: [],
    definitions: [],
    other: [],
  };
  for (const [index, message] of messages.entries()) {
    const role = roleOf(message);
    const group = isToolDefinition(message)
      ? "definitions"
      : role === "system" || role === "developer"
        ? "system"
        : role === "tool" && callIdOf(message)
          ? "results"
          : ["user", "assistant"].includes(role)
            ? "conversation"
            : "other";
    groups[group].push({ message, index });
  }
  // Some exporters store tool definitions outside messages. Keep these separately counted.
  const externalDefinitions = !Array.isArray(input) ? list(input?.tools) : [];
  return {
    messages,
    groups,
    externalDefinitions,
    rawEntryCount: messages.length,
  };
}

function executionsFor(step, byId) {
  return list(step.actions).flatMap((action) => {
    const annotations = {
      skillLoad: action.skillLoad ?? null,
      childContainerId: action.child?.containerId ?? null,
    };
    const record = byId.get(action.recordId);
    if (!record)
      return [
        {
          ...annotations,
          name: action.name || "未命名执行记录",
          recordId: action.recordId,
          missing: true,
        },
      ];
    const calls = toolCalls(record.input);
    const results = list(messagesOf(record.output)).filter(
      (message) => roleOf(message) === "tool" && callIdOf(message),
    );
    if (calls.length)
      return calls.map((call) => ({
        ...annotations,
        name: callName(call) || action.name || record.name,
        call,
        args: callArgs(call),
        record,
        recordId: record.id,
        // Match exact IDs; do not attach an adjacent result to an unrelated call.
        result: call.id
          ? results.find((result) => callIdOf(result) === call.id)
          : undefined,
        recordedCall: true,
      }));
    const args =
      record.input &&
      typeof record.input === "object" &&
      !Array.isArray(record.input) &&
      "args" in record.input
        ? record.input.args
        : record.input;
    const directCallId = callIdOf(record.input) ?? callIdOf(record.output);
    return [
      {
        ...annotations,
        name: action.name || record.name || "未命名执行记录",
        record,
        recordId: record.id,
        call: directCallId
          ? { id: directCallId, name: action.name || record.name, args }
          : null,
        args,
        directOutput: record.output,
        recordedCall: record.type === "TOOL",
      },
    ];
  });
}

export function projectTrace(trace) {
  const byId = new Map(trace.observations.map((record) => [record.id, record]));
  const positions = new Map();
  const segments = [];
  const segmentById = new Map();
  const visit = (segment, depth = 0, parentKey = null) => {
    const id = segment.containerId ?? `anonymous-segment:${segments.length}`;
    // Repeated references stay navigable; already-seen segments are not copied or recursed again.
    if (segmentById.has(id)) return segmentById.get(id);
    const group = {
      ...segment,
      source: segment,
      id,
      depth,
      parentKey,
      steps: [],
    };
    segmentById.set(id, group);
    segments.push(group);
    for (const [index, source] of list(segment.steps).entries()) {
      const key = `step:${source.decisionId ?? source.containerId ?? segment.containerId + ":" + index}`;
      const models = unique([source.decisionId, ...list(source.modelIds)])
        .map((id) => byId.get(id))
        .filter(Boolean);
      const executions = executionsFor(source, byId);
      const position = {
        key,
        index: index + 1,
        kind: source.kind,
        source,
        segment: group,
        title:
          source.kind === "flow-step"
            ? `流程节点 ${index + 1}`
            : `步骤 ${index + 1}`,
        rawName:
          source.kind === "flow-step"
            ? (byId.get(source.containerId)?.name ?? source.name)
            : "",
        models,
        executions,
        children: [],
        skillReads: list(source.actions)
          .filter((action) => action.skillLoad)
          .map((action) => ({
            ...action.skillLoad,
            recordId: action.recordId,
          })),
        ids: unique([
          source.containerId,
          ...list(source.recordIds),
          ...list(source.modelIds),
          source.decisionId,
          ...Object.values(source.phases ?? {}).flat(),
          ...list(source.actions).flatMap((action) => [
            action.recordId,
            ...list(action.wrapperIds),
          ]),
        ]),
      };
      group.steps.push(position);
      positions.set(key, position);
      const children = [
        source.child,
        ...list(source.children),
        ...list(source.actions).flatMap((action) => [action.child, ...list(action.children)]),
      ].filter(Boolean);
      position.children = children
        .map((child) => visit(child, depth + 1, key))
        .filter(Boolean);
    }
    group.children = list(segment.children)
      .map((child) => visit(child, depth + 1))
      .filter(Boolean);
    return group;
  };
  const semanticTree = trace.semanticModel ? semanticTreeFromModel(trace.semanticModel) : trace.semanticTree;
  const roots = list(semanticTree?.sections)
    .map((segment) => visit(segment))
    .filter(Boolean);
  const inputIds =
    semanticTree?.boundaryIn?.recordIds ??
    trace.mapping?.requestIds ??
    [];
  const outputIds =
    semanticTree?.boundaryOut?.recordIds ??
    trace.mapping?.deliveryIds ??
    [];
  positions.set("input", {
    key: "input",
    title: "请求接收",
    ids: inputIds,
    kind: "boundary",
  });
  positions.set("output", {
    key: "output",
    title: "输出交付",
    ids: outputIds,
    kind: "boundary",
  });
  const mainSteps = roots.flatMap((group) => group.steps);
  return {
    trace,
    byId,
    roots,
    segments,
    segmentById,
    positions,
    mainSteps,
    mainOrder: ["input", ...mainSteps.map((step) => step.key), "output"],
    modelCount: [...positions.values()].reduce(
      (n, p) => n + (p.models?.length ?? 0),
      0,
    ),
    toolCount: [...positions.values()].reduce(
      (n, p) => n + (p.executions?.filter((e) => e.recordedCall).length ?? 0),
      0,
    ),
  };
}

export function actualOutputText(model) {
  const output = model?.output;
  if (output?.role || output?.type || output?.kwargs)
    return contentText(messageContent(output));
  return "";
}
