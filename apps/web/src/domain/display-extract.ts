// 展示提取层：只做人话摘要，不改原始数据。原始JSON永远可以从折叠入口取证。
import type { Observation } from "./data";

type BreakdownRow = {
  key: string;
  label: string;
  hint: string;
  count: number;
};

/**
 * 埋点构成：把原始 Observation 按用户能懂的类别分组。
 * 分类顺序即展示顺序；总数恒等于埋点数，不丢不重。
 */
export function observationBreakdown(
  observations: Observation[],
): BreakdownRow[] {
  const groups: Record<string, number> = {};
  const bump = (key: string) => (groups[key] = (groups[key] ?? 0) + 1);
  for (const o of observations) {
    const name = o.name ?? "";
    if (o.type === "GENERATION") bump("model");
    else if (o.type === "TOOL") bump("tool");
    else if (/Middleware\.|\.before_|\.after_/.test(name)) bump("framework");
    else if (name === "model" || name === "tools") bump("wrapper");
    else if ((o as { isRootObservation?: boolean }).isRootObservation)
      bump("overview");
    else bump("other");
  }
  const defs: BreakdownRow[] = [
    { key: "overview", label: "运行整体", hint: "整次请求的入口记录：用户请求与最终回复", count: 0 },
    { key: "model", label: "模型调用", hint: "真正调用大模型的地方，含输入提示词与产出", count: 0 },
    { key: "tool", label: "工具执行", hint: "模型决定执行的动作，如查询状态、读取文件", count: 0 },
    { key: "framework", label: "框架处理", hint: "运行前后自动执行的中间件（注入技能、跟踪线程等），毫秒级", count: 0 },
    { key: "wrapper", label: "环节容器", hint: "把模型调用或工具执行包起来的框架节点，内容在子记录里", count: 0 },
    { key: "other", label: "其他记录", hint: "未归入以上类别的埋点，保留原文可查", count: 0 },
  ];
  return defs
    .map((d) => ({ ...d, count: groups[d.key] ?? 0 }))
    .filter((d) => d.count > 0);
}
