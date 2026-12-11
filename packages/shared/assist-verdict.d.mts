import type { CitationContext, SourceEntry } from "./assist-sources.mjs";
import type { SourceReference } from "./assist-sources.mjs";
export const ASSIST_VERDICT_SCHEMA_VERSION: number;
export const ASSIST_CHECKS_SCHEMA_VERSION: number;

export type AssistDecision = "yes" | "no" | "unknown" | "na";

export type AssistCheck = {
  id: string;
  label: string;
  verdict: AssistDecision;
  note: string;
};

export type AssistCheckDef = { id: string; label: string };

export const NODE_CHECKS: Record<"H2" | "H3" | "H4" | "D2", AssistCheckDef[]>;

export function aggregateChecks(checks?: Array<{ verdict?: AssistDecision }>): AssistDecision;

export type AssistContextProps = {
  sourceContext?: Record<string, unknown>;
  onCitationAccepted?: (nodeId: string, context: CitationContext, acceptedBy?: "manual" | "automatic") => void;
  onLocateSource?: (source: SourceEntry) => void;
  canLocateSource?: (source: SourceEntry) => boolean;
  traceStepsJson?: unknown;
  sessionNeighborsJson?: unknown;
  cascadePriorJson?: unknown;
};

export type AssistVerdict = {
  version: number;
  decision: AssistDecision;
  reason: string;
  selectionFault: "skill" | "tool" | null;
  askUser: string | null;
  checks?: AssistCheck[];
  references?: SourceReference[];
};

export type AssistVerdictParseOk = { ok: true; value: AssistVerdict };
export type AssistVerdictParseFail = { ok: false; error: string };
export type AssistVerdictParseResult = AssistVerdictParseOk | AssistVerdictParseFail;

export function parseAssistVerdict(
  raw: unknown,
  options?: {
    nodeId?: string;
    allowNa?: boolean;
    requireSelectionFault?: boolean;
    schemaVersion?: number;
  },
): AssistVerdictParseResult;

export function buildTraceStepsJson(
  steps?: Array<{
    index?: number;
    loop?: number | { index?: number; title?: string; owner?: string };
    label?: string;
    title?: string;
    agentName?: string;
    owner?: string;
  }>,
  currentIndex?: number | string,
): Array<{
  index: number;
  label: string;
  agentName?: string;
  isCurrent: boolean;
}>;

export function buildSessionNeighborsJson(
  sessionTraces?: Array<{
    id?: string;
    traceId?: string;
    time?: string;
    timestamp?: string;
    createdAt?: string;
    stepCount?: number;
    loopCount?: number;
    generationCount?: number;
  }>,
  currentTraceId?: string,
  opts?: { before?: number; after?: number },
): Array<{
  traceId: string;
  time: string;
  relative: "before" | "after";
  stepCount: number;
}>;

export function formatCascadePriorJson(
  items?: Array<{
    nodeId: string;
    label?: string;
    decision: string;
    reason: string;
    selectionFault?: string;
  }>,
): Array<{
  nodeId: string;
  label?: string;
  decision: string;
  reason: string;
  selectionFault?: string;
}>;

export function buildContextVars(input?: {
  sessionId?: string;
  traceId?: string;
  stepLabel?: string;
  stepIndex?: string | number;
  stepCount?: string | number;
  observationName?: string;
  traceStepsJson?: unknown;
  sessionNeighborsJson?: unknown;
  cascadePriorJson?: unknown;
  criteriaText?: string;
}): Record<string, string>;

export function fillTemplate(
  template: string,
  vars: Record<string, string | number | null | undefined>,
): string;

export function readVersionedPromptConfig(
  storage: {
    getItem(key: string): string | null;
  } | null | undefined,
  key: string,
  defaults: { system: string; userTemplate: string; schemaVersion: number; minStoredVersion?: number },
): { system: string; userTemplate: string; source: "default" | "local" };

export function writeVersionedPromptConfig(
  storage: { setItem(key: string, value: string): void },
  key: string,
  input: { system: string; userTemplate: string; schemaVersion: number },
): void;
