const str = (value) => typeof value === 'string' ? value : JSON.stringify(value) ?? '';

export function roleOf(message) {
  const role = message?.role ?? message?.type ?? message?.kwargs?.type ?? '';
  if (['user', 'human', 'HumanMessage'].includes(role) || message?.id?.at?.(-1) === 'HumanMessage') return 'user';
  if (['assistant', 'ai', 'AIMessage'].includes(role) || message?.id?.at?.(-1) === 'AIMessage') return 'assistant';
  return role;
}

export function contentText(value) {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(contentText).filter(Boolean).join('\n');
  if (typeof value === 'object') {
    if (value.kwargs && 'content' in value.kwargs) return contentText(value.kwargs.content);
    if (value.data && 'content' in value.data) return contentText(value.data.content);
    if ('text' in value) return contentText(value.text);
    if ('content' in value) return contentText(value.content);
    return str(value);
  }
  return String(value);
}

export function messagesOf(value) {
  return Array.isArray(value) ? value : Array.isArray(value?.messages) ? value.messages : [];
}

// 工具名链（会话级定位用）：按时间序取 Trace 里模型实际发起的工具调用名。
// 主源 = GENERATION 输出里的 tool_calls（内网形态 output.tool_calls:[{name,args}]；
// 导出形态 output.messages[].tool_calls:[{function:{name}}]）；
// 整条 Trace 无生成调用时回退 TOOL 记录名。只取名字，不带参数与结果。
export function toolNamesOfTrace(trace) {
  const observations = Array.isArray(trace?.observations) ? [...trace.observations] : [];
  observations.sort((a, b) =>
    (new Date(a.startTime ?? 0).getTime() || 0) - (new Date(b.startTime ?? 0).getTime() || 0) ||
    String(a.id ?? '').localeCompare(String(b.id ?? '')));
  const names = [];
  const push = (calls) => {
    for (const call of Array.isArray(calls) ? calls : []) {
      const name = call?.function?.name ?? call?.name;
      if (name) names.push(String(name));
    }
  };
  for (const observation of observations) {
    if (observation.type !== 'GENERATION') continue;
    const output = observation.output;
    if (!output || typeof output !== 'object') continue;
    push(output.tool_calls);
    for (const message of messagesOf(output)) {
      push(message?.tool_calls ?? message?.kwargs?.tool_calls);
    }
  }
  if (!names.length) {
    for (const observation of observations) {
      if (observation.type === 'TOOL' && observation.name) names.push(String(observation.name));
    }
  }
  return names;
}
