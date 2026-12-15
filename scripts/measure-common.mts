// 测量脚本族公共件：measure-node-inputs 与 measure-input-space 共用的
// 导入清单（桶式再导出）、代表性输入夹具、mock 配置、数据源装载与步骤复刻构造。
// 只读不改业务代码；两个脚本的行为基线由 measure-node-inputs --dump 逐字节对比验收。
// 运行方式不变：npx tsx scripts/measure-node-inputs.mts [--live] [--dump <file>] 等。

// —— 桶式再导出：两个测量脚本主循环直接使用的名字 ——
export {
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
} from "../services/api/assist-locate.mjs";
export {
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
} from "../apps/web/src/domain/decision-desk";
export { stepsFor, stepToolEvidence, associatedModels } from "../apps/web/src/domain/practice";
export { workspaceFor } from "../apps/web/src/domain/workspace";
// 以下三个名字公共件内部也要用（步骤复刻构造），先 import 再对外透传
import { contentText, recordText } from "../apps/web/src/api/realData";
export { contentText, recordText };
export {
  buildTraceStepsJson,
  buildSessionNeighborsJson,
} from "@agent-optimize/shared/assist-verdict.mjs";
export { DEFAULT_GATE_CRITERIA_TEXT, summarizeGateMaterials } from "@agent-optimize/shared/assist-gate.mjs";
export { DEFAULT_HISTORY_CRITERIA_TEXT, summarizeHistoryMaterials, summarizeRetrievalSide } from "@agent-optimize/shared/assist-history.mjs";
export { DEFAULT_HISTORY_ACTION_CRITERIA_TEXT, summarizeHistoryActionMaterials } from "@agent-optimize/shared/assist-history-action.mjs";
export { DEFAULT_ASSEMBLY_CRITERIA_TEXT, summarizeAssemblyMaterials } from "@agent-optimize/shared/assist-assembly.mjs";
export { DEFAULT_SELECTION_CRITERIA_TEXT, summarizeSelectionMaterials } from "@agent-optimize/shared/assist-selection.mjs";
export { DEFAULT_EXECUTION_CRITERIA_TEXT, summarizeExecutionMaterials } from "@agent-optimize/shared/assist-execution.mjs";
export { DEFAULT_TOOL_RUNTIME_CRITERIA_TEXT, summarizeToolRuntimeMaterials } from "@agent-optimize/shared/assist-tool-runtime.mjs";
export { DEFAULT_ENVIRONMENT_CRITERIA_TEXT, summarizeEnvironmentMaterials } from "@agent-optimize/shared/assist-environment.mjs";
export { DEFAULT_DECISION_CRITERIA_TEXT, summarizeDecisionMaterials } from "@agent-optimize/shared/assist-decision.mjs";
export { DEFAULT_HARNESS_SPACE_CRITERIA_TEXT, summarizeHarnessSpaceMaterials } from "@agent-optimize/shared/assist-harness-space.mjs";
export { summarizeStepBackground, withStepBackground } from "@agent-optimize/shared/assist-step-background.mjs";
import { normalizeAssistPreviewText } from "@agent-optimize/shared/assist-preview-text.mjs";
export { normalizeAssistPreviewText };

// —— 公共件内部使用（不再向脚本透传） ——
import { createExportStore } from "../services/api/export-store.mjs";
import { defaultAssistSettings } from "@agent-optimize/shared/assist-settings.mjs";
import { formatCascadePriorJson } from "@agent-optimize/shared/assist-verdict.mjs";
import { decisionQuestionShortLabel } from "../apps/web/src/domain/data";
import { actualOutputText } from "@agent-optimize/shared/trace-workspace.mjs";

// —— 代表性输入（真实使用里用户填的「问题与预期」，长度取常见值）——
export const BRIEF = "打开 Viewer 应该在前台打开，实际却是后台加载，用户看不到界面";
// 级联走到各节点时，前序节点已产出的判断理由（长度按真实 LLM 输出的常见长度）
export const PRIOR_REASONS: Record<string, string> = {
  D1: "本步模型输入包含完整任务指令与上下文，未发现缺失关键字段或异常内容，判定为是。",
  H1: "输入中的历史信息与当前任务相关且无明显缺失，历史相关判定为是。",
  H1A: "本步确实发起了历史取回调用，调用参数与返回内容正常，判定为是。",
  H2: "Prompt 装配结构完整，各段内容与任务对齐，未见装配错误，判定为是。",
  H3: "Skill 选用与任务意图匹配，未见更合适的候选，判定为是。",
  H4: "工具调用按预期执行并返回，未见失败、超时或参数错误，工具侧判定为是。",
  H4E: "工具运行条件正常，环境与依赖未见异常，判定为是。",
  E1: "环境信息未见异常配置或缺失，判定为是。",
  D2: "模型在输入信息完整的情况下做出了与任务目标不符的决策，判定为否，归因模型。",
};
export const H4_PRIOR_REASON = PRIOR_REASONS.H4;
// D1 入口典型是-路径链；节点跑到第 k 位时，前序 = 链前 k-1 个（取最近 6 条，同 cascadePriorReasons）
export const CHAIN = ["D1", "H1", "H1A", "H2", "H3", "H4", "H4E", "E1", "D2"];
export function priorsFor(nodeId: string) {
  const ids =
    nodeId === "D2S"
      ? [...CHAIN, "D2"]
      : CHAIN.slice(0, Math.max(0, CHAIN.indexOf(nodeId)));
  return formatCascadePriorJson(
    ids.slice(-6).map((id) => ({
      nodeId: id,
      label: decisionQuestionShortLabel(id),
      decision: id === "D2" ? "no" : "yes",
      reason: PRIOR_REASONS[id] ?? "",
    })),
  );
}

