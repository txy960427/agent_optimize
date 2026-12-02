import { sourceQuery, type TraceSummary } from "./realData";
import type { LocateResult } from "../../../shared/assist-locate-trace.mjs";
import type {
  AssistStepSummary,
  LocateStepResult,
} from "../../../shared/assist-locate-step.mjs";

export type AssistStatus = {
  configured: boolean;
  mode: string;
  model: string | null;
};

export type LocateTraceResponse =
  | { ok: true; mode: string; model: string; result: LocateResult; raw: string }
  | { ok: false; code?: string; error: string; raw?: string };

export async function fetchAssistStatus(signal?: AbortSignal): Promise<AssistStatus> {
  const response = await fetch("/api/assist/status", { signal });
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
  const response = await fetch("/api/assist/locate-trace?" + sourceQuery(), {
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
  const response = await fetch("/api/assist/locate-step?" + sourceQuery(), {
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

export type { TraceSummary, LocateResult, LocateStepResult, AssistStepSummary };
