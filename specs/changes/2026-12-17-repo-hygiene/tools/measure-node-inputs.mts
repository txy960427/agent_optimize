// 测量脚本：把 12 个 LLM 节点全部跑一遍，只构建提示词（mock chat 捕获 system/user），不调用真实 LLM。
// 装配路径照抄实操台（LlmCascadeDesk/TraceTimeline）与服务端（assist-locate.mjs）的真实连线。
// 用法：
//   npx tsx scripts/measure-node-inputs.mts            → 本地导出数据（data/*.json）全量
//   npx tsx scripts/measure-node-inputs.mts --live     → live Langfuse，按 trace 数从多到少抽会话，凑满 ~250 条
//   npx tsx scripts/measure-node-inputs.mts --dump <file> → 额外把每节点提示词落盘（全量样本长度+哈希、前 3 条全文），
//     用于重构前后的逐字节对比验收
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import {
  judgeGateInput,
  judgeHistoryInput,
  judgeHistoryActionInput,
  judgeAssemblyInput,
  judgeSelectionInput,
  judgeExecutionInput,
  judgeToolRuntimeInput,
  judgeEnvironmentInput,
  judgeDecisionInput,
  judgeHarnessSpaceInput,
  locateSessionTrace,
  locateTraceStep,
  deskEnvironmentBreakdown,
  deskInputBreakdown,
  deskStepOutput,
  deskDecisionBreakdown,
  deskSkillSelectionBreakdown,
  deskExecutionBreakdown,
  deskHistoryBreakdown,
  deskHistoryActionBreakdown,
  deskToolRuntimeBreakdown,
  deskAssemblyStructure,
  stepsFor,
  stepToolEvidence,
  associatedModels,
  workspaceFor,
  contentText,
  recordText,
  buildTraceStepsJson,
  buildSessionNeighborsJson,
  DEFAULT_GATE_CRITERIA_TEXT,
  summarizeGateMaterials,
  DEFAULT_HISTORY_CRITERIA_TEXT,
  summarizeHistoryMaterials,
  summarizeRetrievalSide,
  DEFAULT_HISTORY_ACTION_CRITERIA_TEXT,
  summarizeHistoryActionMaterials,
  DEFAULT_ASSEMBLY_CRITERIA_TEXT,
  summarizeAssemblyMaterials,
  DEFAULT_SELECTION_CRITERIA_TEXT,
  summarizeSelectionMaterials,
  DEFAULT_EXECUTION_CRITERIA_TEXT,
  summarizeExecutionMaterials,
  DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT,
  summarizeToolRuntimeMaterials,
  DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
  summarizeEnvironmentMaterials,
  DEFAULT_DECISION_CRITERIA_TEXT,
  summarizeDecisionMaterials,
  DEFAULT_HARNESS_SPACE_CRITERIA_TEXT,
  summarizeHarnessSpaceMaterials,
  summarizeStepBackground,
  withStepBackground,
  normalizeAssistPreviewText,
  BRIEF,
  H4_PRIOR_REASON,
  priorsFor,
  config,
  createCaptureChat,
  loadTraceEntries,
  buildAssistStepsReplica,
} from "./measure-common.mts";

const DUMP_FILE = (() => {
  const i = process.argv.indexOf("--dump");
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : null;
})();

const { state: capture, chat } = createCaptureChat();

type Sample = { len: number; label: string };
const samples: Record<string, Sample[]> = {};
const systemLens: Record<string, number> = {};
const failures: Record<string, number> = {};
// --dump 模式：全量样本记 sha256，每节点前 3 条存全文，供重构前后逐字节 diff
const dumpHashes: Record<string, string[]> = {};
const dumpTexts: Record<string, { label: string; system: string; user: string }[]> = {};
function push(nodeId: string, label: string) {
  if (!capture.captured) {
    failures[nodeId] = (failures[nodeId] ?? 0) + 1;
    return;
  }
  (samples[nodeId] ??= []).push({ len: capture.captured.system.length + capture.captured.user.length, label });
  if (systemLens[nodeId] == null) systemLens[nodeId] = capture.captured.system.length;
  if (DUMP_FILE) {
    (dumpHashes[nodeId] ??= []).push(
      createHash("sha256").update(capture.captured.system + "\u0000" + capture.captured.user).digest("hex"),
    );
    (dumpTexts[nodeId] ??= []);
    if (dumpTexts[nodeId].length < 3) {
      dumpTexts[nodeId].push({ label, system: capture.captured.system, user: capture.captured.user });
    }
  }
}
async function measure(nodeId: string, label: string, call: () => Promise<unknown>) {
  capture.captured = null;
  try {
    await call();
  } catch (error) {
    // 装配/读取异常计入失败，不中断整体测量
  }
  push(nodeId, label);
  capture.captured = null;
}