// —— mock 配置与提示词捕获 ——
const settings = defaultAssistSettings({ mode: "mock", model: "measure" });
export const config: any = {
  assist: { configured: true, mode: "mock", model: "measure", referenceMode: "off", settings },
};
export function createCaptureChat() {
  const state: { captured: any } = { captured: null };
  const chat = async (_config: any, prompt: any) => {
    state.captured = prompt;
    return { mock: true };
  };
  return { state, chat };
}

// —— 数据源 ——
export type TraceEntry = { detail: any; sessionTraceCount: number };
const LIVE = process.argv.includes("--live");
const LIVE_TARGET = 250;
export async function loadTraceEntries(): Promise<{
  entries: TraceEntry[];
  sessionGroups: { id: string; traces: any[] }[];
  sourceNote: string;
}> {
  const entries: TraceEntry[] = [];
  const sessionGroups: { id: string; traces: any[] }[] = [];
  let sourceNote = "";

  if (LIVE) {
    const { loadConfig } = await import("../services/api/config.mjs");
    const { createLangfuseStore } = await import("../services/api/langfuse-store.mjs");
    const store = createLangfuseStore({ config: loadConfig() });
    const window = "from=2026-11-12&to=2026-12-13";
    const first = await store.sessions(new URLSearchParams(`pageSize=30&${window}`));
    const pages = Math.min(first.pages ?? 1, 40);
    const items: any[] = [...first.items];
    for (let p = 2; p <= pages; p++) {
      const res = await store.sessions(new URLSearchParams(`pageSize=30&${window}&page=${p}`));
      items.push(...res.items);
    }
    const sessions = items
      .filter((s) => s.sessionId && s.traceCount > 0)
      .sort((a, b) => b.traceCount - a.traceCount);
    const picked: any[] = [];
    let total = 0;
    for (const s of sessions) {
      if (total >= LIVE_TARGET) break;
      picked.push(s);
      total += s.traceCount;
    }
    sourceNote = `live Langfuse 宽窗口（11-12 ~ 12-13）：窗口共 ${first.manifest?.traceCount} trace / ${sessions.length} 会话；按 trace 数从多到少抽 ${picked.length} 个会话、目标 ${LIVE_TARGET} 条`;
    console.log(sourceNote);
    let done = 0;
    let failed = 0;
    for (const s of picked) {
      let traces: any[] = [];
      try {
        // 定位用口径：实时源走 sessionForLocate（补工具名链），与插件路由一致。
        const locateSession = (store as any).sessionForLocate;
        const session = locateSession ? await locateSession(s.id) : await store.session(s.id);
        traces = session?.traces ?? [];
      } catch (error) {
        failed += s.traceCount;
        continue;
      }
      sessionGroups.push({ id: s.id, traces });
      for (const t of traces) {
        try {
          const detail = await store.detail(t.id);
          if (detail) entries.push({ detail, sessionTraceCount: traces.length });
        } catch (error) {
          failed += 1;
        }
        done += 1;
        if (done % 25 === 0) console.log(`  已取 ${done} 条 trace 详情…`);
      }
    }
    console.log(`live 取样完成：${entries.length} 条 trace 详情（失败 ${failed} 条）`);
  } else {
    const store = createExportStore();
    const loaded = await store.load();
    const summaries: any[] = loaded.summaries;
    const bySession = new Map<string, any[]>();
    for (const s of summaries) {
      if (!s.sessionId) continue;
      if (!bySession.has(s.sessionId)) bySession.set(s.sessionId, []);
      bySession.get(s.sessionId)!.push(s);
    }
    for (const [id, traces] of bySession) sessionGroups.push({ id, traces });
    for (const s of summaries) {
      const detail = await store.detail(s.id);
      if (detail) entries.push({ detail, sessionTraceCount: bySession.get(s.sessionId)?.length ?? 0 });
    }
    sourceNote = `本地导出：${summaries.length} traces / ${bySession.size} sessions`;
  }

  return { entries, sessionGroups, sourceNote };
}

// —— 步骤复刻（定位·步骤的 steps 参数构造，照抄实操台口径） ——
export function buildAssistStepsReplica(steps: any[], byId: Map<string, any>) {
  return steps.map((step, index) => {
    const start = Date.parse(step.source?.startTime);
    const end = Date.parse(step.source?.endTime ?? "");
    const durationMs =
      Number.isFinite(start) && Number.isFinite(end) && end >= start ? end - start : null;
    const toolNames = (step.executions ?? []).map((e: any) => e.name).filter(Boolean);
    const textPreview = normalizeAssistPreviewText(actualOutputText(step.models?.[0]));
    const handoffPreview = (step.executions ?? [])
      .map((execution: any) => {
        const raw = execution.record?.output;
        if (raw == null) return "";
        const readable = normalizeAssistPreviewText(
          contentText(raw).trim() || recordText(raw),
        );
        if (!readable) return "";
        const toolName = String(execution.name || "").trim();
        return toolName ? `${toolName}: ${readable}` : readable;
      })
      .filter(Boolean)
      .join(" | ");
    const errorCount = (step.ids ?? []).filter((id) => {
      const level = byId.get(id)?.level;
      return level === "ERROR" || level === "WARNING";
    }).length;
    return {
      index: index + 1,
      positionKey: step.key,
      kind: String(step.kind ?? ""),
      name: toolNames[0] || step.rawName || step.title || `步骤 ${index + 1}`,
      durationMs,
      errorCount,
      toolNames,
      textPreview,
      handoffPreview,
    };
  });
}
