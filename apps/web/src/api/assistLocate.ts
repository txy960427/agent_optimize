import { apiUrl } from "./base";
import { sourceQuery, type TraceSummary } from "./realData";
import type { LocateResult } from '@agent-optimize/shared/assist-locate-trace.mjs';
import type {
  AssistStepSummary,
  LocateStepResult,
} from '@agent-optimize/shared/assist-locate-step.mjs';
import type {
  GateAssistResult,
  GateMaterialsSummary,
} from '@agent-optimize/shared/assist-gate.mjs';
import type {
  DecisionAssistResult,
  DecisionMaterialsSummary,
} from '@agent-optimize/shared/assist-decision.mjs';
import type {
  AssemblyAssistResult,
  AssemblyMaterialsSummary,
} from '@agent-optimize/shared/assist-assembly.mjs';
import type {
  SelectionAssistResult,
  SelectionMaterialsSummary,
} from '@agent-optimize/shared/assist-selection.mjs';
import type {
  ExecutionAssistResult,
  ExecutionMaterialsSummary,
} from '@agent-optimize/shared/assist-execution.mjs';
import type {
  HistoryAssistResult,
  HistoryMaterialsSummary,
} from '@agent-optimize/shared/assist-history.mjs';
import type {
  EnvironmentAssistResult,
  EnvironmentMaterialsSummary,
} from '@agent-optimize/shared/assist-environment.mjs';

export type AssistStatus = {
  configured: boolean;
  mode: string;
  model: string | null;
};

export type LocateTraceResponse =
  | { ok: true; mode: string; model: string; result: LocateResult; raw: string }
  | { ok: false; code?: string; error: string; raw?: string };

export async function fetchAssistStatus(signal?: AbortSignal): Promise<AssistStatus> {
  const response = await fetch(apiUrl("/api/assist/status"), { signal });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error ?? "无法读取辅助定位状态");
  }
  return {
    configured: !!data.configured,
    mode: String(data.mode ?? "off"),
    model: data.model == null ? null : String(data.model),
  };
}

export async function locateSessionTrace(input: {
  sessionId: string;
  issue: string;
  promptOverride?: { system: string; userTemplate: string };
  signal?: AbortSignal;
}): Promise<LocateTraceResponse> {
  const response = await fetch(apiUrl("/api/assist/locate-trace?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sessionId: input.sessionId,
      issue: input.issue,
      promptOverride: input.promptOverride,
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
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
    result: data.result as LocateResult,
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type LocateStepResponse =
  | { ok: true; mode: string; model: string; result: LocateStepResult; raw: string }
  | { ok: false; code?: string; error: string; raw?: string };

export async function locateTraceStep(input: {
  traceId: string;
  issue: string;
  steps: AssistStepSummary[];
  requestPreview?: string;
  outputPreview?: string;
  promptOverride?: { system: string; userTemplate: string };
  signal?: AbortSignal;
}): Promise<LocateStepResponse> {
  const response = await fetch(apiUrl("/api/assist/locate-step?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      traceId: input.traceId,
      issue: input.issue,
      steps: input.steps,
      requestPreview: input.requestPreview,
      outputPreview: input.outputPreview,
      promptOverride: input.promptOverride,
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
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
    result: data.result as LocateStepResult,
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type JudgeGateResponse =
  | { ok: true; mode: string; model: string; result: GateAssistResult; raw: string }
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
  promptOverride?: { system: string; userTemplate: string };
  signal?: AbortSignal;
}): Promise<JudgeGateResponse> {
  const response = await fetch(apiUrl("/api/assist/judge-gate?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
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
      promptOverride: input.promptOverride,
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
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
    result: data.result as GateAssistResult,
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
  promptOverride?: { system: string; userTemplate: string };
  signal?: AbortSignal;
}): Promise<JudgeDecisionResponse> {
  const response = await fetch(apiUrl("/api/assist/judge-decision?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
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
      promptOverride: input.promptOverride,
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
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
    result: data.result as DecisionAssistResult,
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type JudgeDecisionResponse =
  | { ok: true; mode: string; model: string; result: DecisionAssistResult; raw: string }
  | { ok: false; code?: string; error: string; raw?: string };

export type JudgeAssemblyResponse =
  | { ok: true; mode: string; model: string; result: AssemblyAssistResult; raw: string }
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
  promptOverride?: { system: string; userTemplate: string };
  signal?: AbortSignal;
}): Promise<JudgeAssemblyResponse> {
  const response = await fetch(apiUrl("/api/assist/judge-assembly?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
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
      promptOverride: input.promptOverride,
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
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
    result: data.result as AssemblyAssistResult,
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type JudgeSelectionResponse =
  | { ok: true; mode: string; model: string; result: SelectionAssistResult; raw: string }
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
  promptOverride?: { system: string; userTemplate: string };
  signal?: AbortSignal;
}): Promise<JudgeSelectionResponse> {
  const response = await fetch(apiUrl("/api/assist/judge-selection?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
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
      promptOverride: input.promptOverride,
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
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
    result: data.result as SelectionAssistResult,
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type JudgeExecutionResponse =
  | { ok: true; mode: string; model: string; result: ExecutionAssistResult; raw: string }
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
  promptOverride?: { system: string; userTemplate: string };
  signal?: AbortSignal;
}): Promise<JudgeExecutionResponse> {
  const response = await fetch(apiUrl("/api/assist/judge-execution?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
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
      promptOverride: input.promptOverride,
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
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
    result: data.result as ExecutionAssistResult,
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type JudgeHistoryResponse =
  | { ok: true; mode: string; model: string; result: HistoryAssistResult; raw: string }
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
  promptOverride?: { system: string; userTemplate: string };
  signal?: AbortSignal;
}): Promise<JudgeHistoryResponse> {
  const response = await fetch(apiUrl("/api/assist/judge-history?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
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
      promptOverride: input.promptOverride,
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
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
    result: data.result as HistoryAssistResult,
    raw: typeof data.raw === "string" ? data.raw : JSON.stringify(data.result ?? {}, null, 2),
  };
}

export type JudgeEnvironmentResponse =
  | { ok: true; mode: string; model: string; result: EnvironmentAssistResult; raw: string }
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
  promptOverride?: { system: string; userTemplate: string };
  signal?: AbortSignal;
}): Promise<JudgeEnvironmentResponse> {
  const response = await fetch(apiUrl("/api/assist/judge-environment?" + sourceQuery()), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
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
      promptOverride: input.promptOverride,
      ...Object.fromEntries(new URLSearchParams(sourceQuery())),
    }),
    signal: input.signal,
  });
  const data = await response.json().catch(() => ({}));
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
    result: data.result as EnvironmentAssistResult,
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
  EnvironmentAssistResult,
  EnvironmentMaterialsSummary,
};