// —— 数据源 ——
const { entries, sessionGroups, sourceNote } = await loadTraceEntries();

// —— 实操台 10 个判断节点：每个 trace × 每个主步骤位置 ——
let deskPositions = 0;
const entryCounts: Record<string, number> = { D1: 0, H4: 0 };
for (const { detail: trace, sessionTraceCount } of entries) {
  const inv0: any = { loop: 1, issueBrief: BRIEF, expected: BRIEF, symptom: BRIEF };
  const data = workspaceFor(trace, inv0);
  const label = (position: any) =>
    `${data.segments.length > 1 && position.segment ? position.segment.name + " / " : ""}${position.title}`;
  const traceTag = `${trace.id}（会话${sessionTraceCount}条）`;
  for (const item of data.mainSteps as any[]) {
    deskPositions += 1;
    const options = associatedModels(trace, {
      ...inv0,
      loop: item.index || 1,
      location: { key: item.key, label: label(item), entry: "D1" },
    });
    const autoChosen = options.length === 1 ? options[0].model : undefined;
    const entry = autoChosen ? "D1" : "H4";
    entryCounts[entry] += 1;
    const inv: any = {
      ...inv0,
      loop: item.index || 1,
      location: { key: item.key, label: label(item), entry },
      modelObservationId: autoChosen?.id,
      observationId: autoChosen?.id ?? item.ids[0],
    };
    const stepLabel = inv.location?.label || `步骤 ${inv.loop}`;
    const sampleLabel = `${traceTag} · ${stepLabel}`;
    const model =
      trace.observations.find((o: any) => o.id === inv.modelObservationId) ??
      trace.observations.find((o: any) => o.id === inv.observationId && o.type === "GENERATION");
    const relatedTools: any[] = stepToolEvidence(trace, inv);
    const stepObservations = [...(model ? [model] : []), ...relatedTools];
    const environmentBreakdown = deskEnvironmentBreakdown({
      stepObservations,
      traceObservations: trace.observations,
    });
    const evidenceSource: any = {
      input: model?.input,
      output: model?.output,
      tools: relatedTools.map((record: any) => ({
        id: record.id,
        name: record.name,
        text: normalizeAssistPreviewText(
          contentText(record.output).trim() || recordText(record.output),
        ),
      })),
      environment: environmentBreakdown.records,
      inputPrefix: model ? `observation:${model.id}.input` : "input",
      outputPrefix: model ? `observation:${model.id}.output` : "output",
      issueBrief: BRIEF,
    };
    const inputBreakdown = deskInputBreakdown(evidenceSource.input, evidenceSource.inputPrefix);
    const stepOutput = deskStepOutput(evidenceSource.output);
    const decisionBreakdown = deskDecisionBreakdown({ ...evidenceSource, stepResults: evidenceSource.tools });
    const skillSelectionBreakdown = deskSkillSelectionBreakdown({
      input: evidenceSource.input,
      output: evidenceSource.output,
      inputPrefix: evidenceSource.inputPrefix,
      outputPrefix: evidenceSource.outputPrefix,
    });
    const executionBreakdown = deskExecutionBreakdown({ ...evidenceSource, stepResults: evidenceSource.tools });
    const historyBreakdown = deskHistoryBreakdown(evidenceSource.input, evidenceSource.inputPrefix);
    const historyActionBreakdown = deskHistoryActionBreakdown({ ...evidenceSource, stepResults: evidenceSource.tools });
    const toolRuntimeBreakdown = deskToolRuntimeBreakdown(
      {
        ...evidenceSource,
        stepResults: evidenceSource.tools,
        stepObservations,
        traceObservations: trace.observations,
      },
      H4_PRIOR_REASON,
    );
    const traceStepsJson = buildTraceStepsJson(stepsFor(trace, inv), inv.loop);
    const sessionNeighborsJson = buildSessionNeighborsJson(
      [
        { id: trace.id, time: trace.startTime || "", stepCount: trace.loopCount || trace.generationCount || 0 },
        ...(trace.related || []).map((t: any) => ({
          id: t.id,
          time: t.startTime || "",
          stepCount: t.loopCount || t.generationCount || 0,
        })),
      ].sort((a: any, b: any) => String(a.time).localeCompare(String(b.time))),
      trace.id,
    );
    const common = (nodeId: string) => ({
      config,
      issueBrief: BRIEF,
      sessionId: trace.sessionId,
      traceId: trace.id,
      stepLabel,
      stepIndex: inv.loop,
      stepCount: trace.loopCount || trace.generationCount || "",
      observationName: model?.name || model?.model || "",
      traceStepsJson,
      sessionNeighborsJson,
      cascadePriorJson: priorsFor(nodeId),
      sourceContext: {
        sourceFingerprint: trace.source?.fingerprint,
        sourceVersion: trace.source?.version,
        positionKey: inv.location?.key,
        modelObservationId: model?.id,
      },
      chat,
    });
    const background = summarizeStepBackground({ inputBreakdown, stepOutput });

    await measure("D1", sampleLabel, () =>
      judgeGateInput({
        ...common("D1"),
        criteriaText: DEFAULT_GATE_CRITERIA_TEXT,
        materials: summarizeGateMaterials(inputBreakdown, {
          stepOutput,
          stepResults: evidenceSource.tools,
        }),
      }),
    );
    await measure("H1", sampleLabel, () =>
      judgeHistoryInput({
        ...common("H1"),
        criteriaText: DEFAULT_HISTORY_CRITERIA_TEXT,
        materials: withStepBackground(
          {
            ...summarizeHistoryMaterials(historyBreakdown),
            retrievalSide: summarizeRetrievalSide(historyActionBreakdown),
          },
          background,
        ),
      }),
    );
    const actionInput = {
      calls: historyActionBreakdown.calls.map((call: any) => ({
        name: call.name,
        argsText: call.argsText,
        resultText: call.result?.text,
        status: call.status,
      })),
      results: historyActionBreakdown.results.map((row: any) => ({
        label: row.label,
        text: row.text,
        empty: row.empty,
      })),
      historyEmpty: historyActionBreakdown.historyEmpty,
    };
    await measure("H1A", sampleLabel, () =>
      judgeHistoryActionInput({
        ...common("H1A"),
        criteriaText: DEFAULT_HISTORY_ACTION_CRITERIA_TEXT,
        materials: withStepBackground(
          summarizeHistoryActionMaterials(actionInput),
          background,
        ),
        historyActionBreakdown: actionInput,
      }),
    );
    await measure("H2", sampleLabel, () =>
      judgeAssemblyInput({
        ...common("H2"),
        criteriaText: DEFAULT_ASSEMBLY_CRITERIA_TEXT,
        materials: withStepBackground(
          summarizeAssemblyMaterials(inputBreakdown, {
            structure: deskAssemblyStructure(inputBreakdown),
          }),
          background,
        ),
      }),
    );
    await measure("H3", sampleLabel, () =>
      judgeSelectionInput({
        ...common("H3"),
        criteriaText: DEFAULT_SELECTION_CRITERIA_TEXT,
        materials: withStepBackground(
          summarizeSelectionMaterials(skillSelectionBreakdown),
          background,
        ),
      }),
    );
    await measure("H4", sampleLabel, () =>
      judgeExecutionInput({
        ...common("H4"),
        criteriaText: DEFAULT_EXECUTION_CRITERIA_TEXT,
        materials: withStepBackground(
          summarizeExecutionMaterials(executionBreakdown),
          background,
        ),
      }),
    );
    const runtimeInput = {
      priorReason: toolRuntimeBreakdown.priorReason,
      calls: toolRuntimeBreakdown.calls.map((call: any) => ({
        name: call.name,
        argsText: call.argsText,
        resultText: call.result?.text,
        status: call.status,
      })),
      environmentClues: toolRuntimeBreakdown.environmentClues.map((clue: any) => ({
        label: clue.name,
        text: clue.text,
      })),
    };
    await measure("H4E", sampleLabel, () =>
      judgeToolRuntimeInput({
        ...common("H4E"),
        criteriaText: DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT,
        materials: withStepBackground(
          summarizeToolRuntimeMaterials(runtimeInput),
          background,
        ),
        toolRuntimeBreakdown: runtimeInput,
      }),
    );
    await measure("E1", sampleLabel, () =>
      judgeEnvironmentInput({
        ...common("E1"),
        criteriaText: DEFAULT_ENVIRONMENT_CRITERIA_TEXT,
        materials: withStepBackground(
          summarizeEnvironmentMaterials(evidenceSource.environment),
          background,
        ),
      }),
    );
    await measure("D2", sampleLabel, () =>
      judgeDecisionInput({
        ...common("D2"),
        criteriaText: DEFAULT_DECISION_CRITERIA_TEXT,
        materials: withStepBackground(
          summarizeDecisionMaterials(decisionBreakdown),
          background,
        ),
      }),
    );
    await measure("D2S", sampleLabel, () =>
      judgeHarnessSpaceInput({
        ...common("D2S"),
        criteriaText: DEFAULT_HARNESS_SPACE_CRITERIA_TEXT,
        materials: withStepBackground(
          summarizeHarnessSpaceMaterials({ decisionBreakdown, inputBreakdown }),
          background,
        ),
      }),
    );
  }
}

