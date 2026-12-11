import {assistRequestFetch,updateAssistRuntimeStatus} from "./assistSettings";
import { apiUrl } from "./base";
import type { CitationContext } from "@agent-optimize/shared/assist-sources.mjs";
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

export type LocateTraceResponse =
  | {
      ok: true;
      mode: string;
      model: string;
      result: LocateResult;
      raw: string;
      prompt?: AssistPromptPayload;
      citationContext?: CitationContext;
    }
  | { ok: false; code?: string; error: string; raw?: string };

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

export async function locateSessionTrace(input: {
  sessionId: string;
  issue: string;
  sourceContext?: Record<string, unknown>;
  promptOverride?: { system: string; userTemplate: string };
  configRevision?:string;
  signal?: AbortSignal;
}): Promise<LocateTraceResponse> {
  const requestId = globalThis.crypto?.randomUUID?.() ?? `assist-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const response = await assistRequestFetch(apiUrl("/api/assist/locate-trace?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId,
      configRevision:input.configRevision,
      sessionId: input.sessionId,
      issue: input.issue,
      sourceContext: input.sourceContext,
      promptOverride: input.promptOverride,
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
  if (data.citationContext && data.citationContext.requestId !== requestId) return { ok: false, error: "引用结果与本次请求不一致，请重新判断。" };
  if (!response.ok || data.ok === false) {
    return {
      ok: false,
      code: data.code,
      error: String(data.error ?? "辅助定位失败"),
      ...(typeof data.raw === "string" ? { raw: data.raw } : {}),
    };
  }
  return {
    ok: true,
    mode: String(data.mode ?? ""),
    model: String(data.model ?? ""),
    citationContext: data.citationContext as CitationContext | undefined,
    result: data.result as LocateResult,
    prompt: readAssistPrompt(data),
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type LocateStepResponse =
  | {
      ok: true;
      mode: string;
      model: string;
      result: LocateStepResult;
      raw: string;
      prompt?: AssistPromptPayload;
      citationContext?: CitationContext;
    }
  | { ok: false; code?: string; error: string; raw?: string };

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
}): Promise<LocateStepResponse> {
  const requestId = globalThis.crypto?.randomUUID?.() ?? `assist-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const response = await assistRequestFetch(apiUrl("/api/assist/locate-step?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId,
      configRevision:input.configRevision,
      traceId: input.traceId,
      issue: input.issue,
      steps: input.steps,
      requestPreview: input.requestPreview,
      outputPreview: input.outputPreview,
      sourceContext: input.sourceContext,
      promptOverride: input.promptOverride,
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
  if (data.citationContext && data.citationContext.requestId !== requestId) return { ok: false, error: "引用结果与本次请求不一致，请重新判断。" };
  if (!response.ok || data.ok === false) {
    return {
      ok: false,
      code: data.code,
      error: String(data.error ?? "辅助定位步骤失败"),
      ...(typeof data.raw === "string" ? { raw: data.raw } : {}),
    };
  }
  return {
    ok: true,
    mode: String(data.mode ?? ""),
    model: String(data.model ?? ""),
    citationContext: data.citationContext as CitationContext | undefined,
    result: data.result as LocateStepResult,
    prompt: readAssistPrompt(data),
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type JudgeGateResponse =
  | {
      ok: true;
      mode: string;
      model: string;
      result: GateAssistResult;
      raw: string;
      prompt?: AssistPromptPayload;
      citationContext?: CitationContext;
    }
  | { ok: false; code?: string; error: string; raw?: string };

export async function judgeGateInput(input: {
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
  materials: GateMaterialsSummary;
  sourceContext?: Record<string, unknown>;
  promptOverride?: { system: string; userTemplate: string };
  configRevision?:string;
  signal?: AbortSignal;
}): Promise<JudgeGateResponse> {
  const requestId = globalThis.crypto?.randomUUID?.() ?? `assist-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const response = await assistRequestFetch(apiUrl("/api/assist/judge-gate?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId,
      configRevision:input.configRevision,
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
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
  if (data.citationContext && data.citationContext.requestId !== requestId) return { ok: false, error: "引用结果与本次请求不一致，请重新判断。" };
  if (!response.ok || data.ok === false) {
    return {
      ok: false,
      code: data.code,
      error: String(data.error ?? "辅助判断失败"),
      ...(typeof data.raw === "string" ? { raw: data.raw } : {}),
    };
  }
  return {
    ok: true,
    mode: String(data.mode ?? ""),
    model: String(data.model ?? ""),
    citationContext: data.citationContext as CitationContext | undefined,
    result: data.result as GateAssistResult,
    prompt: readAssistPrompt(data),
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export async function judgeDecisionInput(input: {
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
  materials: DecisionMaterialsSummary;
  sourceContext?: Record<string, unknown>;
  promptOverride?: { system: string; userTemplate: string };
  configRevision?:string;
  signal?: AbortSignal;
}): Promise<JudgeDecisionResponse> {
  const requestId = globalThis.crypto?.randomUUID?.() ?? `assist-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const response = await assistRequestFetch(apiUrl("/api/assist/judge-decision?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId,
      configRevision:input.configRevision,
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
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
  if (data.citationContext && data.citationContext.requestId !== requestId) return { ok: false, error: "引用结果与本次请求不一致，请重新判断。" };
  if (!response.ok || data.ok === false) {
    return {
      ok: false,
      code: data.code,
      error: String(data.error ?? "辅助判断失败"),
      ...(typeof data.raw === "string" ? { raw: data.raw } : {}),
    };
  }
  return {
    ok: true,
    mode: String(data.mode ?? ""),
    model: String(data.model ?? ""),
    citationContext: data.citationContext as CitationContext | undefined,
    result: data.result as DecisionAssistResult,
    prompt: readAssistPrompt(data),
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type JudgeDecisionResponse =
  | {
      ok: true;
      mode: string;
      model: string;
      result: DecisionAssistResult;
      raw: string;
      prompt?: AssistPromptPayload;
      citationContext?: CitationContext;
    }
  | { ok: false; code?: string; error: string; raw?: string };

export async function judgeHarnessSpaceInput(input: {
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
  materials: HarnessSpaceMaterialsSummary;
  sourceContext?: Record<string, unknown>;
  promptOverride?: { system: string; userTemplate: string };
  configRevision?: string;
  signal?: AbortSignal;
}): Promise<JudgeHarnessSpaceResponse> {
  const requestId = globalThis.crypto?.randomUUID?.() ?? `assist-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const response = await assistRequestFetch(apiUrl("/api/assist/judge-harness-space?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId,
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
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
  if (data.citationContext && data.citationContext.requestId !== requestId) return { ok: false, error: "引用结果与本次请求不一致，请重新判断。" };
  if (!response.ok || data.ok === false) {
    return {
      ok: false,
      code: data.code,
      error: String(data.error ?? "辅助判断失败"),
      ...(typeof data.raw === "string" ? { raw: data.raw } : {}),
    };
  }
  return {
    ok: true,
    mode: String(data.mode ?? ""),
    model: String(data.model ?? ""),
    citationContext: data.citationContext as CitationContext | undefined,
    result: data.result as HarnessSpaceAssistResult,
    prompt: readAssistPrompt(data),
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type JudgeHarnessSpaceResponse =
  | {
      ok: true;
      mode: string;
      model: string;
      result: HarnessSpaceAssistResult;
      raw: string;
      prompt?: AssistPromptPayload;
      citationContext?: CitationContext;
    }
  | { ok: false; code?: string; error: string; raw?: string };

export type JudgeAssemblyResponse =
  | {
      ok: true;
      mode: string;
      model: string;
      result: AssemblyAssistResult;
      raw: string;
      prompt?: AssistPromptPayload;
      citationContext?: CitationContext;
    }
  | { ok: false; code?: string; error: string; raw?: string };

export async function judgeAssemblyInput(input: {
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
  materials: AssemblyMaterialsSummary;
  sourceContext?: Record<string, unknown>;
  promptOverride?: { system: string; userTemplate: string };
  configRevision?:string;
  signal?: AbortSignal;
}): Promise<JudgeAssemblyResponse> {
  const requestId = globalThis.crypto?.randomUUID?.() ?? `assist-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const response = await assistRequestFetch(apiUrl("/api/assist/judge-assembly?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId,
      configRevision:input.configRevision,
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
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
  if (data.citationContext && data.citationContext.requestId !== requestId) return { ok: false, error: "引用结果与本次请求不一致，请重新判断。" };
  if (!response.ok || data.ok === false) {
    return {
      ok: false,
      code: data.code,
      error: String(data.error ?? "辅助判断失败"),
      ...(typeof data.raw === "string" ? { raw: data.raw } : {}),
    };
  }
  return {
    ok: true,
    mode: String(data.mode ?? ""),
    model: String(data.model ?? ""),
    citationContext: data.citationContext as CitationContext | undefined,
    result: data.result as AssemblyAssistResult,
    prompt: readAssistPrompt(data),
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type JudgeSelectionResponse =
  | {
      ok: true;
      mode: string;
      model: string;
      result: SelectionAssistResult;
      raw: string;
      prompt?: AssistPromptPayload;
      citationContext?: CitationContext;
    }
  | { ok: false; code?: string; error: string; raw?: string };

export async function judgeSelectionInput(input: {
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
  materials: SelectionMaterialsSummary;
  sourceContext?: Record<string, unknown>;
  promptOverride?: { system: string; userTemplate: string };
  configRevision?:string;
  signal?: AbortSignal;
}): Promise<JudgeSelectionResponse> {
  const requestId = globalThis.crypto?.randomUUID?.() ?? `assist-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const response = await assistRequestFetch(apiUrl("/api/assist/judge-selection?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId,
      configRevision:input.configRevision,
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
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
  if (data.citationContext && data.citationContext.requestId !== requestId) return { ok: false, error: "引用结果与本次请求不一致，请重新判断。" };
  if (!response.ok || data.ok === false) {
    return {
      ok: false,
      code: data.code,
      error: String(data.error ?? "辅助判断失败"),
      ...(typeof data.raw === "string" ? { raw: data.raw } : {}),
    };
  }
  return {
    ok: true,
    mode: String(data.mode ?? ""),
    model: String(data.model ?? ""),
    citationContext: data.citationContext as CitationContext | undefined,
    result: data.result as SelectionAssistResult,
    prompt: readAssistPrompt(data),
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type JudgeExecutionResponse =
  | {
      ok: true;
      mode: string;
      model: string;
      result: ExecutionAssistResult;
      raw: string;
      prompt?: AssistPromptPayload;
      citationContext?: CitationContext;
    }
  | { ok: false; code?: string; error: string; raw?: string };

export async function judgeExecutionInput(input: {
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
  materials: ExecutionMaterialsSummary;
  sourceContext?: Record<string, unknown>;
  promptOverride?: { system: string; userTemplate: string };
  configRevision?:string;
  signal?: AbortSignal;
}): Promise<JudgeExecutionResponse> {
  const requestId = globalThis.crypto?.randomUUID?.() ?? `assist-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const response = await assistRequestFetch(apiUrl("/api/assist/judge-execution?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId,
      configRevision:input.configRevision,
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
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
  if (data.citationContext && data.citationContext.requestId !== requestId) return { ok: false, error: "引用结果与本次请求不一致，请重新判断。" };
  if (!response.ok || data.ok === false) {
    return {
      ok: false,
      code: data.code,
      error: String(data.error ?? "辅助判断失败"),
      ...(typeof data.raw === "string" ? { raw: data.raw } : {}),
    };
  }
  return {
    ok: true,
    mode: String(data.mode ?? ""),
    model: String(data.model ?? ""),
    citationContext: data.citationContext as CitationContext | undefined,
    result: data.result as ExecutionAssistResult,
    prompt: readAssistPrompt(data),
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type JudgeHistoryResponse =
  | {
      ok: true;
      mode: string;
      model: string;
      result: HistoryAssistResult;
      raw: string;
      prompt?: AssistPromptPayload;
      citationContext?: CitationContext;
    }
  | { ok: false; code?: string; error: string; raw?: string };

export async function judgeHistoryInput(input: {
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
  materials: HistoryMaterialsSummary;
  sourceContext?: Record<string, unknown>;
  promptOverride?: { system: string; userTemplate: string };
  configRevision?:string;
  signal?: AbortSignal;
}): Promise<JudgeHistoryResponse> {
  const requestId = globalThis.crypto?.randomUUID?.() ?? `assist-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const response = await assistRequestFetch(apiUrl("/api/assist/judge-history?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId,
      configRevision:input.configRevision,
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
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
  if (data.citationContext && data.citationContext.requestId !== requestId) return { ok: false, error: "引用结果与本次请求不一致，请重新判断。" };
  if (!response.ok || data.ok === false) {
    return {
      ok: false,
      code: data.code,
      error: String(data.error ?? "辅助判断失败"),
      ...(typeof data.raw === "string" ? { raw: data.raw } : {}),
    };
  }
  return {
    ok: true,
    mode: String(data.mode ?? ""),
    model: String(data.model ?? ""),
    citationContext: data.citationContext as CitationContext | undefined,
    result: data.result as HistoryAssistResult,
    prompt: readAssistPrompt(data),
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type JudgeHistoryActionResponse =
  | {
      ok: true;
      mode: string;
      model: string;
      result: HistoryActionAssistResult;
      raw: string;
      prompt?: AssistPromptPayload;
      citationContext?: CitationContext;
    }
  | { ok: false; code?: string; error: string; raw?: string };

export async function judgeHistoryActionInput(input: {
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
  materials: HistoryActionMaterialsSummary;
  historyActionBreakdown?: Record<string, unknown>;
  sourceContext?: Record<string, unknown>;
  promptOverride?: { system: string; userTemplate: string };
  configRevision?: string;
  signal?: AbortSignal;
}): Promise<JudgeHistoryActionResponse> {
  const requestId =
    globalThis.crypto?.randomUUID?.() ??
    `assist-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const response = await assistRequestFetch(
    apiUrl("/api/assist/judge-history-action?" + sourceQuery()),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requestId,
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
        historyActionBreakdown: input.historyActionBreakdown,
        sourceContext: input.sourceContext,
        promptOverride: input.promptOverride,
        ...Object.fromEntries(new URLSearchParams(sourceQuery())),
      }),
      signal: input.signal,
    },
  );
  const data = await response.json().catch(() => ({}));
  if (data.citationContext && data.citationContext.requestId !== requestId)
    return { ok: false, error: "引用结果与本次请求不一致，请重新判断。" };
  if (!response.ok || data.ok === false) {
    return {
      ok: false,
      code: data.code,
      error: String(data.error ?? "辅助判断失败"),
      ...(typeof data.raw === "string" ? { raw: data.raw } : {}),
    };
  }
  return {
    ok: true,
    mode: String(data.mode ?? ""),
    model: String(data.model ?? ""),
    citationContext: data.citationContext as CitationContext | undefined,
    result: data.result as HistoryActionAssistResult,
    prompt: readAssistPrompt(data),
    raw:
      typeof data.raw === "string"
        ? data.raw
        : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type JudgeToolRuntimeResponse =
  | {
      ok: true;
      mode: string;
      model: string;
      result: ToolRuntimeAssistResult;
      raw: string;
      prompt?: AssistPromptPayload;
      citationContext?: CitationContext;
    }
  | { ok: false; code?: string; error: string; raw?: string };

export async function judgeToolRuntimeInput(input: {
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
  materials: ToolRuntimeMaterialsSummary;
  toolRuntimeBreakdown?: Record<string, unknown>;
  sourceContext?: Record<string, unknown>;
  promptOverride?: { system: string; userTemplate: string };
  configRevision?: string;
  signal?: AbortSignal;
}): Promise<JudgeToolRuntimeResponse> {
  const requestId =
    globalThis.crypto?.randomUUID?.() ??
    `assist-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const response = await assistRequestFetch(
    apiUrl("/api/assist/judge-tool-runtime?" + sourceQuery()),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        requestId,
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
        toolRuntimeBreakdown: input.toolRuntimeBreakdown,
        sourceContext: input.sourceContext,
        promptOverride: input.promptOverride,
        ...Object.fromEntries(new URLSearchParams(sourceQuery())),
      }),
      signal: input.signal,
    },
  );
  const data = await response.json().catch(() => ({}));
  if (data.citationContext && data.citationContext.requestId !== requestId)
    return { ok: false, error: "引用结果与本次请求不一致，请重新判断。" };
  if (!response.ok || data.ok === false) {
    return {
      ok: false,
      code: data.code,
      error: String(data.error ?? "辅助判断失败"),
      ...(typeof data.raw === "string" ? { raw: data.raw } : {}),
    };
  }
  return {
    ok: true,
    mode: String(data.mode ?? ""),
    model: String(data.model ?? ""),
    citationContext: data.citationContext as CitationContext | undefined,
    result: data.result as ToolRuntimeAssistResult,
    prompt: readAssistPrompt(data),
    raw:
      typeof data.raw === "string"
        ? data.raw
        : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type JudgeEnvironmentResponse =
  | {
      ok: true;
      mode: string;
      model: string;
      result: EnvironmentAssistResult;
      raw: string;
      prompt?: AssistPromptPayload;
      citationContext?: CitationContext;
    }
  | { ok: false; code?: string; error: string; raw?: string };

export async function judgeEnvironmentInput(input: {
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
  materials: EnvironmentMaterialsSummary;
  sourceContext?: Record<string, unknown>;
  promptOverride?: { system: string; userTemplate: string };
  configRevision?:string;
  signal?: AbortSignal;
}): Promise<JudgeEnvironmentResponse> {
  const requestId = globalThis.crypto?.randomUUID?.() ?? `assist-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const response = await assistRequestFetch(apiUrl("/api/assist/judge-environment?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      requestId,
      configRevision:input.configRevision,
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
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
  if (data.citationContext && data.citationContext.requestId !== requestId) return { ok: false, error: "引用结果与本次请求不一致，请重新判断。" };
  if (!response.ok || data.ok === false) {
    return {
      ok: false,
      code: data.code,
      error: String(data.error ?? "辅助判断失败"),
      ...(typeof data.raw === "string" ? { raw: data.raw } : {}),
    };
  }
  return {
    ok: true,
    mode: String(data.mode ?? ""),
    model: String(data.model ?? ""),
    citationContext: data.citationContext as CitationContext | undefined,
    result: data.result as EnvironmentAssistResult,
    prompt: readAssistPrompt(data),
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type {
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
