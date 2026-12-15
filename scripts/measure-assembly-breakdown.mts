// 分解测量：「Prompt 装配」提示词各部分占比 + 重复度；「辅助定位·会话」每条 trace 摘要负载。
// 只构建提示词（buildAssemblyPrompt 直调，材料照实操台连线），不调 LLM。
// 用法：npx tsx scripts/measure-assembly-breakdown.mts
import { createExportStore } from "../services/api/export-store.mjs";
import {
  deskInputBreakdown,
  deskStepOutput,
  deskAssemblyStructure,
} from "../apps/web/src/domain/decision-desk";
import { stepsFor, stepToolEvidence, associatedModels } from "../apps/web/src/domain/practice";
import { workspaceFor } from "../apps/web/src/domain/workspace";
import { decisionQuestionShortLabel } from "../apps/web/src/domain/data";
import { contentText, recordText } from "../apps/web/src/api/realData";
import {
  buildAssemblyPrompt,
  summarizeAssemblyMaterials,
  DEFAULT_ASSEMBLY_CRITERIA_TEXT,
} from "@agent-optimize/shared/assist-assembly.mjs";
import { summarizeStepBackground, withStepBackground } from "@agent-optimize/shared/assist-step-background.mjs";
import { normalizeAssistPreviewText } from "@agent-optimize/shared/assist-preview-text.mjs";
import {
  buildTraceStepsJson,
  buildSessionNeighborsJson,
  formatCascadePriorJson,
} from "@agent-optimize/shared/assist-verdict.mjs";

const BRIEF = "打开 Viewer 应该在前台打开，实际却是后台加载，用户看不到界面";
const PRIOR_REASONS: Record<string, string> = {
  D1: "本步模型输入包含完整任务指令与上下文，未发现缺失关键字段或异常内容，判定为是。",
  H1: "输入中的历史信息与当前任务相关且无明显缺失，历史相关判定为是。",
  H1A: "本步确实发起了历史取回调用，调用参数与返回内容正常，判定为是。",
};
function priorsForH2() {
  return formatCascadePriorJson(
    ["D1", "H1", "H1A"].map((id) => ({
      nodeId: id,
      label: decisionQuestionShortLabel(id),
      decision: "yes",
      reason: PRIOR_REASONS[id] ?? "",
    })),
  );
}

const store = createExportStore();
const loaded = await store.load();
const summaries: any[] = loaded.summaries;

// —— Part B 先行：定位·会话每条 trace 的摘要负载（store 摘要口径 = 最新请求 + 最新回复）——
const perTrace = summaries.map((s) => ({
  id: s.id,
  sessionId: s.sessionId,
  payload: String(s.input ?? "").length + String(s.output ?? "").length,
  inputLen: String(s.input ?? "").length,
  outputLen: String(s.output ?? "").length,
}));
function stats(list: number[]) {
  const s = [...list].sort((a, b) => a - b);
  if (!s.length) return null;
  const at = (p: number) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))];
  const median = s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
  return { n: s.length, min: s[0], median, p90: at(0.9), max: s[s.length - 1], mean: Math.round(s.reduce((a, b) => a + b, 0) / s.length) };
}
console.log("========== 辅助定位·会话：每条 trace 摘要负载（最新请求+最新回复，字符数）==========");
const pt = stats(perTrace.map((t) => t.payload));
const pi = stats(perTrace.map((t) => t.inputLen));
const po = stats(perTrace.map((t) => t.outputLen));
console.log(`合计 input+output | n=${pt!.n} min=${pt!.min} 中位=${pt!.median} p90=${pt!.p90} max=${pt!.max} 均值=${pt!.mean}`);
console.log(`仅最新请求 input  | 中位=${pi!.median} p90=${pi!.p90} max=${pi!.max}`);
console.log(`仅最新回复 output | 中位=${po!.median} p90=${po!.p90} max=${po!.max}`);
const bySession = new Map<string, any[]>();
for (const t of perTrace) {
  if (!t.sessionId) continue;
  if (!bySession.has(t.sessionId)) bySession.set(t.sessionId, []);
  bySession.get(t.sessionId)!.push(t);
}
const sessionTotals = [...bySession.entries()]
  .map(([id, list]) => ({ id, n: list.length, total: list.reduce((a, b) => a + b.payload, 0) }))
  .sort((a, b) => b.total - a.total);
