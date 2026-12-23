import {assistRequestFetch,updateAssistRuntimeStatus} from "./assistSettings";
import { apiUrl } from "./base";
import type { CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
import type { CascadeRun } from "@agent-optimize/shared/cascade-run.mjs";
import { sourceQuery, type TraceSummary } from "./realData";
import type { LocateResult } from "@agent-optimize/shared/assist-locate-trace.mjs";
import type {
  AssistStepSummary,
  LocateStepResult,
} from "@agent-optimize/shared/assist-locate-step.mjs";
import type {
  GateAssistResult,
  GateMaterialsSummary,
} from "@agent-optimize/shared/assist-gate.mjs";
import type {
  DecisionAssistResult,
  DecisionMaterialsSummary,
} from "@agent-optimize/shared/assist-decision.mjs";
import type {
  HarnessSpaceAssistResult,
  HarnessSpaceMaterialsSummary,
} from "@agent-optimize/shared/assist-harness-space.mjs";
import type {
  AssemblyAssistResult,
  AssemblyMaterialsSummary,
} from "@agent-optimize/shared/assist-assembly.mjs";
import type {
  SelectionAssistResult,
  SelectionMaterialsSummary,
} from "@agent-optimize/shared/assist-selection.mjs";
import type {
  ExecutionAssistResult,
  ExecutionMaterialsSummary,
} from "@agent-optimize/shared/assist-execution.mjs";
import type {
  HistoryAssistResult,
  HistoryMaterialsSummary,
} from "@agent-optimize/shared/assist-history.mjs";
import type {
  HistoryActionAssistResult,
  HistoryActionMaterialsSummary,
} from "@agent-optimize/shared/assist-history-action.mjs";
import type {
  ToolRuntimeAssistResult,
  ToolRuntimeMaterialsSummary,
} from "@agent-optimize/shared/assist-tool-runtime.mjs";
import type {
  EnvironmentAssistResult,
  EnvironmentMaterialsSummary,
} from "@agent-optimize/shared/assist-environment.mjs";

export type AssistStatus = {
  configRevision?:string;unifiedConfig?:boolean;
  configured: boolean;
  mode: string;
  model: string | null;
  referenceMode?: string;
};

export type AssistPromptPayload = {
  configRevision?:string|null;model?:string|null;materialFingerprint?:string;variables?:Record<string,unknown>; system: string; user: string };

function readAssistPrompt(data: unknown): AssistPromptPayload | undefined {
  if (!data || typeof data !== "object") return undefined;
  const prompt = (data as { prompt?: unknown }).prompt;
  if (
    prompt &&
    typeof prompt === "object" &&
    typeof (prompt as AssistPromptPayload).system === "string" &&
    typeof (prompt as AssistPromptPayload).user === "string"
  ) {
    return {
      ...(prompt as AssistPromptPayload),
      system: (prompt as AssistPromptPayload).system,
      user: (prompt as AssistPromptPayload).user,
    };
  }
  return undefined;
}

// 12 个辅助客户端（10 判断 + 2 定位）的通用响应/请求骨架：
// 响应都是同一信封（成功带 result/raw/prompt/citationContext，失败带 code/error/raw），
// 请求都是「requestId + 业务体 + sourceQuery 展开」，差异只有路由名、材料类型、
// 结果类型与兜底文案——由 assistPostRequest 统一收口。
type AssistPostResponse<TResult> =
  | {
      ok: true;
      mode: string;
      model: string;
      result: TResult;
      raw: string;
      prompt?: AssistPromptPayload;
      citationContext?: CitationContext;
    }
  | { ok: false; code?: string; error: string; raw?: string };

type JudgeAssistInput<TMaterials> = {
  issueBrief: string;
  sessionId?: string;
  traceId: string;
  stepLabel?: string;
  stepIndex?: string | number;
  stepCount?: string | number;
  observationName?: string;
  traceStepsJson?: unknown;
  sessionNeighborsJson?: unknown;
  cascadePriorJson?: unknown;
  criteriaText?: string;
  materials: TMaterials;
  sourceContext?: Record<string, unknown>;
  promptOverride?: { system: string; userTemplate: string };
  configRevision?: string;
  signal?: AbortSignal;
};

function judgeRequestBody<TMaterials>(
  input: JudgeAssistInput<TMaterials>,
): Record<string, unknown> {
  return {
    configRevision: input.configRevision,
    issueBrief: input.issueBrief,
    sessionId: input.sessionId,
    traceId: input.traceId,
    stepLabel: input.stepLabel,
    stepIndex: input.stepIndex,
    stepCount: input.stepCount,
    observationName: input.observationName,
    traceStepsJson: input.traceStepsJson,
    sessionNeighborsJson: input.sessionNeighborsJson,
    cascadePriorJson: input.cascadePriorJson,
    criteriaText: input.criteriaText,
    materials: input.materials,
    sourceContext: input.sourceContext,
    promptOverride: input.promptOverride,
  };
}

async function assistPostRequest<TResult>(
  route: string,
  body: Record<string, unknown>,
  fallbackError: string,
  signal?: AbortSignal,
): Promise<AssistPostResponse<TResult>> {
  const requestId =
    globalThis.crypto?.randomUUID?.() ??
    `assist-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const response = await assistRequestFetch(
    apiUrl(`/api/assist/${route}?` + sourceQuery()),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requestId,
        ...body,
        ...Object.fromEntries(new URLSearchParams(sourceQuery())),
      }),
      signal,
    },
  );
  const data = await response.json().catch(() => ({}));
  if (data.citationContext && data.citationContext.requestId !== requestId)
    return { ok: false, error: "引用结果与本次请求不一致，请重新判断。" };
  if (!response.ok || data.ok === false) {
    return {
      ok: false,
      code: data.code,
      error: String(data.error ?? fallbackError),
      ...(typeof data.raw === "string" ? { raw: data.raw } : {}),
    };
  }
  return {
    ok: true,
    mode: String(data.mode ?? ""),
    model: String(data.model ?? ""),
    citationContext: data.citationContext as CitationContext | undefined,
    result: data.result as TResult,
    prompt: readAssistPrompt(data),
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export async function locateSessionTrace(input: {
  sessionId: string;
  issue: string;
  sourceContext?: Record<string, unknown>;
  promptOverride?: { system: string; userTemplate: string };
  configRevision?:string;
  signal?: AbortSignal;
}): Promise<AssistPostResponse<LocateResult>> {
  return assistPostRequest(
    "locate-trace",
    {
      configRevision: input.configRevision,
      sessionId: input.sessionId,
      issue: input.issue,
      sourceContext: input.sourceContext,
      promptOverride: input.promptOverride,
    },
    "辅助定位失败",
    input.signal,
  );
}

export async function fetchAssistStatus(signal?: AbortSignal): Promise<AssistStatus> {
  const response = await fetch(apiUrl("/api/assist/status"), { signal });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error ?? "无法读取辅助定位状态");
  }
  updateAssistRuntimeStatus(data);
  return {
    configRevision:data.configRevision,
    unifiedConfig:!!data.unifiedConfig,
    configured: !!data.configured,
    mode: String(data.mode ?? "off"),
    referenceMode: String(data.referenceMode ?? "short_quote"),
    model: data.model == null ? null : String(data.model),
  };
}

export async function locateTraceStep(input: {
  traceId: string;
  issue: string;
  steps: AssistStepSummary[];
  requestPreview?: string;
  outputPreview?: string;
  sourceContext?: Record<string, unknown>;
  promptOverride?: { system: string; userTemplate: string };
  configRevision?:string;
  signal?: AbortSignal;
}): Promise<AssistPostResponse<LocateStepResult>> {
  return assistPostRequest(
    "locate-step",
    {
      configRevision: input.configRevision,
      traceId: input.traceId,
      issue: input.issue,
      steps: input.steps,
      requestPreview: input.requestPreview,
      outputPreview: input.outputPreview,
      sourceContext: input.sourceContext,
      promptOverride: input.promptOverride,
    },
    "辅助定位步骤失败",
    input.signal,
  );
}

export function judgeGateInput(
  input: JudgeAssistInput<GateMaterialsSummary>,
): Promise<AssistPostResponse<GateAssistResult>> {
  return assistPostRequest(
    "judge-gate",
    judgeRequestBody(input),
    "辅助判断失败",
    input.signal,
  );
}

export function judgeDecisionInput(
  input: JudgeAssistInput<DecisionMaterialsSummary>,
): Promise<AssistPostResponse<DecisionAssistResult>> {
  return assistPostRequest(
    "judge-decision",
    judgeRequestBody(input),
    "辅助判断失败",
    input.signal,
  );
}

export function judgeHarnessSpaceInput(
  input: JudgeAssistInput<HarnessSpaceMaterialsSummary>,
): Promise<AssistPostResponse<HarnessSpaceAssistResult>> {
  return assistPostRequest(
    "judge-harness-space",
    judgeRequestBody(input),
    "辅助判断失败",
    input.signal,
  );
}

export function judgeAssemblyInput(
  input: JudgeAssistInput<AssemblyMaterialsSummary>,
): Promise<AssistPostResponse<AssemblyAssistResult>> {
  return assistPostRequest(
    "judge-assembly",
    judgeRequestBody(input),
    "辅助判断失败",
    input.signal,
  );
}

export function judgeSelectionInput(
  input: JudgeAssistInput<SelectionMaterialsSummary>,
): Promise<AssistPostResponse<SelectionAssistResult>> {
  return assistPostRequest(
    "judge-selection",
    judgeRequestBody(input),
    "辅助判断失败",
    input.signal,
  );
}

export function judgeExecutionInput(
  input: JudgeAssistInput<ExecutionMaterialsSummary>,
): Promise<AssistPostResponse<ExecutionAssistResult>> {
  return assistPostRequest(
    "judge-execution",
    judgeRequestBody(input),
    "辅助判断失败",
    input.signal,
  );
}

export function judgeHistoryInput(
  input: JudgeAssistInput<HistoryMaterialsSummary>,
): Promise<AssistPostResponse<HistoryAssistResult>> {
  return assistPostRequest(
    "judge-history",
    judgeRequestBody(input),
    "辅助判断失败",
    input.signal,
  );
}

export function judgeHistoryActionInput(
  input: JudgeAssistInput<HistoryActionMaterialsSummary> & {
    historyActionBreakdown?: Record<string, unknown>;
  },
): Promise<AssistPostResponse<HistoryActionAssistResult>> {
  return assistPostRequest(
    "judge-history-action",
    {
      ...judgeRequestBody(input),
      historyActionBreakdown: input.historyActionBreakdown,
    },
    "辅助判断失败",
    input.signal,
  );
}

export function judgeToolRuntimeInput(
  input: JudgeAssistInput<ToolRuntimeMaterialsSummary> & {
    toolRuntimeBreakdown?: Record<string, unknown>;
  },
): Promise<AssistPostResponse<ToolRuntimeAssistResult>> {
  return assistPostRequest(
    "judge-tool-runtime",
    {
      ...judgeRequestBody(input),
      toolRuntimeBreakdown: input.toolRuntimeBreakdown,
    },
    "辅助判断失败",
    input.signal,
  );
}

export function judgeEnvironmentInput(
  input: JudgeAssistInput<EnvironmentMaterialsSummary>,
): Promise<AssistPostResponse<EnvironmentAssistResult>> {
  return assistPostRequest(
    "judge-environment",
    judgeRequestBody(input),
    "辅助判断失败",
    input.signal,
  );
}

export type {
  AssistPostResponse,
  TraceSummary,
  LocateResult,
  LocateStepResult,
  AssistStepSummary,
  GateAssistResult,
  GateMaterialsSummary,
  DecisionAssistResult,
  DecisionMaterialsSummary,
  AssemblyAssistResult,
  AssemblyMaterialsSummary,
  SelectionAssistResult,
  SelectionMaterialsSummary,
  ExecutionAssistResult,
  ExecutionMaterialsSummary,
  HistoryAssistResult,
  HistoryMaterialsSummary,
  HistoryActionAssistResult,
  HistoryActionMaterialsSummary,
  ToolRuntimeAssistResult,
  ToolRuntimeMaterialsSummary,
  EnvironmentAssistResult,
  EnvironmentMaterialsSummary,
};

export type CascadeStartResult =
  | { ok: true; runId: string }
  | { ok: false; code?: string; error: string };

/** 启动服务端级联编排：入队并返回 runId，随后用 fetchCascadeRun 轮询进度。 */
export async function startCascadeRun(input: {
  entry?: "D1" | "H4";
  continueAfterFinding?: boolean;
  maxFindings?: number;
  maxSteps?: number;
  context: Record<string, unknown>;
  nodeInputs: Record<string, Record<string, unknown>>;
  configRevision?: string;
  signal?: AbortSignal;
}): Promise<CascadeStartResult> {
  const { signal, ...body } = input;
  const requestId =
    globalThis.crypto?.randomUUID?.() ??
    `cascade-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  try {
    const response = await assistRequestFetch(
      apiUrl(`/api/assist/cascade/start?` + sourceQuery()),
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requestId,
          ...body,
          ...Object.fromEntries(new URLSearchParams(sourceQuery())),
        }),
        signal,
      },
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) {
      return {
        ok: false,
        code: data.code,
        error: String(data.error ?? "级联排查启动失败。"),
      };
    }
    return { ok: true, runId: String(data.runId ?? "") };
  } catch (reason) {
    if (signal?.aborted) throw reason;
    return {
      ok: false,
      error: String((reason as Error)?.message ?? reason ?? "级联排查启动失败。"),
    };
  }
}

