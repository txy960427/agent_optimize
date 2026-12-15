// 一次性解剖：长尾样本 e6741607（工具运行条件 13.4 万 / 总问 16.1 万 的来源）。
// 看 5.6 万字符的大结果到底是哪个工具产的、在哪些材料里重复出现、环境线索是什么。
import { createExportStore } from "../services/api/export-store.mjs";
import {
  deskInputBreakdown,
  deskStepOutput,
  deskDecisionBreakdown,
  deskToolRuntimeBreakdown,
  deskEnvironmentBreakdown,
} from "../apps/web/src/domain/decision-desk";
import { workspaceFor } from "../apps/web/src/domain/workspace";
import { stepToolEvidence, associatedModels } from "../apps/web/src/domain/practice";
import { contentText, recordText } from "../apps/web/src/api/realData";
import { normalizeAssistPreviewText } from "@agent-optimize/shared/assist-preview-text.mjs";
import { summarizeGateMaterials } from "@agent-optimize/shared/assist-gate.mjs";
import { summarizeDecisionMaterials } from "@agent-optimize/shared/assist-decision.mjs";

const TRACE_ID = "e6741607cf3820169b4b9aaf21d58f9f";
const store = createExportStore();
await store.load();
const trace: any = await store.detail(TRACE_ID);

console.log(`trace ${TRACE_ID}：observations ${trace.observations.length} 条`);
for (const o of trace.observations) {
  const outLen = String(contentText(o.output ?? "") || recordText(o.output ?? "")).length;
  console.log(`  ${o.type ?? "?"} ${String(o.name ?? o.model ?? "").slice(0, 40)} level=${o.level ?? "-"} 输出 ${outLen} 字`);
}

const inv0: any = { loop: 1, issueBrief: "x", expected: "x", symptom: "x" };
const data = workspaceFor(trace, inv0);
const item = (data.mainSteps as any[])[0];
const options = associatedModels(trace, { ...inv0, loop: 1, location: { key: item.key, label: "l", entry: "D1" } });
const autoChosen = options.length === 1 ? options[0].model : undefined;
const inv: any = {
  ...inv0, loop: 1,
  location: { key: item.key, label: "l", entry: autoChosen ? "D1" : "H4" },
  modelObservationId: autoChosen?.id, observationId: autoChosen?.id ?? item.ids[0],
};
const model =
  trace.observations.find((o: any) => o.id === inv.modelObservationId) ??
  trace.observations.find((o: any) => o.id === inv.observationId && o.type === "GENERATION");
const relatedTools: any[] = stepToolEvidence(trace, inv);
console.log(`\n步骤1：模型 ${model?.id}（${model?.name ?? model?.model}），关联工具记录 ${relatedTools.length} 条`);
for (const r of relatedTools) {
  const text = normalizeAssistPreviewText(contentText(r.output).trim() || recordText(r.output));
  console.log(`  工具 ${r.name} → 结果 ${text.length} 字；头 200：${text.slice(0, 200).replace(/\n/g, " ")}`);
  if (text.length > 5000) {
    console.log(`      ……尾 200：${text.slice(-200).replace(/\n/g, " ")}`);
  }
}

const evidenceSource: any = {
  input: model?.input,
  output: model?.output,
  tools: relatedTools.map((record: any) => ({
    id: record.id, name: record.name,
    text: normalizeAssistPreviewText(contentText(record.output).trim() || recordText(record.output)),
  })),
  environment: deskEnvironmentBreakdown({ stepObservations: [model, ...relatedTools].filter(Boolean), traceObservations: trace.observations }).records,
  inputPrefix: `observation:${model.id}.input`,
  outputPrefix: `observation:${model.id}.output`,
};
const inputBreakdown = deskInputBreakdown(evidenceSource.input, evidenceSource.inputPrefix);
const stepOutput = deskStepOutput(evidenceSource.output);

// —— 总问材料：历史相关 / 前序步骤 / 本步对照 里都有什么 ——
const gate = summarizeGateMaterials(inputBreakdown, { stepOutput, stepResults: evidenceSource.tools });
console.log(`\n【总问材料】`);
console.log(`系统提示词 ${(gate.rules ?? []).length} 段，合计 ${(gate.rules ?? []).reduce((a: number, r: string) => a + r.length, 0)} 字`);
for (const turn of gate.historyRelated ?? []) {
  console.log(`历史相关 轮${turn.turn} ${turn.title}：${turn.entries.length} 条`);
  for (const e of turn.entries) console.log(`    ${e.label} → ${String(e.text ?? "").length} 字`);
}
for (const s of gate.taskFeedback?.priorSteps ?? []) {
  console.log(`前序步骤 ${s.step} ${s.title}：回复 ${String(s.reply ?? "").length} 字，决策 ${s.decisions.length} 条，结果 ${s.results.length} 条`);
  for (const r of s.results) console.log(`    结果 ${r.label} → ${String(r.text ?? "").length} 字`);
}
const cs = gate.taskFeedback?.currentStep;
console.log(`本步对照：回复 ${String(cs?.reply ?? "").length} 字，决策 ${cs?.decisions?.length ?? 0} 条，结果 ${cs?.results?.length ?? 0} 条`);
for (const r of cs?.results ?? []) console.log(`    结果 ${r.label} → ${String(r.text ?? "").length} 字`);

// —— 目录 JSON 格式开销：pretty vs 紧凑 vs 纯描述 ——
const decision = summarizeDecisionMaterials(deskDecisionBreakdown({ ...evidenceSource, stepResults: evidenceSource.tools }));
const pretty = JSON.stringify(decision.tools, null, 2).length;
const compact = JSON.stringify(decision.tools).length;
const descTotal = (decision.tools ?? []).reduce((a: number, t: any) => a + String(t.text ?? "").length, 0);
const paramsTotal = (decision.tools ?? []).reduce((a: number, t: any) => a + String(t.paramsNote ?? "").length, 0);
const schemaTotal = (decision.tools ?? []).reduce((a: number, t: any) => a + (t.schema != null ? JSON.stringify(t.schema).length : 0), 0);
console.log(`\n【模型判断目录】条目 ${decision.tools.length}：pretty ${pretty} / 紧凑 ${compact} / 描述 ${descTotal} / 参数摘要 ${paramsTotal} / schema ${schemaTotal}`);
const gatePretty = JSON.stringify(gate.tools, null, 2).length;
const gateCompact = JSON.stringify(gate.tools).length;
console.log(`【总问目录】条目 ${(gate.tools ?? []).length}：pretty ${gatePretty} / 紧凑 ${gateCompact} / 描述 ${(gate.tools ?? []).reduce((a: number, t: any) => a + String(t.text ?? "").length, 0)}`);

// —— 工具运行条件：环境线索是什么 ——
const runtime = deskToolRuntimeBreakdown(
  { ...evidenceSource, stepResults: evidenceSource.tools, stepObservations: [model, ...relatedTools].filter(Boolean), traceObservations: trace.observations },
  "prior",
);
console.log(`\n【工具运行条件】调用 ${runtime.calls.length} 条，环境线索 ${runtime.environmentClues.length} 条`);
for (const c of runtime.calls) {
  console.log(`  调用 ${c.name} status=${c.status} 结果 ${String(c.result?.text ?? "").length} 字`);
}
for (const clue of runtime.environmentClues) {
  console.log(`  线索 ${clue.name} → ${String(clue.text ?? "").length} 字；头 200：${String(clue.text ?? "").slice(0, 200).replace(/\n/g, " ")}`);
}
