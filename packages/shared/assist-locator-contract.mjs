export function locateEnvelopeError(data, rows, kind) {
  if (data.version != null && ![1, 2].includes(Number(data.version)))
    return "定位输出的 version 不受支持。";
  if (data.askUser != null && typeof data.askUser !== "string")
    return "askUser 必须是文字或 null。";
  if (data.candidates != null && !Array.isArray(data.candidates))
    return "candidates 必须是数组。";
  if (
    kind === "step" &&
    data.entryUsed != null &&
    !["keyword", "status", "compare"].includes(data.entryUsed)
  )
    return "entryUsed 不是有效的定位入口。";
  const roles =
    kind === "step"
      ? ["first_fault", "related", "later_cascade"]
      : ["first_unexpected", "related", "later_cascade"];
  for (const c of data.candidates ?? []) {
    if (!c || typeof c !== "object") return "候选记录无效。";
    if (c.role != null && !roles.includes(c.role)) return "候选 role 无效。";
    if (
      c.confidence != null &&
      !["high", "medium", "low"].includes(c.confidence)
    )
      return "候选 confidence 无效。";
    if (c.reason != null && typeof c.reason !== "string")
      return "候选 reason 必须是文字。";
  }
  // v1 迁移适配仍允许按已提供的序号回退；v2 合同要求 id 与序号一致。
  for (const c of Number(data.version ?? 2) >= 2
    ? [...(data.candidates ?? []), ...(data.focus ? [data.focus] : [])]
    : []) {
    const id = kind === "step" ? c.positionKey : c.traceId;
    const index = Number(kind === "step" ? c.stepIndex : c.traceIndex);
    if (id) {
      const at = rows.findIndex(
        (row) => (kind === "step" ? row.positionKey : row.id) === id,
      );
      if (at < 0) return "定位位置不在本次材料范围内。";
      if (
        index &&
        Number(kind === "step" ? (rows[at].index ?? at + 1) : at + 1) !== index
      )
        return "定位 id 与序号不一致。";
    }
  }
  if (kind === "trace") {
    if (data.tasks != null && !Array.isArray(data.tasks))
      return "tasks 必须是数组。";
    for (const task of data.tasks ?? [])
      if (
        !Array.isArray(task.traceIndexes) ||
        task.traceIndexes.some(
          (i) => !Number.isInteger(i) || i < 1 || i > rows.length,
        )
      )
        return "任务段含有无效的 Trace 序号。";
    if (
      data.selectedTaskId &&
      !(data.tasks ?? []).some((t) => t.id === data.selectedTaskId)
    )
      return "selectedTaskId 不在本次任务段中。";
  }
  return null;
}