export type CascadeRunSnapshot =
  | { ok: true; status: string; run: CascadeRun; error?: string }
  | { ok: false; error: string };

/** 读取服务端级联运行快照（轮询）；走普通 fetch，不经 assistRequestFetch 的 POST 守卫。 */
export async function fetchCascadeRun(
  runId: string,
  signal?: AbortSignal,
): Promise<CascadeRunSnapshot> {
  try {
    const response = await fetch(
      apiUrl(`/api/assist/cascade/${encodeURIComponent(runId)}?` + sourceQuery()),
      { signal },
    );
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data.ok === false) {
      return { ok: false, error: String(data.error ?? "级联运行状态读取失败。") };
    }
    return {
      ok: true,
      status: String(data.status ?? ""),
      run: data.run as CascadeRun,
      error: typeof data.error === "string" ? data.error : "",
    };
  } catch (reason) {
    if (signal?.aborted) throw reason;
    return { ok: false, error: String((reason as Error)?.message ?? reason) };
  }
}

/** 请求停止服务端级联运行；失败静默（下次轮询仍会反映最终状态）。 */
export async function stopCascadeRunRequest(runId: string): Promise<void> {
  try {
    await fetch(
      apiUrl(`/api/assist/cascade/${encodeURIComponent(runId)}/stop?` + sourceQuery()),
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
    );
  } catch {
    /* 停止请求失败不阻断界面收尾 */
  }
}
