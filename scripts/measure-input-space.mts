// 输入空间测量：每个节点的提示词按 ## 区块拆分，看「字都花在哪、哪里重复」。
// 附加探针：
//   模型判断/旁挂：每次调用的 catalogNote（与目录重复）、resultText、argsText；目录 text/schema 构成
//   旁挂：输入预览里 tools 全文与目录 text 的重叠、rules 全文
//   总问：前序步骤的 reply/decisions/results 构成、系统提示词、历史相关
//   工具运行条件：调用 resultText 合计、环境线索合计、完全相同文本的重复字数
//   定位·步骤：每步 textPreview / handoffPreview 长度
// 只构建提示词（mock chat 捕获 system/user），不调真实 LLM；连线照抄 measure-node-inputs。
// 用法：
//   npx tsx scripts/measure-input-space.mts            → 本地导出数据（data/*.json）全量
//   npx tsx scripts/measure-input-space.mts --live     → live Langfuse，按 trace 数从多到少抽会话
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

const { state: capture, chat } = createCaptureChat();

type Sample = {
  len: number;
  label: string;
  sections: Record<string, number>;
  probes: Record<string, number>;
};
const samples: Record<string, Sample[]> = {};
const failures: Record<string, number> = {};
let pendingProbes: Record<string, number> = {};