// —— 辅助定位·会话：每个 session（服务端口径：store.session 摘要，现为全文）——
let locateTraceSessions = 0;
for (const group of sessionGroups) {
  if (!group.traces.length) continue;
  locateTraceSessions += 1;
  await measure("locate-trace", `会话 ${group.id}（${group.traces.length} 条 trace）`, () =>
    locateSessionTrace({ config, sessionId: group.id, issue: BRIEF, traces: group.traces, chat }),
  );
}

// —— 辅助定位·步骤：每个 trace（前端 buildAssistSteps 口径，预览现为全文）——
let locateStepTraces = 0;
for (const { detail: trace, sessionTraceCount } of entries) {
  const inv0: any = { loop: 1, issueBrief: BRIEF, expected: BRIEF, symptom: BRIEF };
  const data = workspaceFor(trace, inv0);
  const steps = buildAssistStepsReplica(data.mainSteps, data.byId);
  if (!steps.length) continue;
  locateStepTraces += 1;
  await measure("locate-step", `${trace.id}（会话${sessionTraceCount}条）`, () =>
    locateTraceStep({
      config,
      traceId: trace.id,
      issue: BRIEF,
      steps,
      requestPreview: String(trace.input ?? "").replace(/\s+/g, " ").trim(),
      outputPreview: String(trace.output ?? "").replace(/\s+/g, " ").trim(),
      chat,
    }),
  );
}