console.log("会话总负载 Top 5（每条 trace 约 +120 字 id/序号等 JSON 开销）：");
for (const s of sessionTotals.slice(0, 5)) console.log(`  ${String(s.total).padStart(7)} 字  会话 ${s.id}（${s.n} 条 trace，均 ${Math.round(s.total / s.n)} 字/条）`);

// —— Part A：Prompt 装配提示词分解 ——
console.log("\n========== Prompt 装配：提示词各部分分解 ==========");
type Row = {
  user: number; system: number;
  rawInput: number;           // 模型输入全文（actualMessages 文本合计）
  structure: number;          // 装配结构（含 actualMessages 全文）
  structureMessagesOnly: number; // 装配结构里 actualMessages 占的部分
  rules: number; history: number; taskFeedback: number; tools: number;
  background: number; traceSteps: number; neighbors: number; prior: number;
  taskCopies: number;         // 任务文本出现在几个部分
  toolCount: number; usedToolCount: number;
  toolDescChars: number; toolSchemaChars: number;
};
const rows: Row[] = [];
let positions = 0;
for (const s of summaries) {
  const detail = await store.detail(s.id);
  if (!detail) continue;
  const trace = detail;
  const inv0: any = { loop: 1, issueBrief: BRIEF, expected: BRIEF, symptom: BRIEF };
  const data = workspaceFor(trace, inv0);
  const label = (position: any) =>
    `${data.segments.length > 1 && position.segment ? position.segment.name + " / " : ""}${position.title}`;
  for (const item of data.mainSteps as any[]) {
    positions += 1;
    const options = associatedModels(trace, {
      ...inv0, loop: item.index || 1, location: { key: item.key, label: label(item), entry: "D1" },
    });
    const autoChosen = options.length === 1 ? options[0].model : undefined;
    const inv: any = {
      ...inv0, loop: item.index || 1,
      location: { key: item.key, label: label(item), entry: autoChosen ? "D1" : "H4" },
      modelObservationId: autoChosen?.id, observationId: autoChosen?.id ?? item.ids[0],
    };
    const stepLabel = inv.location?.label || `步骤 ${inv.loop}`;
    const model =
      trace.observations.find((o: any) => o.id === inv.modelObservationId) ??
      trace.observations.find((o: any) => o.id === inv.observationId && o.type === "GENERATION");
    if (!model) continue;
    const relatedTools: any[] = stepToolEvidence(trace, inv);
    const inputPrefix = `observation:${model.id}.input`;
    const outputPrefix = `observation:${model.id}.output`;
    const inputBreakdown = deskInputBreakdown(model.input, inputPrefix);
    const stepOutput = deskStepOutput(model.output);
    const structure = deskAssemblyStructure(inputBreakdown);
    const background = summarizeStepBackground({ inputBreakdown, stepOutput });
    const materials = withStepBackground(
      summarizeAssemblyMaterials(inputBreakdown, { structure }),
      background,
    );
    const traceStepsJson = buildTraceStepsJson(stepsFor(trace, inv), inv.loop);
    const sessionNeighborsJson = buildSessionNeighborsJson(
      [
        { id: trace.id, time: trace.startTime || "", stepCount: trace.loopCount || trace.generationCount || 0 },
        ...(trace.related || []).map((t: any) => ({
          id: t.id, time: t.startTime || "", stepCount: t.loopCount || t.generationCount || 0,
        })),
      ].sort((a: any, b: any) => String(a.time).localeCompare(String(b.time))),
      trace.id,
    );
    const prompt = buildAssemblyPrompt({
      issueBrief: BRIEF,
      sessionId: trace.sessionId,
      traceId: trace.id,
      stepLabel,
      stepIndex: inv.loop,
      stepCount: trace.loopCount || trace.generationCount || "",
      observationName: model.name || model.model || "",
      traceStepsJson,
      sessionNeighborsJson,
      cascadePriorJson: priorsForH2(),
      criteriaText: DEFAULT_ASSEMBLY_CRITERIA_TEXT,
      materials,
    });
    const v = prompt.variables as Record<string, any>;
    const assembly = materials.assembly ?? {};
    const structureJson = JSON.stringify(assembly, null, 2);
    const structureWithoutMessages = JSON.stringify({ ...assembly, actualMessages: [] }, null, 2);
    const rawInput = (inputBreakdown.actualMessages ?? []).reduce(
      (a: number, m: any) => a + String(m.text ?? "").length, 0,
    );
    const taskText = String(inputBreakdown.task?.text ?? "");
    const probe = taskText.length >= 40 ? taskText.slice(0, 40) : taskText;
    let taskCopies = 0;
    if (probe) {
      for (const section of [v.taskFeedbackJson, v.stepBackgroundJson, structureJson]) {
        if (String(section ?? "").includes(probe)) taskCopies += 1;
      }
    }
    const toolItems = (materials.tools ?? []) as any[];
    const toolDescChars = toolItems.reduce((a: number, t: any) => a + String(t.text ?? "").length, 0);
    const toolSchemaChars = toolItems.reduce(
      (a: number, t: any) => a + (t.schema != null ? JSON.stringify(t.schema).length : 0), 0,
    );
    rows.push({
      user: prompt.user.length,
      system: prompt.system.length,
      rawInput,
      structure: v.assemblyStructureJson.length,
      structureMessagesOnly: Math.max(0, structureJson.length - structureWithoutMessages.length),
      rules: v.rulesText.length,
      history: v.historyRelatedJson.length,
      taskFeedback: v.taskFeedbackJson.length,
      tools: v.toolsCatalogJson.length,
      background: v.stepBackgroundJson.length,
      traceSteps: v.traceStepsJson.length,
      neighbors: v.sessionNeighborsJson.length,
      prior: v.cascadePriorJson.length,
      taskCopies,
      toolCount: toolItems.length,
      usedToolCount: toolItems.filter((t: any) => t.usedInRound).length,
      toolDescChars,
      toolSchemaChars,
    });
  }
}