function splitSections(user: string) {
  const sections: Record<string, number> = {};
  let current = "(头部)";
  for (const line of user.split("\n")) {
    if (line.startsWith("## ")) current = line.slice(3).trim().slice(0, 24);
    sections[current] = (sections[current] ?? 0) + line.length + 1;
  }
  return sections;
}
function push(nodeId: string, label: string) {
  if (!capture.captured) {
    failures[nodeId] = (failures[nodeId] ?? 0) + 1;
    return;
  }
  (samples[nodeId] ??= []).push({
    len: capture.captured.system.length + capture.captured.user.length,
    label,
    sections: splitSections(capture.captured.user),
    probes: { ...pendingProbes },
  });
}
async function measure(nodeId: string, label: string, call: () => Promise<unknown>, probes: Record<string, number> = {}) {
  pendingProbes = probes;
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

// —— 完全相同文本的重复字数（同名调用/线索里一字不差的拷贝）——
function duplicatedChars(texts: string[]) {
  const groups = new Map<string, number>();
  for (const t of texts) if (t) groups.set(t, (groups.get(t) ?? 0) + 1);
  let dup = 0;
  for (const [t, n] of groups) if (n > 1) dup += (n - 1) * t.length;
  return dup;
}

// —— 实操台 10 个判断节点：每个 trace × 每个主步骤位置 ——
let deskPositions = 0;
const stepPreviewLens: { text: number; handoff: number }[] = [];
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

    // —— 探针材料（与各节点 measure 调用同源）——
    const gateMaterials = summarizeGateMaterials(inputBreakdown, {
      stepOutput,
      stepResults: evidenceSource.tools,
    });
    const priorSteps = gateMaterials.taskFeedback?.priorSteps ?? [];
    const d1Probes: Record<string, number> = {
      前序步骤_全文: JSON.stringify(priorSteps).length,
      前序步骤_回复: priorSteps.reduce((a: number, s: any) => a + String(s.reply ?? "").length, 0),
      前序步骤_结果: priorSteps.reduce(
        (a: number, s: any) => a + (s.results ?? []).reduce((b: number, r: any) => b + String(r.text ?? "").length, 0),
        0,
      ),
      本步对照_全文: JSON.stringify(gateMaterials.taskFeedback?.currentStep ?? {}).length,
      系统提示词_全文: (gateMaterials.rules ?? []).reduce((a: number, r: string) => a + String(r).length, 0),
      历史相关_全文: JSON.stringify(gateMaterials.historyRelated ?? []).length,
      目录_描述: (gateMaterials.tools ?? []).reduce((a: number, t: any) => a + String(t.text ?? "").length, 0),
      目录_Schema: (gateMaterials.tools ?? []).reduce(
        (a: number, t: any) => a + (t.schema != null ? JSON.stringify(t.schema).length : 0),
        0,
      ),
    };

    const decisionMaterials = summarizeDecisionMaterials(decisionBreakdown);
    const d2Calls = decisionMaterials.decision?.calls ?? [];
    const d2Probes: Record<string, number> = {
      调用数: d2Calls.length,
      发言_全文: String(decisionMaterials.decision?.reply ?? "").length,
      调用_入参: d2Calls.reduce((a: number, c: any) => a + String(c.argsText ?? "").length, 0),
      调用_目录备注: d2Calls.reduce((a: number, c: any) => a + String(c.catalogNote ?? "").length, 0),
      调用_参数摘要: d2Calls.reduce((a: number, c: any) => a + String(c.paramsNote ?? "").length, 0),
      调用_结果: d2Calls.reduce((a: number, c: any) => a + String(c.resultText ?? "").length, 0),
      目录_描述: (decisionMaterials.tools ?? []).reduce((a: number, t: any) => a + String(t.text ?? "").length, 0),
      目录_Schema: (decisionMaterials.tools ?? []).reduce(
        (a: number, t: any) => a + (t.schema != null ? JSON.stringify(t.schema).length : 0),
        0,
      ),
    };

    const harnessMaterials = summarizeHarnessSpaceMaterials({ decisionBreakdown, inputBreakdown });
    const hsCatalogTexts = new Set((harnessMaterials.tools ?? []).map((t: any) => String(t.text ?? "")));
    const hsInputTools = harnessMaterials.input?.tools ?? [];
    const d2sProbes: Record<string, number> = {
      ...d2Probes,
      输入预览_任务: String(harnessMaterials.input?.task?.text ?? "").length,
      输入预览_系统提示词: (harnessMaterials.input?.rules ?? []).reduce(
        (a: number, r: any) => a + String(r.text ?? "").length,
        0,
      ),
      输入预览_工具描述: hsInputTools.reduce((a: number, t: any) => a + String(t.text ?? "").length, 0),
      输入预览_与目录重叠: hsInputTools.reduce((a: number, t: any) => {
        const text = String(t.text ?? "");
        return a + (text && hsCatalogTexts.has(text) ? text.length : 0);
      }, 0),
    };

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
    const h4eProbes: Record<string, number> = {
      调用数: runtimeInput.calls.length,
      调用_结果: runtimeInput.calls.reduce((a: number, c: any) => a + String(c.resultText ?? "").length, 0),
      调用_结果_完全重复: duplicatedChars(runtimeInput.calls.map((c: any) => String(c.resultText ?? ""))),
      环境线索_全文: runtimeInput.environmentClues.reduce((a: number, c: any) => a + String(c.text ?? "").length, 0),
      环境线索_完全重复: duplicatedChars(runtimeInput.environmentClues.map((c: any) => String(c.text ?? ""))),
    };

    const execMaterials = summarizeExecutionMaterials(executionBreakdown);
    const h4Probes: Record<string, number> = {
      调用_结果: (execMaterials.calls ?? []).reduce(
        (a: number, c: any) => a + String(c.result?.text ?? c.resultText ?? "").length,
        0,
      ),
    };

    await measure("D1", sampleLabel, () =>
      judgeGateInput({
        ...common("D1"),
        criteriaText: DEFAULT_GATE_CRITERIA_TEXT,
        materials: withStepBackground(gateMaterials, background),
      }),
      d1Probes,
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
      h4Probes,
    );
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
      h4eProbes,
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
      d2Probes,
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
      d2sProbes,
    );
  }
}

// —— 辅助定位·会话：每个 session ——
let locateTraceSessions = 0;
for (const group of sessionGroups) {
  if (!group.traces.length) continue;
  locateTraceSessions += 1;
  await measure("locate-trace", `会话 ${group.id}（${group.traces.length} 条 trace）`, () =>
    locateSessionTrace({ config, sessionId: group.id, issue: BRIEF, traces: group.traces, chat }),
  );
}