// —— 汇总：统计表 + 每节点从高到低 Top 榜 ——
function stats(list: number[]) {
  const s = [...list].sort((a, b) => a - b);
  const at = (p: number) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))];
  const median =
    s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
  return {
    n: s.length,
    min: s[0],
    median,
    p90: at(0.9),
    max: s[s.length - 1],
    mean: Math.round(s.reduce((a, b) => a + b, 0) / s.length),
  };
}
const NODE_NAMES: Record<string, string> = {
  D1: "总问（模型输入）",
  H1: "历史相关",
  H1A: "历史取回发起",
  H2: "Prompt 装配",
  H3: "Skill 选用",
  H4: "工具侧",
  H4E: "工具运行条件",
  E1: "环境",
  D2: "模型判断",
  D2S: "harness 优化空间（旁挂）",
  "locate-trace": "辅助定位·会话",
  "locate-step": "辅助定位·步骤",
};
const ORDER = ["D1", "H1", "H1A", "H2", "H3", "H4", "H4E", "E1", "D2", "D2S", "locate-trace", "locate-step"];
console.log(`\n${sourceNote}；实操台位置 ${deskPositions} 个（入口 D1:${entryCounts.D1} / H4:${entryCounts.H4}）；定位·会话 ${locateTraceSessions} 个；定位·步骤 ${locateStepTraces} 条\n`);
console.log("节点 | 样本 | system | min | 中位 | p90 | max | 均值");
console.log("--- | --- | --- | --- | --- | --- | --- | ---");
for (const id of ORDER) {
  const list = samples[id];
  if (!list?.length) {
    console.log(`${NODE_NAMES[id]} | 0 | - | - | - | - | - | -`);
    continue;
  }
  const st = stats(list.map((s) => s.len));
  console.log(
    `${NODE_NAMES[id]} | ${st.n} | ${systemLens[id]} | ${st.min} | ${st.median} | ${st.p90} | ${st.max} | ${st.mean}`,
  );
}
const failed = Object.entries(failures).filter(([, n]) => n > 0);
if (failed.length) console.log("\n装配失败（未出提示词）：", JSON.stringify(failed));

console.log("\n\n========== 每节点从高到低 Top 15 ==========");
for (const id of ORDER) {
  const list = samples[id];
  if (!list?.length) continue;
  const ranked = [...list].sort((a, b) => b.len - a.len);
  console.log(`\n【${NODE_NAMES[id]}】`);
  for (const s of ranked.slice(0, 15)) {
    console.log(`  ${String(s.len).padStart(8)}  ${s.label}`);
  }
}

if (DUMP_FILE) {
  writeFileSync(
    DUMP_FILE,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString().slice(0, 10),
        hashes: dumpHashes,
        texts: dumpTexts,
      },
      null,
      2,
    ),
  );
  const hashCount = Object.values(dumpHashes).reduce((a, b) => a + b.length, 0);
  console.log(`\n提示词快照已落盘：${DUMP_FILE}（${hashCount} 条样本哈希 + 每节点前 3 条全文）`);
}