function med(key: keyof Row) {
  const st = stats(rows.map((r) => Number(r[key] ?? 0)));
  return st!;
}
const userMed = med("user");
console.log(`位置数 ${positions}，有效 ${rows.length}`);
console.log(`user 提示词总长：中位 ${userMed.median} / p90 ${userMed.p90} / max ${userMed.max}；system 中位 ${med("system").median}`);
console.log("\n各部分中位长度 + 占 user 中位的比例：");
const parts: [string, keyof Row][] = [
  ["装配结构（消息只留角色/分组/长度）", "structure"],
  ["  其中 actualMessages 列表占", "structureMessagesOnly"],
  ["系统提示词（全文）", "rules"],
  ["历史相关（全文）", "history"],
  ["任务与反馈（全文）", "taskFeedback"],
  ["Skill与工具说明（全文+schema）", "tools"],
  ["本步背景（任务+本步输出）", "background"],
  ["Trace 位置", "traceSteps"],
  ["同 Session 邻居", "neighbors"],
  ["前序核对记录", "prior"],
];
for (const [name, key] of parts) {
  const st = med(key);
  console.log(`  ${name.padEnd(30, '　')} 中位 ${String(st.median).padStart(7)}  (${(100 * st.median / userMed.median).toFixed(1)}%)  p90 ${st.p90}`);
}
console.log(`\n模型输入全文（actualMessages 文本合计）中位 ${med("rawInput").median}`);
const dup = stats(rows.map((r) => (r.rawInput > 0 ? (r.structureMessagesOnly + r.rules + r.history + r.taskFeedback + r.tools) / r.rawInput : 0)));
console.log(`「输入内容」在提示词里出现的总字数 / 输入全文 ≈ 中位 ${dup.median.toFixed(2)} 倍（p90 ${dup.p90.toFixed(2)}）`);
const copies = stats(rows.map((r) => r.taskCopies));
console.log(`任务文本同时出现在几个部分：中位 ${copies.median}（0=任务文本太短无法探测）`);
const biggest = [...rows].sort((a, b) => b.user - a.user).slice(0, 3);
for (const r of biggest) {
  console.log(`  最大样本：user ${r.user}｜输入全文 ${r.rawInput}｜装配结构 ${r.structure}（其中消息全文 ${r.structureMessagesOnly}）｜四块材料 ${r.rules + r.history + r.taskFeedback + r.tools}`);
}

console.log("\n工具说明构成（Skill与工具说明部分）：");
const tc = med("toolCount"), uc = med("usedToolCount");
const dc = med("toolDescChars"), sc = med("toolSchemaChars");
const toolsMed = med("tools");
console.log(`  工具条目数：中位 ${tc.median}（p90 ${tc.p90}）；本步真正用到的：中位 ${uc.median}（p90 ${uc.p90}）`);
console.log(`  描述文本合计：中位 ${dc.median}；JSON schema 合计（仅本步用到的工具）：中位 ${sc.median}`);