// —— 辅助定位·步骤：每个 trace（前端 buildAssistSteps 口径）——
let locateStepTraces = 0;
for (const { detail: trace, sessionTraceCount } of entries) {
  const inv0: any = { loop: 1, issueBrief: BRIEF, expected: BRIEF, symptom: BRIEF };
  const data = workspaceFor(trace, inv0);
  const steps = buildAssistStepsReplica(data.mainSteps, data.byId);
  // 步骤预览长度探针：复刻构造已抽到公共件，这里按 1:1 映射事后补记
  for (const s of steps) stepPreviewLens.push({ text: s.textPreview.length, handoff: s.handoffPreview.length });
  if (!steps.length) continue;
  locateStepTraces += 1;
  const previewTotal = stepPreviewLens.slice(-steps.length).reduce((a, b) => a + b.text + b.handoff, 0);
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
    { 步骤预览_发言: steps.reduce((a: number, s: any) => a + s.textPreview.length, 0), 步骤预览_交接: steps.reduce((a: number, s: any) => a + s.handoffPreview.length, 0) },
  );
  void previewTotal;
}

// —— 汇总 ——
function stats(list: number[]) {
  const s = [...list].sort((a, b) => a - b);
  if (!s.length) return null;
  const at = (p: number) => s[Math.min(s.length - 1, Math.floor(p * (s.length - 1)))];
  const median =
    s.length % 2 ? s[(s.length - 1) / 2] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
  return { n: s.length, min: s[0], median, p90: at(0.9), max: s[s.length - 1], mean: Math.round(s.reduce((a, b) => a + b, 0) / s.length) };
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
console.log(`\n${sourceNote}；实操台位置 ${deskPositions} 个；定位·会话 ${locateTraceSessions} 个；定位·步骤 ${locateStepTraces} 条\n`);

for (const id of ORDER) {
  const list = samples[id];
  if (!list?.length) continue;
  const total = stats(list.map((s) => s.len))!;
  console.log(`\n【${NODE_NAMES[id]}】样本 ${total.n}｜总长 中位 ${total.median} / p90 ${total.p90} / max ${total.max}`);
  // 区块中位（按中位降序）
  const sectionKeys = [...new Set(list.flatMap((s) => Object.keys(s.sections)))];
  const sectionRows = sectionKeys
    .map((key) => ({ key, st: stats(list.map((s) => s.sections[key] ?? 0))! }))
    .filter((r) => r.st.median > 0)
    .sort((a, b) => b.st.median - a.st.median);
  for (const r of sectionRows) {
    console.log(`  区块 ${r.key.padEnd(26, "　")} 中位 ${String(r.st.median).padStart(7)} (${(100 * r.st.median / total.median).toFixed(0)}%)  p90 ${r.st.p90}  max ${r.st.max}`);
  }
  // 探针中位
  const probeKeys = [...new Set(list.flatMap((s) => Object.keys(s.probes)))];
  if (probeKeys.length) {
    const probeRows = probeKeys
      .map((key) => ({ key, st: stats(list.map((s) => s.probes[key] ?? 0))! }))
      .sort((a, b) => b.st.median - a.st.median);
    console.log("  探针（材料侧字符，中位 / p90 / max）：");
    for (const r of probeRows) {
      console.log(`    ${r.key.padEnd(24, "　")} ${String(r.st.median).padStart(7)} / ${String(r.st.p90).padStart(7)} / ${String(r.st.max).padStart(7)}`);
    }
  }
}

// —— 长尾样本解剖：总问 / 工具运行条件 / 模型判断 / 旁挂 / 定位·步骤 的 Top 3 ——
console.log("\n\n========== 长尾样本解剖（Top 3）==========");
for (const id of ["D1", "H4E", "D2", "D2S", "locate-step"]) {
  const list = samples[id];
  if (!list?.length) continue;
  const ranked = [...list].sort((a, b) => b.len - a.len).slice(0, 3);
  console.log(`\n【${NODE_NAMES[id]}】`);
  for (const s of ranked) {
    const top = Object.entries(s.sections)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
      .map(([k, v]) => `${k} ${v}`)
      .join("｜");
    const probes = Object.entries(s.probes)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k, v]) => `${k} ${v}`)
      .join("｜");
    console.log(`  ${String(s.len).padStart(8)}  ${s.label}`);
    console.log(`      区块：${top}`);
    if (probes) console.log(`      探针：${probes}`);
  }
}

const failed = Object.entries(failures).filter(([, n]) => n > 0);
if (failed.length) console.log("\n装配失败（未出提示词）：", JSON.stringify(failed));
